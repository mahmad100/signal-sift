"""Recent headlines (Yahoo's feed and Google News), read by fixed rules rather than guessed at.

Each headline gets three plain facts:
  about   is it about this company at all? (Yahoo's feed is mostly about others)
  topic   what kind of story it is
  signal  only when the wording says something *happened*: "beat estimates",
          "analyst downgrade". Questions and opinion pieces never get one.

A headline often holds two statements ("Shares slid even though sales rose"), so it is
split first and only the part naming the company is read. Checked by hand on 170 headlines
the rules had never seen (January 2027): right 86% of the time, catching 69% of events.
Counting good and bad words, the first version, was right 31% of the time.
"""
import re

import config
from . import cache

_SCHEMA = 4  # bump when the news payload shape changes

_EST = r"\b.{0,40}\b(estimates?|expectations?|forecasts?|consensus)\b"
_GUIDE = r"\b.{0,30}\b(guidance|outlook|forecast)\b"
_DOWN = (r"\b(falls?|fell|falling|drops?|dropped(?! (higher|lower|its|the|plans?|a )\b)|declines?|declined|dips?|dipped|slides?|slid|slips?|slipped|sinks?|sank|"
         r"plunges?|plunged|plummets?|plummeted|tumbles?|tumbled|retreats?|(loses?|lost) ground|larger drop|close[sd]? lower|(is|are|stock|shares) down)\b|\) down \d")
_UP = (r"\b(gains?(?! (new|phantom|approval|a |an ))|gained|advances|advanced|rises?|rose|jumps?|jumped|soars?|soared|surges?|surged|rall(y|ies|ied)|climbs?|climbed|"
       r"rebounds?|rebounded|edges? (higher|up)|inch(es)? (higher|up)|close[sd]? higher|(is|are|stock|shares) up)\b|\) up \d")
# (good/bad, label, topic, pattern); first match wins, so specific rules come first.
_SIGNALS = [(s, w, t, re.compile(p, re.I)) for s, w, t, p in (
    ("good", "Beat estimates", "Earnings", r"\b(beats?|tops|topped|exceeds?|exceeded|surpass(es|ed)?|smashes|crushes)" + _EST),
    ("bad", "Missed estimates", "Earnings", r"\b(miss(es|ed)?|falls? short of)" + _EST),
    ("good", "Raised its outlook", "Earnings", r"\b(raises?|raised|lifts?|lifted|boosts?|hikes?)" + _GUIDE),
    ("bad", "Cut its outlook", "Earnings", r"\b(cuts?|lowers?|lowered|slashe[sd]|trims?)" + _GUIDE),
    ("bad", "Cut its dividend", "Dividends & buybacks", r"\b(cuts?|suspends?|suspended|slashe[sd])\b.{0,15}\bdividend\b"),
    ("good", "Raised its payout", "Dividends & buybacks", r"\b(raises?|raised|hikes?|increases?|boosts?)\b.{0,20}\b(dividend|buyback)\b"),
    ("good", "Analyst upgrade", "Analysts", r"\bupgraded?s?\b|\brating raised\b"),
    ("bad", "Analyst downgrade", "Analysts", r"\bdowngraded?s?\b|\brating (cut|lowered)\b"),
    ("bad", "Legal trouble", "Legal", r"\b(lawsuits?|sued|sues|probe[sd]?|investigat(ion|ed|es)|subpoena(ed)?|antitrust|fraud|fined|settlement)\b"),
    ("bad", "Recall", "Operations", r"\brecalls\b (?!in\b)|\brecalled\b|\brecalling\b"),
    ("bad", "Job cuts", "Operations", r"\b(layoffs?|laying off|lays off|job cuts)\b"),
    ("good", "Won a contract or approval", "Operations", r"\b(wins?|won|awarded|secures?|secured)\b.{0,40}\b(contract|order|approval)\b"),
    ("bad", "Price target cut", "Analysts", r"\b(cuts?|trims?|lowers?|lowered|slashe[sd])\b.{0,25}\btargets?\b|\btargets? (cut|lowered|trimmed)\b"),
    ("good", "Price target raised", "Analysts", r"\b(raises?|raised|lifts?|lifted|boosts?|hikes?)\b.{0,25}\btargets?\b|\btargets? (raised|lifted|hiked)\b"),
    ("bad", "Legal trouble", "Legal", r"\bclass action\b"),
    ("good", "Signed a deal", "Deals", r"\b(signs?|signed|lands?|landed|inks?|inked)\b.{0,50}\b(deal|agreement|contract|order)\b"),
    ("good", "New buyback", "Dividends & buybacks", r"\b(authori[sz]e[sd]?|approve[sd]?|announce[sd]?|expand(s|ed)?)\b.{0,35}\b(buyback|repurchase)\b"),
    ("bad", "Lagged its rivals", "Price move", r"\bunderperform(s|ed)\b"),
    ("bad", "New low", "Price move", r"\bhits?\b.{0,15}\b(1-year|52-week|all-time|record|new) low\b"),
    ("good", "New high", "Price move", r"\b(hits?|reaches|sets|at|near)\b.{0,15}\b(52-week|all-time|record|new) high\b"),
    ("bad", "Shares fell", "Price move", _DOWN),
    ("good", "Shares rose", "Price move", _UP),
    ("good", "Beat its rivals", "Price move", r"\boutperform(s|ed)\b.{0,20}\b(competitors|market|rivals|peers)\b"),
)]
_TOPICS = [(t, re.compile(p, re.I)) for t, p in (
    ("Earnings", r"\b(earnings|revenue|quarter(ly)?|q[1-4]|guidance|results|deliver(y|ies))\b"),
    ("Analysts", r"\b(analysts?|price target|rating|upgrade|downgrade|wall street)\b"),
    ("Deals", r"\b(acqui(re|res|red|sition)|merger|merge|takeover|stake|spin-?off|ipo|partnership|deal)\b"),
    ("Legal", r"\b(lawsuit|court|judge|regulators?|antitrust|ftc|doj|sec|ban|tariffs?|probe)\b"),
    ("Leadership", r"\b(ceo|cfo|chairman|steps down|resigns|appoints|names new)\b"),
    ("Dividends & buybacks", r"\b(dividends?|buybacks?|repurchase)\b"),
)]
_OPINION = re.compile(
    r"\?\s*[’'\"”)]*$|^\d+\b|\b(stocks? to (buy|sell)|to buy (now|for|and|in)|should you|better buy|best stocks?|no-brainer|"
    r"prediction|predicts?|opinion|my top|top picks?|here'?s (why|what|how much)|forever|vs\.?)\b|\$1,000", re.I)
# Talk about a stock (is it cheap? what might happen?) rather than something that happened.
_TALK = re.compile(
    r"\b(under|over)valued\b|\bfair(ly)? valued?\b|\bvaluation\b|\bbargain\b|\bpricey\b|\b(looks?|priced|still) (cheap|expensive|reasonable|attractive|discounted)\b|"
    r"\b(could|may|might|would|can)\b|\bstock (price|analysis|forecast)|\bforecasts?$|\bmarket (forecast|to (reach|grow))\b|\bwhat to (expect|know)\b|\blatest (stock )?(price|news)|"
    r"\$[\d.,]+ (support|resistance)\b|\b(setup|breakout|thesis)\b|\bhow (much|many)\b|\bset to\b|\bahead of\b|\bprofil(es|ing)\b|\bsince (19|20)\d\d\b|\bonce (fell|rose|dropped)\b|"
    r"\b(years?|decade) (ago|in a row)\b|\bif\b|\bi'?d (buy|sell)\b|\bi (think|can)\b|\bbarely moves\b|\boff (its|their) .{0,10}high\b|\bdespite (losses|daily gains)\b|"
    r"\b(buys|sells|acquires|purchases|trims) [\d,.]+ shares\b|\b(sold|bought|acquired|purchased|trimmed) by\b", re.I)
# Where one statement ends and the next begins. "X slid even though sales rose" and
# "A gains while B falls" hold two; only the one naming the company is about it.
_CLAUSE = re.compile(r"[;:]\s|\s[-–—|]\s|,\s(?=(?:but|while|as|after|and)\b)|\s(?=(?:as|while|whereas|after|even though|although|despite|but|amid|following|when|on)\s)", re.I)
# A teaser tacked on after the news: "Shares Climb 1.2% - Time to Buy?"
_TAIL = re.compile(r"(?:\s[-–—]\s|:\s|,\s(?=so\b)|[.!]\s)(?:[^:?]*\?|here['’]?s (why|what)[^:?]*)\s*$", re.I)
# Names people actually use when the legal first word isn't it.
_ALIAS = {"DIS": "Disney", "GS": "Goldman", "MS": "Morgan Stanley", "BRK.B": "Berkshire", "HD": "Home Depot",
          "BAC": "Bank of America", "BK": "BNY", "BBY": "Best Buy", "GM": "GM|General Motors", "GE": "GE", "T": "AT&T",
          "V": "Visa", "F": "Ford", "C": "Citi|Citigroup", "JPM": "JPMorgan|JPM", "JNJ": "J&J|Johnson & Johnson",
          "PG": "P&G|Procter", "KO": "Coca-Cola|Coke", "LLY": "Lilly", "GOOGL": "Google|Alphabet", "GOOG": "Google|Alphabet",
          "META": "Meta|Facebook", "UNH": "UnitedHealth", "UAL": "United Airlines", "AAL": "American Airlines",
          "DAL": "Delta Air", "LUV": "Southwest", "AXP": "Amex|American Express",
          "SPGI": "S&P Global", "AOS": "A. O. Smith|A.O. Smith", "ON": "ON Semiconductor|Onsemi", "TROW": "T. Rowe",
          "USB": "U.S. Bancorp|U.S. Bank|US Bancorp", "NWSA": "News Corp", "NWS": "News Corp", "FICO": "Fair Isaac|FICO", "FRT": "Federal Realty",
          "FOXA": "Fox Corp", "FOX": "Fox Corp", "ICE": "Intercontinental Exchange", "FDXF": "FedEx Freight"}
# Other companies whose names contain this one's.
_NOT = {"XYZ": re.compile(r"H&R Block", re.I)}
# Listed funds that carry a parent's name.
_FUNDS = re.compile(r"\b(Mortgage Trust|Secured Lending|Private Credit|Real Estate Income|Credit Income|Long-Short|BXMT|BXSL)\b")
# Across the whole market these names are usually something else (an index, a goal).
_STRICT = {"DOW": "Dow Inc", "NDAQ": "Nasdaq Inc", "TGT": "Target Corp|Target stores|Target's|Target stock|Target shares"}
# Company names that are also everyday words: these must match with their capital
# letter, so "price target" isn't Target and "a visa" isn't Visa.
_WORDS = {"target", "visa", "block", "gap", "ford", "apple", "progressive", "citizens", "meta", "intuitive", "match",
          "carrier", "linde", "public", "regions", "ball", "corning", "trade", "general", "dollar", "snap", "ge", "gm"}
_COMMON = {"american", "united", "general", "international", "first", "home", "bank", "best", "the", "air", "dollar",
           "public", "southern", "old", "global", "digital", "west", "constellation", "state", "norfolk", "union",
           "morgan", "capital", "advanced", "applied", "consolidated", "ross", "martin", "royal", "texas", "world"}


_SUFFIX = {"inc", "corp", "corporation", "company", "co", "plc", "ltd", "group", "holdings", "incorporated", "companies", "&",
           "technologies", "technology", "n.v", "nv", "s.a", "platforms", "the"}

# Firms whose analysts rate and forecast *other* companies: "Goldman Sachs cuts its
# forecast" on Goldman's page is about somebody else.
_BROKERS = {"GS", "MS", "JPM", "BAC", "WFC", "C", "RJF", "SCHW", "KEY", "TFC", "USB", "PNC", "CFG"}


def _about(title, ticker, name):
    """Does the headline name this company? "(NVDA)", a bare ticker, or its name."""
    if ticker in _NOT:
        title = _NOT[ticker].sub("", title)
    if re.search(rf"\({re.escape(ticker)}\)|:\s?{re.escape(ticker)}\b", title):
        return True
    if len(ticker) >= 3 and re.search(rf"\b{re.escape(ticker)}\b", title):
        return True
    words = re.sub(r"\(.*?\)|[.,]", " ", name or "").split()
    short = _ALIAS.get(ticker)
    if not short and words:
        short = " ".join(words[:2]) if words[0].lower() in _COMMON else words[0]
    for n in (short or "").split("|"):
        flags = 0 if n.lower() in _WORDS else re.I
        if n and re.search(rf"(?<!\w){re.escape(n)}(?!\w)", title, flags):
            return True
    return False


def matcher(ticker, name):
    """A stricter test for headlines from anywhere, where any of 500 names might fit by
    accident: the full everyday name with its capital letter, or "(TICKER)"."""
    words = re.sub(r"\(.*?\)|,", " ", name or "").split()
    while len(words) > 1 and words[-1].strip(".").lower() in _SUFFIX:
        words.pop()
    full = _STRICT.get(ticker) or _ALIAS.get(ticker) or " ".join(words)
    alts = [re.escape(n) for n in full.split("|") if len(n) > 1 and n.lower() not in _WORDS - {"apple", "meta", "visa", "ford"}]
    return re.compile("|".join([rf"(?<![\w&]){a}(?!\w)" for a in alts] + [rf"\({re.escape(ticker)}\)"]))


def _clause(title, ticker, name):
    """The part of a headline that is about this company: the first statement naming it."""
    parts = [p.strip(" ,") for p in _CLAUSE.split(title) if p and p.strip(" ,")]
    part = next((p for p in parts if _about(p, ticker, name)), title)
    # A roundup ("A opens a store, B gains, C falls"): only the item naming the company.
    if part.count(", ") > 1:
        items = [p for p in part.split(", ") if _about(p, ticker, name) and re.search(_UP + "|" + _DOWN, p, re.I)]
        part = items[0] if items else part
    return part


def _event(title, ticker, name):
    """(side, why, topic) for the first thing the headline says happened, or None."""
    title = _TAIL.sub("", title)
    if _OPINION.search(title) or _TALK.search(title) or _FUNDS.search(title) or "?" in title:
        return None
    if re.search(r"\b(lawsuits?|class action|case|probe|charges)\b.{0,20}\b(dismissed|dropped|tossed|thrown out)\b", title, re.I):
        return "good", "Legal case dropped", "Legal"
    part = _clause(title, ticker, name)
    for text in dict.fromkeys((part, title)):
        for side, why, topic, pat in _SIGNALS:
            if ticker in _BROKERS and (topic == "Analysts" or "outlook" in why):
                continue
            # Prices and "deals" are only believed beside the company's own name.
            if text is not part and topic in ("Price move", "Deals"):
                continue
            if pat.search(text):
                return side, why, topic
    return None


def read(title, ticker, name):
    """{about, topic, signal, why} for one headline."""
    title = title or ""
    about = _about(title, ticker, name)
    hit = _event(title, ticker, name) if about else None
    if hit:
        return {"about": True, "topic": hit[2], "signal": hit[0], "why": hit[1]}
    topic = "Opinion" if _OPINION.search(title) else next((t for t, p in _TOPICS if p.search(title)), "General")
    return {"about": about, "topic": topic, "signal": None, "why": None}


def recent(ticker: str, name: str = "", limit: int = 30):
    key = f"news_{ticker.upper()}"
    cached = cache.get(key, config.DETAIL_TTL, version=_SCHEMA)
    if cached is not None:
        return cached

    from . import headlines   # it uses this module's rules
    raw = headlines.company_feed(ticker, name)
    if not raw:
        # Not cached, and flagged, so a hiccup isn't remembered as "no news".
        return {"count": 0, "items": [], "error": "News is unavailable right now."}
    items = [{**it, "published": it["published"][:10], **read(it["title"], ticker.upper(), name)} for it in raw]
    # Newest first, but keep what is about this company when trimming.
    items = ([i for i in items if i["about"]] + [i for i in items if not i["about"]])[:limit]

    result = {"count": len(items), "items": items}
    cache.set(key, result, version=_SCHEMA)
    return result

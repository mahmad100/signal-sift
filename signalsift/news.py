"""Recent headlines (Yahoo's feed and Google News), read by fixed rules rather than guessed at.

Each headline gets three plain facts:
  about   is it about this company at all? (Yahoo's feed is mostly about others)
  topic   what kind of story it is
  signal  only when the wording says something *happened*: "beat estimates",
          "analyst downgrade". Questions and opinion pieces never get one.

An earlier version counted good and bad words. Checked by hand on 135 labels it was
right 31% of the time ("buy" counted as good news), so most headlines now say nothing.
"""
import re

import config
from . import cache

_SCHEMA = 3  # bump when the news payload shape changes

_EST = r"\b.{0,40}\b(estimates?|expectations?|forecasts?|consensus)\b"
_GUIDE = r"\b.{0,30}\b(guidance|outlook|forecast)\b"
_SHARES = r"\b.{0,40}\b(market|shares|stock)\b"
# (good/bad, label, topic, pattern); first match wins, so specific rules come first.
_SIGNALS = [(s, w, t, re.compile(p, re.I)) for s, w, t, p in (
    ("good", "Beat estimates", "Earnings", r"\b(beats?|tops|topped|exceeds?|exceeded|smashes|crushes)" + _EST),
    ("bad", "Missed estimates", "Earnings", r"\b(miss(es|ed)?|falls? short of)" + _EST),
    ("good", "Raised its outlook", "Earnings", r"\b(raises?|raised|lifts?|lifted|boosts?|hikes?)" + _GUIDE),
    ("bad", "Cut its outlook", "Earnings", r"\b(cuts?|lowers?|lowered|slashe[sd]|trims?)" + _GUIDE),
    ("bad", "Cut its dividend", "Dividends & buybacks", r"\b(cuts?|suspends?|suspended|slashe[sd])\b.{0,15}\bdividend\b"),
    ("good", "Raised its payout", "Dividends & buybacks", r"\b(raises?|raised|hikes?|increases?|boosts?)\b.{0,20}\b(dividend|buyback)\b"),
    ("good", "Analyst upgrade", "Analysts", r"\bupgraded?s?\b"),
    ("bad", "Analyst downgrade", "Analysts", r"\bdowngraded?s?\b"),
    ("bad", "Legal trouble", "Legal", r"\b(lawsuits?|sued|sues|probe[sd]?|investigat(ion|ed|es)|subpoena(ed)?|antitrust|fraud|fined|settlement)\b"),
    ("bad", "Recall", "Operations", r"\brecalls\b (?!in\b)|\brecalled\b|\brecalling\b"),
    ("bad", "Job cuts", "Operations", r"\b(layoffs?|laying off|lays off|job cuts)\b"),
    ("good", "Won a contract or approval", "Operations", r"\b(wins?|won|awarded|secures?|secured)\b.{0,40}\b(contract|order|approval)\b"),
    ("bad", "Shares fell", "Price move", r"\b(falls?|fell|drops?|dropped|declines?|dips?|dipped|slides?|sinks?|plunges?|plunged|plummets?|plummeted|tumbles?)" + _SHARES),
    ("good", "Shares rose", "Price move", r"\b(gains|advances|rises|jumps|soars|surges|rallies)\b.{0,40}\b(market|shares|stock)\b"),
    ("good", "Record high", "Price move", r"\bstock\b.{0,20}\brecord high\b"),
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
# Names people actually use when the legal first word isn't it.
_ALIAS = {"DIS": "Disney", "GS": "Goldman", "MS": "Morgan Stanley", "BRK.B": "Berkshire", "HD": "Home Depot",
          "BAC": "Bank of America", "BK": "BNY", "BBY": "Best Buy", "GM": "GM|General Motors", "GE": "GE", "T": "AT&T",
          "V": "Visa", "F": "Ford", "C": "Citi|Citigroup", "JPM": "JPMorgan|JPM", "JNJ": "J&J|Johnson & Johnson",
          "PG": "P&G|Procter", "KO": "Coca-Cola|Coke", "LLY": "Lilly", "GOOGL": "Google|Alphabet", "GOOG": "Google|Alphabet",
          "META": "Meta|Facebook", "UNH": "UnitedHealth", "UAL": "United Airlines", "AAL": "American Airlines",
          "DAL": "Delta Air", "LUV": "Southwest", "AXP": "Amex|American Express",
          "SPGI": "S&P Global", "AOS": "A. O. Smith|A.O. Smith", "ON": "ON Semiconductor|Onsemi", "TROW": "T. Rowe",
          "USB": "U.S. Bancorp|U.S. Bank|US Bancorp", "NWSA": "News Corp", "NWS": "News Corp", "FICO": "Fair Isaac|FICO", "FRT": "Federal Realty",
          "FOXA": "Fox Corp", "FOX": "Fox Corp", "ICE": "Intercontinental Exchange"}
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


def read(title, ticker, name):
    """{about, topic, signal, why} for one headline."""
    title = title or ""
    about = _about(title, ticker, name)
    opinion = bool(_OPINION.search(title))
    if about and not re.search(r"\?\s*[’'\"”)]*$", title):
        for side, why, topic, pat in _SIGNALS:
            if ticker in _BROKERS and (topic == "Analysts" or "outlook" in why):
                continue
            if pat.search(title):
                return {"about": True, "topic": topic, "signal": side, "why": why}
    topic = "Opinion" if opinion else next((t for t, p in _TOPICS if p.search(title)), "General")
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

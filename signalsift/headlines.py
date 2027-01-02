"""What the news is about right now, and which companies it names.

Public headline feeds, read by fixed rules: each headline is filed under the themes its
words name, and a theme's weight is how many different outlets are on it. Themes point
at a measured driver (drivers.py) where there is one. Only titles and links are used.
"""
import datetime as dt
import html
import re
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from urllib.parse import quote_plus, urlparse
from xml.etree import ElementTree

import requests

from . import cache, news

_SCHEMA = 1
_TTL = 60 * 10
_MAX_BYTES = 2_000_000
_GOOGLE = "https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q="
FEEDS = (
    ("CNBC", "https://www.cnbc.com/id/100003114/device/rss/rss.html"),
    ("CNBC", "https://www.cnbc.com/id/15839069/device/rss/rss.html"),
    ("MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories"),
    ("Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml"),
    (None, _GOOGLE + quote_plus("stock market when:2d")),
    (None, _GOOGLE + quote_plus("S&P 500 stocks when:2d")),
    (None, _GOOGLE + quote_plus("Wall Street stocks today when:2d")),
)
# id, title, driver it can be measured with, what its headlines say
THEMES = tuple((i, t, d, re.compile(p, re.I)) for i, t, d, p in (
    ("oil", "War and oil supply", "oil", r"\b(iran|israel|gulf|hormuz|opec\+?|crude|oil|brent|missiles?|airstrikes?|strikes on|middle east|ceasefire)\b"),
    ("rates", "Inflation and interest rates", "rates", r"\b(fed|federal reserve|fomc|powell|interest rates?|rate (cut|hike)s?|inflation|cpi|pce|treasury yields?|bond yields?|10-year)\b"),
    ("chips", "AI and chips", "chips", r"\b(ai|a\.i\.|artificial intelligence|chips?|chipmakers?|semiconductors?|nvidia|data cent(er|re)s?|openai)\b"),
    ("trade", "Tariffs and trade rules", None, r"\b(tariffs?|trade (war|deal|talks?)|export (ban|bill|curbs?|controls?|rules?)|sanctions?)\b"),
    ("jobs", "Jobs and the consumer", None, r"\b(jobs report|payrolls?|unemployment|jobless|layoffs?|consumer (spending|confidence|sentiment)|retail sales|recession)\b"),
    ("deals", "Deals and listings", None, r"\b(ipo|acquires?|acquisition|merger|takeover|buyout|to buy .{2,40} for \$)\b"),
))


def _clean(text):
    return re.sub(r"\s+", " ", html.unescape(text or "")).replace("\ufffd", "'").strip()


def fetch(url, outlet=None, timeout=8):
    """[{title, url, publisher, published}] from one RSS feed; [] if it doesn't answer."""
    try:
        r = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=timeout)
        r.raise_for_status()
        if len(r.content) > _MAX_BYTES or b"<!ENTITY" in r.content[:4000]:
            return []
        root = ElementTree.fromstring(r.content)
    except (requests.RequestException, ElementTree.ParseError, ValueError):
        return []
    out = []
    for it in root.iter("item"):
        title, link = _clean(it.findtext("title")), (it.findtext("link") or "").strip()
        src = outlet or _clean(it.findtext("source"))
        if src and title.endswith(" - " + src):
            title = title[:-len(src) - 3]
        host = urlparse(link)
        if not title or host.scheme not in ("http", "https"):
            continue
        try:
            when = parsedate_to_datetime(it.findtext("pubDate") or "").astimezone(dt.timezone.utc).isoformat(timespec="minutes")
        except (TypeError, ValueError):
            when = ""
        out.append({"title": title, "url": link, "published": when,
                    "publisher": src or ("Yahoo Finance" if host.netloc.endswith("yahoo.com") else re.sub(r"^www\.", "", host.netloc))})
    return out


def _key(title):
    return re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()[:70]


def company_feed(ticker, name):
    """Headlines for one company: Yahoo's feed by symbol, Google News by name."""
    short = re.sub(r"\(.*?\)|,|\b(Inc|Corp|Corporation|Company|Co|plc|Ltd|Group|Holdings|Incorporated|The|Class [A-C])\b\.?", "", name or ticker).strip() or ticker
    urls = [("https://feeds.finance.yahoo.com/rss/2.0/headline?region=US&lang=en-US&s=" + quote_plus(ticker.replace(".", "-")), None),
            (_GOOGLE + quote_plus(f'"{short}" stock when:7d'), None)]
    with ThreadPoolExecutor(2) as ex:
        got = list(ex.map(lambda a: fetch(*a), urls))
    seen, out = set(), []
    for it in got[0] + got[1][:40]:
        k = _key(it["title"])
        if k not in seen:
            seen.add(k)
            out.append(it)
    return sorted(out, key=lambda x: x["published"], reverse=True)


def read(stories, names):
    """Pure part of now(): file stories under themes and spot companies."""
    themes = []
    for tid, title, driver, pat in THEMES:
        mine = [s for s in stories if pat.search(s["title"])]
        if mine:
            themes.append({"id": tid, "title": title, "driver": driver, "stories": len(mine),
                           "outlets": len({s["publisher"] for s in mine}),
                           "top": _spread(mine, 4)})
    themes.sort(key=lambda t: (t["outlets"], t["stories"]), reverse=True)
    named = {}
    tests = [(t, n, news.matcher(t, n)) for t, n in names]
    for s in stories:
        if news._OPINION.search(s["title"]):
            continue
        for t, n, m in tests:
            if m.search(s["title"]):
                r = news.read(s["title"], t, n)
                e = named.setdefault(t, {"ticker": t, "stories": 0, "outlets": set(), "title": s["title"], "url": s["url"],
                                         "publisher": s["publisher"], "signal": None, "why": None})
                e["stories"] += 1
                e["outlets"].add(s["publisher"])
                if r["signal"] and not e["signal"]:
                    e.update(signal=r["signal"], why=r["why"], title=s["title"], url=s["url"], publisher=s["publisher"])
    named = sorted(named.values(), key=lambda e: (len(e["outlets"]), e["stories"]), reverse=True)[:40]
    for e in named:
        e["outlets"] = len(e["outlets"])
    return themes, named


_MAJOR = {"Reuters", "CNBC", "Bloomberg", "Bloomberg.com", "WSJ", "The Wall Street Journal", "MarketWatch", "AP News", "Associated Press",
          "Financial Times", "The New York Times", "Barron's", "Investor's Business Daily", "BBC", "CNN", "Federal Reserve", "Yahoo Finance"}


def _spread(stories, n):
    """One per outlet: reporting before opinion, established newsrooms first, then newest."""
    out, used = [], set()
    for s in sorted(stories, key=lambda s: (bool(news._OPINION.search(s["title"])), s["publisher"] not in _MAJOR, -_stamp(s))):
        if s["publisher"] not in used:
            used.add(s["publisher"])
            out.append(s)
        if len(out) == n:
            break
    return out


def _stamp(s):
    try:
        return dt.datetime.fromisoformat(s["published"]).timestamp()
    except ValueError:
        return 0


def now(names):
    """{at, outlets, stories, themes, named}. `names` = [(ticker, company name)]."""
    hit = cache.get("headlines_now", _TTL, version=_SCHEMA)
    if hit is not None:
        return hit
    with ThreadPoolExecutor(len(FEEDS)) as ex:
        got = list(ex.map(lambda f: fetch(f[1], f[0]), FEEDS))
    cut = dt.datetime.now(dt.timezone.utc).timestamp() - 3 * 86400
    seen, stories = set(), []
    for s in (s for g in got for s in g):
        k = _key(s["title"])
        if k not in seen and _stamp(s) >= cut:
            seen.add(k)
            stories.append(s)
    if not stories:
        return {"error": "The news feeds aren't answering right now.", "themes": [], "named": []}   # not cached
    themes, named = read(stories, names)
    out = {"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"), "stories": len(stories),
           "outlets": len({s["publisher"] for s in stories}), "themes": themes, "named": named}
    cache.set("headlines_now", out, version=_SCHEMA)
    return out

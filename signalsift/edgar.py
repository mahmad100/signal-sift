"""SEC EDGAR: map tickers to filings and build human-clickable links."""
import datetime as dt

import requests

import config
from . import cache

_HEADERS = {"User-Agent": config.SEC_USER_AGENT, "Accept-Encoding": "gzip, deflate"}
_TICKER_MAP_URL = "https://www.sec.gov/files/company_tickers.json"
_SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{cik10}.json"
_MAP_KEY = "edgar_ticker_map"
_MAP_TTL = 60 * 60 * 24 * 7

# Forms most useful for understanding a stalled stock.
_INTERESTING = {"10-K", "10-Q", "8-K", "DEF 14A", "SC 13D", "SC 13G", "4"}


def _load_map():
    """ticker -> {cik, title}, or None when the lookup itself failed.

    A filings lookup must never be able to take down a detail page: everything
    else on it (prices, fundamentals, analysts, news) is independent of EDGAR.
    The submissions fetch below has always been guarded; this one was not, so a
    refusal here propagated out of profile() and 500'd the whole endpoint.

    The common cause is a 403: SEC refuses any User-Agent without a contact
    email on *every* request, so an unset SIGNALSIFT_SEC_UA lands here for every
    ticker. Returning None (rather than an empty map) lets callers tell "SEC did
    not answer" apart from "ticker is not on EDGAR", and it is deliberately not
    cached so filings come back the moment the agent is fixed.
    """
    cached = cache.get(_MAP_KEY, _MAP_TTL)
    if cached:
        return cached
    try:
        resp = requests.get(_TICKER_MAP_URL, headers=_HEADERS, timeout=20)
        resp.raise_for_status()
        raw = resp.json()
    except (requests.RequestException, ValueError):
        return None
    # raw is {"0": {"cik_str":320193,"ticker":"AAPL","title":"Apple Inc."}, ...}
    mapping = {}
    for row in raw.values():
        mapping[row["ticker"].upper()] = {
            "cik": int(row["cik_str"]),
            "title": row["title"],
        }
    cache.set(_MAP_KEY, mapping)
    return mapping


def cik_for(ticker: str):
    mapping = _load_map()
    if not mapping:
        return None
    return mapping.get(ticker.replace(".", "-").upper()) or mapping.get(ticker.upper())


_SCHEMA = 3  # 2: 8-Ks say what they announce
# What an 8-K announces, by SEC item number, most telling first.
_ITEMS = (("4.02", "Past financials can no longer be relied on"), ("1.05", "Cybersecurity incident"),
          ("1.03", "Bankruptcy"), ("3.01", "Listing at risk"), ("2.06", "Large write-down"),
          ("2.05", "Restructuring or job cuts"), ("4.01", "Changed auditor"), ("2.02", "Quarterly results"),
          ("5.02", "Executive or board change"), ("2.01", "Completed a deal"), ("1.01", "Signed a major agreement"),
          ("1.02", "Ended a major agreement"), ("2.03", "Took on new debt"), ("5.07", "Shareholder vote results"),
          ("7.01", "Investor update"), ("8.01", "Other announcement"))
_FORMS = {"10-K": "Annual report", "10-Q": "Quarterly report", "DEF 14A": "Proxy statement (pay and votes)",
          "4": "Insider bought or sold shares", "SC 13D": "Large investor with a say", "SC 13G": "Large passive investor"}
_MAX_INSIDER = 3   # these arrive in batches and would crowd out everything else


def _meaning(form, items):
    """Plain words for a filing, or "" when the form speaks for itself."""
    base = form.replace("/A", "")
    got = {i.strip() for i in (items or "").split(",")}
    text = next((w for code, w in _ITEMS if code in got), "") if base == "8-K" else _FORMS.get(base, "")
    return f"{text} (amended)" if text and form.endswith("/A") else text


def annual_eps(ticker, year_ends):
    """Diluted EPS as filed in 10-Ks, one per fiscal year end ("YYYY-MM-DD"), None where
    there isn't one. Later filings win, because they restate for stock splits."""
    entry = cik_for(ticker)
    if not entry or not year_ends:
        return [None] * len(year_ends)
    got = {}
    for tag in ("EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"):
        try:
            resp = requests.get(f"https://data.sec.gov/api/xbrl/companyconcept/CIK{entry['cik']:010d}/us-gaap/{tag}.json",
                                headers=_HEADERS, timeout=15)
            resp.raise_for_status()
            facts = resp.json()["units"]["USD/shares"]
        except (requests.RequestException, ValueError, KeyError):
            continue
        for f in sorted(facts, key=lambda f: f.get("filed", "")):
            try:
                end = dt.date.fromisoformat(f["end"])
                if f["form"].startswith("10-K") and 340 <= (end - dt.date.fromisoformat(f["start"])).days <= 380:
                    got[end] = float(f["val"])
            except (KeyError, TypeError, ValueError):
                continue
        if got:
            break
    # Yahoo rounds year ends to the month; the filings carry the real day.
    near = lambda d: min(got, key=lambda e: abs((e - d).days), default=None)
    out = []
    for y in year_ends:
        d = dt.date.fromisoformat(y)
        e = near(d)
        out.append(got[e] if e and abs((e - d).days) <= 20 else None)
    return out


def recent_filings(ticker: str, limit: int = 12):
    """Return recent notable filings with direct links, newest first."""
    key = f"edgar_{ticker.upper()}"
    cached = cache.get(key, config.DETAIL_TTL, version=_SCHEMA)
    if cached is not None:
        return cached

    mapping = _load_map()
    if mapping is None:
        # SEC did not answer. Not cached, so a fixed user-agent takes effect at once.
        return {"error": "EDGAR is not answering right now, so filings are unavailable. "
                         "If this persists, SIGNALSIFT_SEC_UA needs a contact email.",
                "filings": []}

    entry = mapping.get(ticker.replace(".", "-").upper()) or mapping.get(ticker.upper())
    if not entry:
        result = {"error": "No CIK found for ticker on EDGAR.", "filings": []}
        cache.set(key, result, version=_SCHEMA)
        return result

    cik = entry["cik"]
    cik10 = str(cik).zfill(10)
    try:
        resp = requests.get(_SUBMISSIONS_URL.format(cik10=cik10),
                            headers=_HEADERS, timeout=20)
        resp.raise_for_status()
        data = resp.json()
    except requests.RequestException as exc:
        return {"error": f"EDGAR fetch failed: {exc}", "filings": []}

    recent = data.get("filings", {}).get("recent", {})
    forms = recent.get("form", [])
    dates = recent.get("filingDate", [])
    accns = recent.get("accessionNumber", [])
    docs = recent.get("primaryDocument", [])
    descs = recent.get("primaryDocDescription", [])
    items = recent.get("items", [])

    filings = []
    for i in range(len(forms)):
        form = forms[i]
        if form not in _INTERESTING or (form == "4" and sum(f["form"] == "4" for f in filings) >= _MAX_INSIDER):
            continue
        accn = accns[i].replace("-", "")
        doc = docs[i] if i < len(docs) else ""
        url = f"https://www.sec.gov/Archives/edgar/data/{cik}/{accn}/{doc}" if doc else \
              f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={cik10}"
        filings.append({
            "form": form,
            "date": dates[i] if i < len(dates) else "",
            "description": descs[i] if i < len(descs) else "",
            "meaning": _meaning(form, items[i] if i < len(items) else ""),
            "url": url,
        })
        if len(filings) >= limit:
            break

    result = {
        "cik": cik,
        "company": entry["title"],
        "edgar_url": f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={cik10}&type=&dateb=&owner=include&count=40",
        "filings": filings,
    }
    cache.set(key, result, version=_SCHEMA)
    return result

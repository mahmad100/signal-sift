"""Company-wide fundamentals for the whole index, so one stock can be ranked
against the others: valuation, growth, quality, debt, and the next earnings date.

One Yahoo "info" call per name, made by the precompute job. Best-effort: names that
don't answer keep the values already published (they change slowly), and a total
failure leaves the screen without these columns rather than stopping it.
"""
import concurrent.futures as cf
import datetime as dt
import math

import yfinance as yf

from . import prices

_MAX_WORKERS = 8

# our key -> (Yahoo's keys, multiplier, lowest and highest value we believe)
_FIELDS = {
    "fpe": (("forwardPE",), 1, 0, 1000),
    "tpe": (("trailingPE",), 1, 0, 2000),
    "pb": (("priceToBook",), 1, 0, 500),
    "ev_ebitda": (("enterpriseToEbitda",), 1, 0, 500),
    "roe": (("returnOnEquity",), 1, -5, 5),
    "op_margin": (("operatingMargins",), 1, -5, 1),
    "rev_growth": (("revenueGrowth",), 1, -1, 10),
    "debt_equity": (("debtToEquity",), 0.01, 0, 50),     # Yahoo sends a percent
    "div_yield": (("dividendYield",), 0.01, 0, 0.5),     # likewise
    "short_float": (("shortPercentOfFloat",), 1, 0, 1),
    "beta": (("beta",), 1, -3, 6),
}


def _num(v):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _round(v):
    return None if v is None else float(f"{v:.4g}")


def from_info(info, now=None):
    """The factor fields for one company, from Yahoo's info dict. Missing = None."""
    out = {}
    for key, (names, mult, lo, hi) in _FIELDS.items():
        v = next((x for x in (_num(info.get(n)) for n in names) if x is not None), None)
        v = None if v is None else v * mult
        out[key] = _round(v) if v is not None and lo <= v <= hi else None
    cap, fcf = _num(info.get("marketCap")), _num(info.get("freeCashflow"))
    out["fcf_yield"] = _round(fcf / cap) if cap and fcf is not None and abs(fcf / cap) < 1 else None
    # Next fiscal year's expected EPS against this year's. Meaningless around a loss.
    this, nxt = _num(info.get("epsCurrentYear")), _num(info.get("epsForward"))
    out["eps_growth"] = _round(nxt / this - 1) if this and nxt and this > 0 and abs(nxt / this - 1) < 10 else None
    px, avg = _num(info.get("regularMarketPrice")), _num(info.get("twoHundredDayAverage"))
    out["vs_200d"] = _round(px / avg - 1) if px and avg else None
    px, target = _num(info.get("currentPrice")) or px, _num(info.get("targetMeanPrice"))
    out["target_gap"] = _round(target / px - 1) if px and target else None
    # Only a date still to come is a "next" report.
    now = now or dt.datetime.now(dt.timezone.utc)
    when = _num(info.get("earningsTimestampStart")) or _num(info.get("earningsTimestamp"))
    day = dt.datetime.fromtimestamp(when, dt.timezone.utc) if when else None
    out["next_report"] = day.strftime("%Y-%m-%d") if day and day.date() >= now.date() else None
    out["report_estimated"] = bool(info.get("isEarningsDateEstimate")) if out["next_report"] else None
    return out


def _one(ticker):
    info = yf.Ticker(prices.to_yahoo(ticker)).info or {}
    return from_info(info) if _num(info.get("regularMarketPrice")) else None


def get_all(tickers, previous=None):
    """{ticker: fields}. `previous` is the same mapping from the last good run."""
    previous, out = previous or {}, {}
    with cf.ThreadPoolExecutor(max_workers=_MAX_WORKERS) as ex:
        futures = {ex.submit(_one, t): t for t in tickers}
        for fut in cf.as_completed(futures):
            t = futures[fut]
            try:
                got = fut.result()
            except Exception:  # noqa: BLE001 - one name's failure is not the run's
                got = None
            if got or previous.get(t):
                out[t] = got or previous[t]
    return out

"""Full company profile for the pitchbook page: fundamentals, history, valuation."""
import concurrent.futures as cf
import math

import pandas as pd
import yfinance as yf

import config
from . import analysts, cache, edgar, factors, fundamentals, news, prices

# Bump when the profile payload shape changes (e.g. long windows in returns).
_SCHEMA = 10

# A profile with pieces missing because a source failed is kept only this long, so
# a bad minute at Yahoo or SEC can't blank a page for the rest of the day.
_PARTIAL_TTL = 60 * 5


def _g(info, *keys):
    for k in keys:
        v = info.get(k)
        if v is not None:
            return v
    return None


def _history_from(stock_s, bench_s, downsample=4, daily=260):
    """Normalize the two 5-year Series to 100 at a shared start, for the chart.

    Every Nth point, except the last year, which stays daily so the short ranges
    of the chart have something to draw.
    """
    if stock_s.empty:
        return {"series": [], "benchmark": []}
    # ~5 years ending at the latest point, and a shared start for both series.
    start = max(stock_s.index[0], stock_s.index[-1] - pd.Timedelta(days=1826))
    if not bench_s.empty:
        start = max(start, bench_s.index[0])

    def norm(s):
        s = s[s.index >= start].dropna()
        if s.empty:
            return []
        base = float(s.iloc[0])
        pts = []
        items = list(s.items())
        for i, (ts, v) in enumerate(items):
            if i % downsample and i < len(items) - daily:
                continue
            d = ts.strftime("%Y-%m-%d") if hasattr(ts, "strftime") else str(ts)
            pts.append({"t": d, "c": round(float(v), 2),
                        "n": round(float(v) / base * 100.0, 2)})
        return pts

    return {"series": norm(stock_s), "benchmark": norm(bench_s)}


def _five_year_series(ysym):
    """Cached 5-year daily close Series (or empty Series)."""
    key = f"hist5y_{ysym}"
    # As fresh as the screen, so the table and the detail page can't disagree.
    cached = cache.get(key, config.SCREEN_TTL)
    if cached is not None:
        return pd.Series({pd.Timestamp(k): v for k, v in cached.items()}).sort_index()
    df = prices.download_closes([ysym], lookback_days=1825)
    if df.empty or ysym not in df.columns:
        return pd.Series(dtype=float)
    s = df[ysym].dropna()
    cache.set(key, {d.strftime("%Y-%m-%d"): float(v) for d, v in s.items()})
    return s


def _pe_history(series, fund):
    """Annual P/E: fiscal year-end price ÷ that year's diluted EPS."""
    dates = (fund or {}).get("year_dates") or []
    eps = (fund or {}).get("eps") or []
    years = (fund or {}).get("years") or []
    out = {"years": [], "pe": []}
    if series.empty or not dates:
        return out
    for i, d in enumerate(dates):
        e = eps[i] if i < len(eps) else None
        px = prices._asof_price(series, pd.Timestamp(d))
        out["years"].append(years[i] if i < len(years) else d[:4])
        out["pe"].append((px / e) if (px and e and e > 0) else None)
    return out


def profile(ticker: str) -> dict:
    key = f"company_{ticker.upper()}"
    cached = (cache.get(key, config.SCREEN_TTL, version=_SCHEMA)
              or cache.get(key + "_partial", _PARTIAL_TTL, version=_SCHEMA))
    if cached is not None:
        return cached

    ysym = prices.to_yahoo(ticker)
    bench = prices.to_yahoo(config.BENCHMARK)
    info = {}
    try:
        info = yf.Ticker(ysym).info or {}
    except Exception:
        info = {}

    five_year = _five_year_series(ysym)
    spy_five = _five_year_series(bench)
    hist = _history_from(five_year, spy_five)
    # Independent sources, so ask them all at once.
    name = _g(info, "longName", "shortName") or ticker.upper()
    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        jobs = [ex.submit(f, *a) for f, *a in (
            (fundamentals.get, ticker), (analysts.expectations, ticker),
            (edgar.recent_filings, ticker), (news.recent, ticker, name))]
        fund, expect, filings, headlines = (j.result() for j in jobs)

    # Trailing returns over every window (incl. 1Y-5Y) from the 5-year series.
    rets = prices.trailing_returns(five_year) if not five_year.empty \
        else {k: None for k in config.WINDOWS}
    brets = prices.trailing_returns(spy_five) if not spy_five.empty else {}
    excess = {k: (rets[k] - brets[k]) if (rets.get(k) is not None
              and brets.get(k) is not None) else None for k in config.WINDOWS}

    price = _g(info, "currentPrice", "regularMarketPrice")
    prev = _g(info, "previousClose", "regularMarketPreviousClose")
    day_chg = (price / prev - 1.0) if (price and prev) else None

    result = {
        "ticker": ticker.upper(),
        "kind": "bank" if fundamentals.is_lender(_g(info, "industry"), fund) else None,
        "identity": {
            "name": name,
            "sector": _g(info, "sector"),
            "industry": _g(info, "industry"),
            "website": _g(info, "website"),
            "employees": _g(info, "fullTimeEmployees"),
            "country": _g(info, "country"),
            "city": _g(info, "city"),
            "summary": _g(info, "longBusinessSummary"),
        },
        "market": {
            "price": price,
            "day_change": day_chg,
            "market_cap": _g(info, "marketCap"),
            "shares_out": _g(info, "sharesOutstanding"),
            "week52_high": _g(info, "fiftyTwoWeekHigh"),
            "week52_low": _g(info, "fiftyTwoWeekLow"),
            "beta": _g(info, "beta"),
            "avg_volume": _g(info, "averageVolume", "averageDailyVolume10Day"),
            "dividend_yield": _g(info, "dividendYield"),
        },
        "valuation": {
            "trailing_pe": _g(info, "trailingPE"),
            "forward_pe": _g(info, "forwardPE"),
            "peg": _g(info, "trailingPegRatio", "pegRatio"),
            "price_to_book": _g(info, "priceToBook"),
            "price_to_tangible": _price_to_tangible(_g(info, "marketCap"), fund),
            "price_to_sales": _g(info, "priceToSalesTrailing12Months"),
            "ev_ebitda": _g(info, "enterpriseToEbitda"),
            "ev_revenue": _g(info, "enterpriseToRevenue"),
        },
        "profitability": {
            "gross_margin": _g(info, "grossMargins"),
            "operating_margin": _g(info, "operatingMargins"),
            "profit_margin": _g(info, "profitMargins"),
            "roe": _g(info, "returnOnEquity"),
            "roa": _g(info, "returnOnAssets"),
            "revenue_growth": _g(info, "revenueGrowth"),
            "earnings_growth": _g(info, "earningsGrowth", "earningsQuarterlyGrowth"),
            "total_revenue": _g(info, "totalRevenue"),
            "free_cashflow": _g(info, "freeCashflow"),
        },
        "returns": rets,
        "excess": excess,
        "history": hist,
        "fundamentals": fund,
        "pe_history": _pe_history(five_year, fund),
        "factors": factors.from_info(info),
        "balance": {"cash": _g(info, "totalCash"), "debt": _g(info, "totalDebt"),
                    "current_ratio": _g(info, "currentRatio"), "fcf": _g(info, "freeCashflow")},
        "analysts": expect,
        "filings": filings,
        "news": headlines,
    }
    result["analyst_count"] = result["analysts"].get("rating", {}).get("num_analysts")
    result = _finite(result)
    result["why"] = _narrative(result)
    result["partial"] = bool(
        price is None or five_year.empty or spy_five.empty or fund.get("error")
        or result["news"].get("error") or result["filings"].get("error"))
    cache.set(key + "_partial" if result["partial"] else key, result, version=_SCHEMA)
    return result


def _price_to_tangible(market_cap, fund):
    """Market value over tangible common equity at the last fiscal year end."""
    book = [v for v in (fund or {}).get("tangible_book") or [] if v is not None]
    return market_cap / book[-1] if market_cap and book and book[-1] > 0 else None


def _finite(v):
    """NaN and infinities -> None, all the way down. Yahoo sends both (sometimes as
    the string "Infinity"), and a browser can't parse them as JSON."""
    if isinstance(v, dict):
        return {k: _finite(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_finite(x) for x in v]
    if isinstance(v, float):
        return v if math.isfinite(v) else None
    if isinstance(v, str) and v in ("Infinity", "-Infinity", "NaN"):
        return None
    return v


def _num(v):
    """A finite number, or None. Yahoo sometimes sends "Infinity" or NaN."""
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _narrative(p):
    """A few plain sentences on what the numbers say, whichever way they point."""
    out = []
    r, ex = p["returns"], p["excess"]
    r1, ex1 = _num(r.get("1Y")), _num(ex.get("1Y"))
    if r1 is not None and ex1 is not None:
        gap = f"{abs(ex1) * 100:.1f} points"
        out.append(f"{_moved(r1)} over 12 months, " + (
            "roughly in line with the S&P 500." if abs(ex1) <= 0.05
            else f"{gap} {'ahead of' if ex1 > 0 else 'behind'} the S&P 500."))
    r5, ex5 = _num(r.get("5Y")), _num(ex.get("5Y"))
    if r5 is not None and ex5 is not None:
        out.append(f"{_moved(r5)} over five years, against {_pct(r5 - ex5)} for the S&P 500.")

    up = _num(p["analysts"].get("targets", {}).get("upside_pct"))
    if up is not None:
        out.append("Analysts' average price target is " + (
            "about where the shares trade now." if abs(up) < 0.02
            else f"{abs(up) * 100:.1f}% {'above' if up > 0 else 'below'} today's price."))

    fwd, trail = _num(p["valuation"].get("forward_pe")), _num(p["valuation"].get("trailing_pe"))
    if fwd and trail and fwd > 0 and trail > 0:
        pes = f"Forward P/E is {fwd:.1f}x against {trail:.1f}x trailing: "
        if fwd < trail * 0.95:
            out.append(pes + "analysts expect earnings to rise." + (
                " A multiple this low can also mean the market doubts those estimates."
                if fwd < 10 else ""))
        elif fwd > trail * 1.05:
            out.append(pes + "analysts expect earnings to fall.")

    rg = _num(p["profitability"].get("revenue_growth"))
    if rg is not None:
        line = f"Revenue {'grew' if rg >= 0 else 'shrank'} {abs(rg) * 100:.1f}% year over year"
        if r1 is not None and rg > 0.03 and r1 < -0.05:
            line += " while the shares fell"
        elif r1 is not None and rg < 0 and r1 > 0.05:
            line += " even as the shares rose"
        out.append(line + ".")
    out.append("Check the filings below for guidance changes, buybacks, insider "
               "activity or litigation behind the move.")
    return out


def _moved(v):
    if abs(v) < 0.005:
        return "Shares are flat"
    return f"Shares are {'up' if v > 0 else 'down'} {abs(v) * 100:.1f}%"


def _pct(v):
    return "—" if v is None else f"{'+' if v >= 0 else ''}{v * 100:.1f}%"

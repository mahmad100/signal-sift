"""What each stock has tended to do when oil, interest rates or chip stocks move.

For every name: a year of daily returns explained by the market and one driver at a
time, so the number left for the driver is what the market doesn't account for. A link
is kept only when it is clear (|t| >= 3). The three drivers here are the ones that held
up when measured on one year and checked on the next; the dollar, gold, bitcoin and
volatility did not, and were left out. That check is rerun on every build (`track`).
"""
import numpy as np

from . import prices

# id, symbol, name, unit ("pct" = percent change, "pts" = percentage points)
DRIVERS = (("oil", "CL=F", "Oil", "pct"), ("rates", "^TNX", "10-year Treasury yield", "pts"), ("chips", "SMH", "Chip stocks", "pct"))
SYMBOLS = [d[1] for d in DRIVERS]
_YEAR = 252
_MIN_DAYS = 150
_CLEAR = 3.0


def _fit(y, market, driver):
    """(alpha, market beta, driver beta, t of driver beta) or None."""
    ok = np.isfinite(y) & np.isfinite(market) & np.isfinite(driver)
    if ok.sum() < _MIN_DAYS:
        return None
    x = np.column_stack([np.ones(ok.sum()), market[ok], driver[ok]])
    try:
        inv = np.linalg.inv(x.T @ x)
    except np.linalg.LinAlgError:
        return None
    k = inv @ x.T @ y[ok]
    e = y[ok] - x @ k
    se = float(np.sqrt(e @ e / (ok.sum() - 3) * inv[2, 2]))
    return (*map(float, k), float(k[2]) / se if se > 0 else 0.0)


def _track(ret, market, driver):
    """Measured on the year before last, checked on the big days of the year after:
    how often were linked stocks on the side the link said (market move removed)?"""
    if len(ret) < 2 * _YEAR:
        return None
    a, b = slice(-2 * _YEAR, -_YEAR), slice(-_YEAR, None)
    fits = {c: _fit(ret[c].values[a], market[a], driver[a]) for c in ret}
    fits = {c: f for c, f in fits.items() if f and abs(f[3]) >= _CLEAR}
    d, m = driver[b], market[b]
    size = np.abs(d)
    big = np.where(size >= np.nanquantile(size, 0.9))[0]
    right = total = 0
    for c, f in fits.items():
        y = ret[c].values[b]
        for i in big:
            left = y[i] - f[1] * m[i]
            if np.isfinite(left):
                total += 1
                right += (left > 0) == (f[2] * d[i] > 0)
    return {"right": round(right / total, 3), "days": int(len(big)), "stocks": len(fits)} if total else None


def measure(closes, driver_closes, tickers, benchmark):
    """({driver meta}, {ticker: {"market": b, "oil": b, ...}}) from daily closes."""
    c = closes.sort_index()
    bench = prices.to_yahoo(benchmark)
    c = c[c[bench].notna()]
    dc = driver_closes.sort_index()
    dc.index = dc.index.tz_localize(None) if dc.index.tz is not None else dc.index
    c.index = c.index.tz_localize(None) if c.index.tz is not None else c.index
    dc = dc.ffill().reindex(c.index, method="ffill")
    cols = {t: prices.to_yahoo(t) for t in tickers if prices.to_yahoo(t) in c}
    ret = c[list(cols.values())].pct_change(fill_method=None).iloc[1:]
    market = c[bench].pct_change(fill_method=None).values[1:]
    out, meta = {t: {} for t in cols}, []
    for t, s in cols.items():
        y, m = ret[s].values[-_YEAR:], market[-_YEAR:]
        ok = np.isfinite(y) & np.isfinite(m)
        if ok.sum() >= _MIN_DAYS:
            out[t]["market"] = round(float(np.cov(y[ok], m[ok])[0, 1] / np.var(m[ok], ddof=1)), 3)
    for key, sym, name, unit in DRIVERS:
        if sym not in dc or dc[sym].dropna().empty:
            continue
        p = dc[sym]
        d = (p.diff() if unit == "pts" else p.pct_change(fill_method=None)).values[1:]
        n = 0
        for t, s in cols.items():
            f = _fit(ret[s].values[-_YEAR:], market[-_YEAR:], d[-_YEAR:])
            if f and abs(f[3]) >= _CLEAR:
                out[t][key] = round(f[2], 4)
                n += 1
        last = float(p.iloc[-1])
        ago = lambda k: float(p.iloc[-1 - k]) if len(p) > k else None
        change = {w: (round(last - ago(k), 3) if unit == "pts" else round(last / ago(k) - 1, 4)) if ago(k) else None
                  for w, k in (("1D", 1), ("1W", 5), ("1M", 21), ("1Y", 252))}
        meta.append({"id": key, "name": name, "unit": unit, "level": round(last, 2), "change": change,
                     "linked": n, "track": _track(ret, market, d)})
    return meta, out

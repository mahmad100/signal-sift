"""Core screen: compute trailing returns for the universe and flag stalled names."""
import datetime as dt
import json
import os

import pandas as pd

import config
from . import cache, drivers, factors, marketcaps, prices, universe

_CACHE_KEY = "screen_latest"
_HISTORY_KEY = "history_latest"


def _benchmark_returns(closes):
    ysym = prices.to_yahoo(config.BENCHMARK)
    if ysym in closes.columns:
        return prices.trailing_returns(closes[ysym])
    return {k: None for k in config.WINDOWS}


def _load_precomputed():
    """Load the committed precomputed screen (refreshed by the GitHub Action)."""
    path = config.PRECOMPUTED_SCREEN
    if not os.path.exists(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except (json.JSONDecodeError, OSError):
        return None


def _load_json(path):
    if not os.path.exists(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except (json.JSONDecodeError, OSError):
        return None


def _history_payload(closes, tickers, generated_at):
    """Compact price paths for the Weights charts, from the closes already pulled.

    Each value is that day's close divided by the latest close (1.0 = today), so
    the client can value any basket at any date as market_cap × value — the same
    constant-share-count assumption the lookback weights use. Before the recent
    window: the last trading day of every week and of every month (so month- and
    year-end ranges start on the right close); daily inside it. 4 significant
    digits; null before a name's first trade.
    """
    ymap = {prices.to_yahoo(t): t for t in list(tickers) + [config.BENCHMARK]}
    c = closes[[y for y in ymap if y in closes.columns]].sort_index().ffill()
    if c.empty:
        return None
    # Yahoo can hand back more than was asked for; keep the span the windows use.
    c = c[c.index >= c.index[-1] - dt.timedelta(days=config.HISTORY_LOOKBACK_DAYS)]
    cutoff = c.index[-1] - dt.timedelta(days=config.HISTORY_DAILY_DAYS)
    old = c[c.index < cutoff]
    keep = (old.groupby(old.index.to_period("W-FRI")).tail(1).index
            .union(old.groupby(old.index.to_period("M")).tail(1).index))
    h = pd.concat([old.loc[keep], c[c.index >= cutoff]]).dropna(how="all")
    rel = h.divide(c.iloc[-1])
    series = {}
    for ysym, t in ymap.items():
        if ysym not in rel.columns:
            continue
        col = rel[ysym]
        series[t] = [None if v != v else float(f"{v:.4g}") for v in col.tolist()]
    return {
        "generated_at": generated_at,
        "dates": [d.strftime("%Y-%m-%d") for d in rel.index],
        "series": series,
    }


def get_history():
    """Price paths for the Weights charts, or None. Serverless serves the
    committed file; locally it comes from the last live pull (running one if
    there's none cached), so it always matches the screen it was built with."""
    if not config.LIVE_SCREEN:
        return _load_json(config.PRECOMPUTED_HISTORY)
    hist = cache.get(_HISTORY_KEY, config.SCREEN_TTL)
    if hist:
        return hist
    run_screen(force=True)
    return cache.get(_HISTORY_KEY, config.SCREEN_TTL) or _load_json(config.PRECOMPUTED_HISTORY)


def _live_screen():
    """Run the live pull and build the full payload, or None if the pull is empty.

    Only ever called where there's time for it: locally, and on the GitHub runner
    that builds the precompute. Never inside a serverless request — see run_screen.
    """
    consts = universe.get_constituents()
    tickers = [c["ticker"] for c in consts]
    meta = {c["ticker"]: c for c in consts}

    # Include the benchmark in the same batch download. Pull ~5y so the long
    # trend windows (1Y-5Y) all have a lookback price.
    closes = prices.download_closes(tickers + [config.BENCHMARK],
                                    lookback_days=config.HISTORY_LOOKBACK_DAYS)
    if closes is None or closes.empty:
        return None
    # One session for everyone: retry the names Yahoo left blank, then drop the
    # newest day if it still isn't there for nearly all of them.
    closes = prices.fill_gaps(closes, tickers + [config.BENCHMARK],
                              config.HISTORY_LOOKBACK_DAYS)
    closes = prices.drop_partial_days(closes, must_have=prices.to_yahoo(config.BENCHMARK))
    as_of = closes.index[-1].strftime("%Y-%m-%d")
    bench = _benchmark_returns(closes)

    rows = []
    for t in tickers:
        ysym = prices.to_yahoo(t)
        if ysym not in closes.columns:
            continue
        series = closes[ysym]
        rets = prices.trailing_returns(series)
        price = prices.latest_price(series)
        if price is None or all(v is None for v in rets.values()):
            continue

        excess = {
            k: (rets[k] - bench[k]) if (rets[k] is not None and bench[k] is not None) else None
            for k in config.WINDOWS
        }
        stalled = [k for k, v in rets.items()
                   if v is not None and v <= config.DEFAULT_STALL_CEILING]

        rows.append({
            "ticker": t,
            "name": meta[t]["name"],
            "sector": meta[t]["sector"],
            "price": round(price, 2),
            "returns": {k: rets[k] for k in config.WINDOWS},
            "excess": excess,
            **prices.risk(series),
            "stalled_windows": stalled,
            "stall_score": len(stalled),
        })

    if not rows:
        return None

    # Approximate index weights: implied shares × current price, so market cap
    # tracks the latest price.
    shares_map = marketcaps.get_shares([r["ticker"] for r in rows])
    for r in rows:
        s = shares_map.get(r["ticker"])
        r["market_cap"] = int(round(s * r["price"])) if s and r["price"] else None

    # Fundamentals to rank names against each other. Extra columns, never a blocker.
    try:
        old = {r["ticker"]: r["f"] for r in (_load_precomputed() or {}).get("rows", []) if r.get("f")}
        got = factors.get_all([r["ticker"] for r in rows], old)
    except Exception as exc:  # noqa: BLE001
        print(f"factors failed: {exc}")
        got = {}
    for r in rows:
        r["f"] = got.get(r["ticker"])

    # What moves each name besides the market. Also extra, also never a blocker.
    moved_by = []
    try:
        dc = prices.download_closes(drivers.SYMBOLS, lookback_days=900)
        moved_by, links = drivers.measure(closes, dc, [r["ticker"] for r in rows], config.BENCHMARK)
        for r in rows:
            r["s"] = links.get(r["ticker"]) or {}
    except Exception as exc:  # noqa: BLE001
        print(f"drivers failed: {exc}")

    generated_at = dt.datetime.now().isoformat(timespec="seconds")
    try:
        hist = _history_payload(closes, [r["ticker"] for r in rows], generated_at)
        if hist:
            cache.set(_HISTORY_KEY, hist)
    except Exception as exc:  # the charts fall back to lookback points; never fail the screen
        print(f"history build failed: {exc}")

    return {
        "generated_at": generated_at,
        "as_of": as_of,   # the trading day these prices belong to
        "windows": list(config.WINDOWS.keys()),
        "stall_ceiling": config.DEFAULT_STALL_CEILING,
        "benchmark": config.BENCHMARK,
        "benchmark_returns": bench,
        "drivers": moved_by,
        "universe_size": len(tickers),
        "evaluated": len(rows),
        "rows": rows,
    }


def run_screen(force: bool = False) -> dict:
    """Return the screen payload.

    Precedence: fresh short-lived cache → serverless serves the committed precompute
    → live pull. On serverless a **Refresh** (force) only bypasses the short-lived
    cache and re-reads the committed file, so it picks up whatever the precompute
    Action last published and can never time out. Getting genuinely *new* prices
    there means running the Action (see ghactions.dispatch + /api/refresh), not
    pulling in-request. Locally, every pull is fully live.
    """
    if not force:
        cached = cache.get(_CACHE_KEY, config.SCREEN_TTL)
        if cached:
            return cached

    if not config.LIVE_SCREEN:
        pre = _load_precomputed()
        if pre:
            cache.set(_CACHE_KEY, pre)
            return pre
        # No precompute yet — fall through to a (slow) live pull as a last resort.

    fresh = _live_screen()
    if fresh:
        cache.set(_CACHE_KEY, fresh)
        return fresh
    # Everything failed; serve the precompute if present, else an empty screen.
    return _load_precomputed() or {
        "generated_at": dt.datetime.now().isoformat(timespec="seconds"),
        "windows": list(config.WINDOWS.keys()),
        "stall_ceiling": config.DEFAULT_STALL_CEILING,
        "benchmark": config.BENCHMARK,
        "benchmark_returns": {k: None for k in config.WINDOWS},
        "universe_size": 0, "evaluated": 0, "rows": [],
    }


def canonical(ticker):
    """The screen's spelling of a ticker (BRK-B -> BRK.B), or None if it isn't in
    the index. Never triggers a pull; with no screen on disk, anything goes."""
    payload = cache.get(_CACHE_KEY, config.SCREEN_TTL) or _load_precomputed() or {}
    known = {r["ticker"] for r in payload.get("rows", [])}
    if not known:
        return ticker
    for t in (ticker, ticker.replace("-", ".")):
        if t in known:
            return t
    return None


def _resolve_ceiling(payload, ceiling):
    return payload["stall_ceiling"] if ceiling is None else ceiling


def filter_rows(payload: dict, sector: str = None, ceiling: float = None,
                status: str = "all", over: str = "1Y", sort: str = None,
                direction: str = "desc"):
    """Filter/sort the full universe for the explorer view.

    sector    : restrict to one GICS sector.
    ceiling   : stall ceiling used to classify growing vs. stalled.
    status    : 'all' | 'growing' | 'stalled' (judged over the reference window).
    over      : reference window for growth classification (e.g. '1Y').
    sort      : window label or 'stall'. Defaults to the reference window.
    direction : 'asc' | 'desc'.
    """
    windows = payload["windows"]
    if over not in windows:
        over = windows[-1]
    if sort is None:
        sort = over
    if sort != "stall" and sort not in windows:
        sort = over
    ceil = _resolve_ceiling(payload, ceiling)

    out = []
    for r in payload["rows"]:
        if ceiling is not None:
            stalled = [k for k, v in r["returns"].items()
                       if v is not None and v <= ceiling]
            score = len(stalled)
        else:
            stalled, score = r["stalled_windows"], r["stall_score"]

        ref = r["returns"].get(over)
        growing = ref is not None and ref > ceil

        if status == "growing" and not growing:
            continue
        if status == "stalled" and (ref is None or growing):
            continue
        if sector and r["sector"] != sector:
            continue

        out.append(dict(r, stalled_windows=stalled, stall_score=score,
                        growing=growing, ref_return=ref))

    def key(row):
        if sort == "stall":
            return row["stall_score"]
        v = row["returns"].get(sort)
        return v if v is not None else float("-inf")

    out.sort(key=key, reverse=(direction != "asc"))
    return out


def sector_stats(payload: dict, over: str = "1Y", ceiling: float = None):
    """Aggregate per-GICS-sector: median returns, growing vs. stalled counts."""
    import statistics

    windows = payload["windows"]
    if over not in windows:
        over = windows[-1]
    ceil = _resolve_ceiling(payload, ceiling)

    groups = {}
    for r in payload["rows"]:
        groups.setdefault(r["sector"] or "Unknown", []).append(r)

    def med(vals):
        return statistics.median(vals) if vals else None

    stats = []
    for sec, rows in groups.items():
        median_by_window = {}
        for w in windows:
            vals = [x["returns"][w] for x in rows if x["returns"].get(w) is not None]
            median_by_window[w] = med(vals)
        refs = [x["returns"][over] for x in rows if x["returns"].get(over) is not None]
        growing = sum(1 for v in refs if v > ceil)
        stalled = len(refs) - growing
        ranked = sorted(rows, key=lambda x: (x["returns"].get(over)
                        if x["returns"].get(over) is not None else float("-inf")))
        stats.append({
            "sector": sec,
            "count": len(rows),
            "median_by_window": median_by_window,
            "median_over": med(refs),
            "growing": growing,
            "stalled": stalled,
            "pct_growing": (growing / len(refs)) if refs else None,
            "best": {"ticker": ranked[-1]["ticker"],
                     "ret": ranked[-1]["returns"].get(over)} if ranked else None,
            "worst": {"ticker": ranked[0]["ticker"],
                      "ret": ranked[0]["returns"].get(over)} if ranked else None,
        })

    stats.sort(key=lambda s: (s["median_over"] if s["median_over"] is not None
                              else float("-inf")), reverse=True)
    return {
        "over": over,
        "ceiling": ceil,
        "benchmark_over": payload["benchmark_returns"].get(over),
        "windows": windows,
        "sectors": stats,
    }

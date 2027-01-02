"""Analyst expectations via yfinance (price targets, ratings, estimates)."""
import yfinance as yf

import config
from . import cache, prices


_SCHEMA = 2  # 2: estimate revisions, surprise history, rating changes


def _records(frame, limit=None, tail=False):
    """A yfinance table as plain dicts, its index included; [] if it isn't there."""
    if frame is None or getattr(frame, "empty", True):
        return []
    f = frame.reset_index()
    if limit:
        f = f.tail(limit) if tail else f.head(limit)
    return [{k: (v.strftime("%Y-%m-%d") if hasattr(v, "strftime") else v.item() if hasattr(v, "item") else v)
             for k, v in row.items()} for row in f.to_dict("records")]


def _table(get):
    try:
        return get()
    except Exception:  # noqa: BLE001 - each table is optional
        return None


def _outlook(tk):
    """How expectations are moving: EPS estimates now and 90 days ago, revisions up
    and down, the last few results against estimates, and recent rating changes."""
    by = lambda get: {r.get("period"): r for r in _records(_table(get))}
    trend, rev = by(lambda: tk.eps_trend), by(lambda: tk.eps_revisions)
    est, sales = by(lambda: tk.earnings_estimate), by(lambda: tk.revenue_estimate)
    years = {}
    for p in ("0y", "+1y"):
        t, r, e, s = (d.get(p) or {} for d in (trend, rev, est, sales))
        years[p] = {"eps": t.get("current") or e.get("avg"), "eps_30d": t.get("30daysAgo"), "eps_90d": t.get("90daysAgo"),
                    "up": r.get("upLast30days"), "down": r.get("downLast30days"), "low": e.get("low"), "high": e.get("high"),
                    "growth": e.get("growth"), "sales_growth": s.get("growth"), "analysts": e.get("numberOfAnalysts")}
    results = [{"quarter": r.get("quarter"), "actual": r.get("epsActual"), "estimate": r.get("epsEstimate"),
                "surprise": r.get("surprisePercent")} for r in _records(_table(lambda: tk.earnings_history), 4, tail=True)]
    changes = [{"date": r.get("GradeDate"), "firm": r.get("Firm"), "to": r.get("ToGrade"), "from": r.get("FromGrade"),
                "action": r.get("Action"), "target": r.get("currentPriceTarget") or None,
                "was": r.get("priorPriceTarget") or None}
               for r in _records(_table(lambda: tk.upgrades_downgrades), 8)]
    return {"years": years, "results": results, "changes": changes}


def _safe(d, *keys):
    for k in keys:
        v = d.get(k)
        if v is not None:
            return v
    return None


def expectations(ticker: str):
    """Return analyst price targets, rating mix, and earnings estimates."""
    key = f"analyst_{ticker.upper()}"
    cached = cache.get(key, config.DETAIL_TTL, version=_SCHEMA)
    if cached is not None:
        return cached

    ysym = prices.to_yahoo(ticker)
    result = {"ticker": ticker, "targets": {}, "rating": {}, "recommendations": [],
              "outlook": {"years": {}, "results": [], "changes": []}, "error": None}
    try:
        tk = yf.Ticker(ysym)
        info = {}
        try:
            info = tk.info or {}
        except Exception:
            info = {}

        current = _safe(info, "currentPrice", "regularMarketPrice")
        mean_t = _safe(info, "targetMeanPrice")
        result["targets"] = {
            "current": current,
            "mean": mean_t,
            "high": _safe(info, "targetHighPrice"),
            "low": _safe(info, "targetLowPrice"),
            "median": _safe(info, "targetMedianPrice"),
            "upside_pct": ((mean_t / current - 1.0) if (mean_t and current) else None),
        }
        result["rating"] = {
            "key": _safe(info, "recommendationKey"),
            "mean": _safe(info, "recommendationMean"),
            "num_analysts": _safe(info, "numberOfAnalystOpinions"),
        }

        # Recommendation trend (strongBuy/buy/hold/sell/strongSell by period).
        try:
            recs = tk.recommendations
            if recs is not None and not recs.empty:
                result["recommendations"] = recs.head(4).to_dict("records")
        except Exception:
            pass

        result["outlook"] = _outlook(tk)

    except Exception as exc:  # noqa: BLE001 - surface any yfinance hiccup
        result["error"] = str(exc)

    # No quote at all means Yahoo didn't answer; don't remember that for a day.
    if result["error"] is None and result["targets"].get("current") is not None:
        cache.set(key, result, version=_SCHEMA)
    return result

"""Run the full S&P 500 screen and write it to data/precomputed_screen.json.

Invoked by the `precompute` GitHub Action on a schedule. The committed output is
what the serverless (Vercel) deployment serves, so cold starts are instant instead
of doing a ~25s live pull for 500 names.
"""
import datetime as dt
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import config  # noqa: E402
from signalsift import screener  # noqa: E402


MIN_NAMES = 495        # the index has ~503 lines; fewer means a broken pull
MAX_MISSING_CAPS = 5   # names without a market cap skew every index weight
MAX_AGE_DAYS = 5       # longest normal market closure, plus a day


def problems(payload, previous=None, today=None):
    """Reasons this screen must not be published (empty list = good to go)."""
    today = today or dt.date.today()
    rows = payload.get("rows") or []
    out = []
    if previous and payload.get("generated_at") == previous.get("generated_at"):
        out.append("the live pull returned nothing; this is the file already published")
    if payload.get("universe_size", 0) < MIN_NAMES:
        out.append(f"constituent list has only {payload.get('universe_size', 0)} names")
    if len(rows) < MIN_NAMES:
        out.append(f"only {len(rows)} names have prices")
    no_cap = [r["ticker"] for r in rows if not r.get("market_cap")]
    if len(no_cap) > MAX_MISSING_CAPS:
        out.append(f"{len(no_cap)} names have no market cap")
    if any(v is None for v in (payload.get("benchmark_returns") or {"": None}).values()):
        out.append("benchmark returns are incomplete")
    as_of = payload.get("as_of")
    if not as_of:
        out.append("no as_of date")
    else:
        if (today - dt.date.fromisoformat(as_of)).days > MAX_AGE_DAYS:
            out.append(f"prices are stale (as of {as_of})")
        if previous and as_of < (previous.get("as_of") or ""):
            out.append(f"prices (as of {as_of}) are older than what is published")
    return out


def main():
    previous = screener._load_precomputed()
    payload = screener.run_screen(force=True)
    hist = screener.cache.get(screener._HISTORY_KEY, config.SCREEN_TTL)
    bad = problems(payload, previous)
    if not hist or hist.get("generated_at") != payload.get("generated_at"):
        bad.append("no price history from the same pull")
    if bad:
        # A failed run leaves the last good files in place and makes GitHub notify.
        print("NOT published:\n  - " + "\n  - ".join(bad), file=sys.stderr)
        return 1

    os.makedirs(os.path.dirname(config.PRECOMPUTED_SCREEN), exist_ok=True)
    with open(config.PRECOMPUTED_SCREEN, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"))
    print(f"Wrote {config.PRECOMPUTED_SCREEN}: "
          f"{payload['evaluated']}/{payload['universe_size']} names, "
          f"as of {payload['as_of']}, generated {payload['generated_at']}")

    # The price paths from the same pull (checked above), so the two committed
    # files never disagree.
    with open(config.PRECOMPUTED_HISTORY, "w", encoding="utf-8") as fh:
        json.dump(hist, fh, separators=(",", ":"))
    print(f"Wrote {config.PRECOMPUTED_HISTORY}: {len(hist['dates'])} dates, "
          f"{len(hist['series'])} series")
    return 0


if __name__ == "__main__":
    sys.exit(main())

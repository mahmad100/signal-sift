"""Flask app: dashboard + JSON API for Signal Sift."""
import datetime as dt
import math
import os
import re

from flask import redirect
from flask import Flask, Response, abort, jsonify, render_template, request

import config
from . import analysts, cache, company, edgar, ghactions, headlines, screener

app = Flask(
    __name__,
    template_folder=os.path.join(config.BASE_DIR, "templates"),
    static_folder=os.path.join(config.BASE_DIR, "static"),
)


_DEPLOY_SHA = (os.environ.get("VERCEL_GIT_COMMIT_SHA") or "")[:8]


def _asset_version():
    """A token that changes on every deploy so browsers can't serve a stale
    app.js/styles.css. Vercel sets VERCEL_GIT_COMMIT_SHA per deploy; locally we
    use the newest mtime under static/ so a plain edit + restart busts it too."""
    if _DEPLOY_SHA:
        return _DEPLOY_SHA
    try:
        d = app.static_folder
        return str(int(max(os.path.getmtime(os.path.join(d, f))
                           for f in os.listdir(d) if f.endswith((".js", ".css")))))
    except (OSError, ValueError):
        return "dev"


@app.context_processor
def _inject_asset_helper():
    # {{ asset('app.js') }} -> /static/app.js?v=<token>
    return {"asset": lambda name: f"/static/{name}?v={_asset_version()}"}


@app.after_request
def _revalidate_html(resp):
    """HTML shells must always be revalidated so a fresh deploy's ?v= asset token
    reaches the browser on a plain reload. Without this the browser can serve a
    cached page that still points at the previous deploy's app.js/company.js — the
    versioned static files themselves stay long-cached and immutable."""
    if resp.mimetype == "text/html":
        resp.headers["Cache-Control"] = "no-cache"
    return resp


# Tickers arrive in the URL and end up in page markup and upstream requests, so
# anything that isn't shaped like one is refused. Mirrors TICKER_RE in company.js.
_TICKER_RE = re.compile(r"[A-Z0-9][A-Z0-9.\-]{0,9}")


def _clean_ticker(raw):
    t = raw.strip().upper()
    if not _TICKER_RE.fullmatch(t):
        abort(404)
    return t


@app.after_request
def _nosniff(resp):
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


@app.after_request
def _noindex(resp):
    """Keep the app out of search results. Every route on this deployment goes
    through the Flask function, so setting the header here covers pages, API
    responses and static assets alike; the meta tag in the templates is the
    belt-and-braces copy for anything that reads markup instead of headers."""
    resp.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive, nosnippet"
    return resp


# Crawling stays *allowed* on purpose. Disallowing it would stop crawlers from
# fetching the pages at all, so they would never read the noindex above -- and a
# blocked URL can still be listed from inbound links alone. Letting them fetch and
# then telling them not to index is what actually keeps the app out of results.
# Archivers are the exception: they honour a Disallow and ignore noindex, so they
# are refused by name to keep the app out of the Wayback Machine.
_ROBOTS = """User-agent: ia_archiver
Disallow: /

User-agent: archive.org_bot
Disallow: /

User-agent: Wayback
Disallow: /

User-agent: *
Disallow:
"""


@app.route("/robots.txt")
def robots():
    return Response(_ROBOTS, mimetype="text/plain")


@app.route("/manifest.webmanifest")
def manifest():
    """What a phone needs to put the site on its home screen as an app."""
    v = _asset_version()
    icon = lambda size, purpose: {"src": f"/static/icon-{size}.png?v={v}", "sizes": f"{size}x{size}", "type": "image/png", "purpose": purpose}
    resp = jsonify({
        "id": "/", "name": "Signal Sift", "short_name": "Signal Sift", "start_url": "/", "scope": "/",
        "description": "The S&P 500 as a universe you can fly through.",
        "display": "standalone", "background_color": "#0b0e14", "theme_color": "#0b0e14",
        "icons": [icon(192, "any"), icon(512, "any"), icon(512, "maskable")],
    })
    resp.mimetype = "application/manifest+json"
    return resp


@app.route("/sw.js")
def service_worker():
    """Served from the root so it may cover the whole site. Its text changes with each
    deploy, which is what makes browsers drop the previous deploy's files."""
    with open(os.path.join(app.static_folder, "sw.js"), encoding="utf-8") as fh:
        body = fh.read().replace("__VERSION__", str(_asset_version()))
    resp = Response(body, mimetype="text/javascript")
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.route("/")
def index():
    # index.html opens with the intro splash overlay (plays on every load), then
    # reveals the dashboard. See templates/index.html #ss-intro + static/styles.css.
    return render_template("index.html")


def _ceiling_arg():
    try:
        c = float(request.args.get("ceiling", ""))
    except ValueError:
        return None
    return c if math.isfinite(c) else None


def _in_screen(raw):
    """A cleaned ticker in the screen's own spelling, or a 404 the UI can show."""
    t = _clean_ticker(raw)
    known = screener.canonical(t)
    if known is None:
        resp = jsonify({"error": f"{t} isn't in the S&P 500 list this site covers."})
        resp.status_code = 404
        abort(resp)
    return known


@app.route("/api/screen")
def api_screen():
    force = request.args.get("refresh") == "1"
    payload = screener.run_screen(force=force)

    sector = request.args.get("sector") or None
    ceiling = _ceiling_arg()
    status = request.args.get("status", "all")
    over = request.args.get("over", "1Y")
    if over not in payload["windows"]:
        over = "1Y"
    sort = request.args.get("sort") or None
    direction = request.args.get("direction", "desc")

    rows = screener.filter_rows(payload, sector=sector, ceiling=ceiling,
                                status=status, over=over, sort=sort,
                                direction=direction)

    # Headline growing/stalled counts over the reference window (sector-scoped).
    ceil = payload["stall_ceiling"] if ceiling is None else ceiling
    scope = [r for r in payload["rows"] if not sector or r["sector"] == sector]
    grow = sum(1 for r in scope if r["returns"].get(over) is not None
               and r["returns"][over] > ceil)
    stall = sum(1 for r in scope if r["returns"].get(over) is not None
                and r["returns"][over] <= ceil)
    sectors = sorted({r["sector"] for r in payload["rows"] if r["sector"]})

    return jsonify({
        "generated_at": payload["generated_at"],
        "as_of": payload.get("as_of"),
        "cache_age_seconds": cache.age_seconds("screen_latest"),
        # False on serverless: this process serves the committed precompute and a
        # Refresh has to go through the Action, so the client polls instead of
        # expecting new prices in the response. See /api/refresh.
        "live_screen": config.LIVE_SCREEN,
        "can_trigger_refresh": ghactions.available(),
        "windows": payload["windows"],
        "benchmark": payload["benchmark"],
        "benchmark_returns": payload["benchmark_returns"],
        "drivers": payload.get("drivers") or [],
        "stall_ceiling": ceil,
        "over": over,
        "universe_size": payload["universe_size"],
        "evaluated": payload["evaluated"],
        "matched": len(rows),
        "growing_count": grow,
        "stalled_count": stall,
        "sectors": sectors,
        "rows": rows,
    })


@app.route("/api/history")
def api_history():
    """Price paths for the Weights charts (see screener.get_history)."""
    hist = screener.get_history()
    if not hist:
        return jsonify({"error": "No price history published yet."}), 404
    return jsonify(hist)


@app.route("/api/now")
def api_now():
    """What the news is about, by theme (see headlines.py). Shared for ten minutes."""
    rows = screener.run_screen().get("rows", [])
    out = headlines.now([(r["ticker"], r["name"]) for r in rows])
    resp = jsonify(out)
    if not out.get("error"):
        resp.headers["Cache-Control"] = "public, max-age=60, s-maxage=600, stale-while-revalidate=1800"
    return resp


@app.route("/api/sectors")
def api_sectors():
    payload = screener.run_screen(force=request.args.get("refresh") == "1")
    over = request.args.get("over", "1Y")
    stats = screener.sector_stats(payload, over=over, ceiling=_ceiling_arg())
    return jsonify(stats)


_REFRESH_MIN_AGE = 30   # minutes


def _data_age_minutes():
    """Minutes since the published screen was built (its stamp is UTC), or None."""
    try:
        built = dt.datetime.fromisoformat(screener.run_screen()["generated_at"])
    except (KeyError, TypeError, ValueError):
        return None
    age = (dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) - built).total_seconds() / 60
    return int(age) if age >= 0 else None


@app.route("/api/refresh", methods=["POST"])
def api_refresh():
    """Ask the precompute Action for an off-schedule pull (serverless Refresh).

    Locally there's nothing to queue — the Refresh button pulls live itself.
    """
    if config.LIVE_SCREEN:
        return jsonify({"queued": False, "live": True,
                        "message": "Local server pulls live directly."})
    # Anyone can call this, and every run commits and redeploys. So: nothing to do
    # if the data is already new, and a second click joins the run in progress.
    age = _data_age_minutes()
    if age is not None and age < _REFRESH_MIN_AGE:
        return jsonify({"queued": False, "live": False, "recent": True,
                        "message": f"The data was refreshed {age} minutes ago, so this is the latest."})
    if cache.get("refresh_queued", 60 * 10):
        return jsonify({"queued": True, "live": False, "message": "A pull is already running."})
    ok, message = ghactions.dispatch()
    if ok:
        cache.set("refresh_queued", True)
    return jsonify({"queued": ok, "live": False, "message": message}), (200 if ok else 503)


@app.route("/api/detail/<ticker>")
def api_detail(ticker):
    ticker = _in_screen(ticker)
    filings = edgar.recent_filings(ticker)
    expect = analysts.expectations(ticker)
    return jsonify({
        "ticker": ticker,
        "filings": filings,
        "analysts": expect,
        "why": _why_notes(expect),
    })


@app.route("/company/<ticker>")
def company_page(ticker):
    # One stock page, inside the app. This address keeps old links working.
    return redirect("/#/company/" + _clean_ticker(ticker))


@app.route("/api/company/<ticker>")
def api_company(ticker):
    return jsonify(company.profile(_in_screen(ticker)))


def _why_notes(expect):
    """Cheap heuristic bullets pointing at where to look for the 'why'."""
    notes = []
    tg = expect.get("targets", {})
    rt = expect.get("rating", {})
    up = tg.get("upside_pct")
    if up is not None:
        if up > 0.15:
            notes.append(f"Analysts see ~{up*100:.0f}% upside to mean target — "
                         "price may be lagging fundamentals.")
        elif up < 0:
            notes.append(f"Price sits above mean target ({up*100:.0f}%) — "
                         "little analyst room to run.")
    if rt.get("key"):
        notes.append(f"Consensus rating: {rt['key']} "
                     f"({rt.get('num_analysts') or '?'} analysts).")
    notes.append("Check the latest 8-K / 10-Q filings below for guidance cuts, "
                 "litigation, or slowing growth.")
    return notes


def create_app():
    return app

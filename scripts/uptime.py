"""Ask the live site for real pages and fail loudly if any of them is wrong.

Run by the `uptime` GitHub Action; a failed run is the alert. Two past outages left
the front page or the build looking healthy, so this checks what visitors use:

    python scripts/uptime.py [https://site]
"""
import datetime as dt
import json
import sys
import time
import urllib.error
import urllib.request

SITE = "https://signal-sift.vercel.app"
MAX_AGE_DAYS = 6   # of the newest prices: a long weekend plus slack


def fetch(url):
    """(status, body text). HTTP errors are answers, not exceptions."""
    req = urllib.request.Request(url, headers={"User-Agent": "uptime-check"})
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            return res.status, res.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, ""
    except (urllib.error.URLError, OSError) as e:
        return 0, str(e)


def check_home(status, body):
    return None if status == 200 and "Signal Sift" in body else f"home page answered {status}"


def check_routing(status, _):
    # POST-only, so a healthy app says 405. 404 means requests aren't reaching Flask.
    return None if status == 405 else f"GET /api/refresh answered {status}, expected 405"


def check_screen(status, body, today=None):
    if status != 200:
        return f"/api/screen answered {status}"
    d = json.loads(body)
    if len(d.get("rows") or []) < 495:
        return f"screen has only {len(d.get('rows') or [])} names"
    day = (d.get("as_of") or d.get("generated_at") or "")[:10]
    age = ((today or dt.date.today()) - dt.date.fromisoformat(day)).days
    return f"prices are {age} days old (as of {day})" if age > MAX_AGE_DAYS else None


def check_company(status, body):
    if status != 200:
        return f"/api/company/NVDA answered {status}"
    d = json.loads(body)
    if not (d.get("market") or {}).get("price"):
        return "company page has no price"
    if len((d.get("history") or {}).get("series") or []) < 100:
        return "company page has no price history"
    return None


CHECKS = [("/", check_home), ("/api/refresh", check_routing),
          ("/api/screen", check_screen), ("/api/company/NVDA", check_company)]


def run(site, tries=3, wait=20):
    """Problems that survive a few tries (a deploy or a Yahoo hiccup shouldn't page)."""
    failed = []
    for path, check in CHECKS:
        for i in range(tries):
            try:
                problem = check(*fetch(site + path))
            except (ValueError, TypeError) as e:
                problem = f"{path} sent something unreadable: {e}"
            if not problem:
                break
            if i < tries - 1:
                time.sleep(wait)
        print(f"{'FAIL' if problem else 'ok  '} {path}{': ' + problem if problem else ''}")
        if problem:
            failed.append(problem)
    return failed


if __name__ == "__main__":
    sys.exit(1 if run((sys.argv[1] if len(sys.argv) > 1 else SITE).rstrip("/")) else 0)

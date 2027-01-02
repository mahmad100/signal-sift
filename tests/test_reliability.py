"""Offline checks for caching, failure handling, the API's edges and the uptime check."""
import datetime as dt
import json
import os
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "scripts")]
os.environ.setdefault("SIGNALSIFT_DATA_DIR", tempfile.mkdtemp(prefix="ss-test-"))

import pandas as pd  # noqa: E402

import uptime  # noqa: E402
from signalsift import analysts, app as web, cache, company, edgar, fundamentals, news, screener  # noqa: E402


class FreshCache(unittest.TestCase):
    """Each test gets its own empty cache folder."""

    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.dir = d.name
        p = mock.patch.object(cache.config, "DATA_DIR", d.name)
        p.start()
        self.addCleanup(p.stop)


class CacheWrites(FreshCache):
    def test_many_writers_of_one_key(self):
        errors, gate = [], threading.Barrier(8)

        def work():
            try:
                gate.wait()
                for _ in range(40):
                    cache.set("k", {"v": list(range(500))})
            except Exception as e:  # noqa: BLE001
                errors.append(e)
        ts = [threading.Thread(target=work) for _ in range(8)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual(errors, [])
        self.assertEqual(len(cache.get("k", 60)["v"]), 500)
        self.assertEqual([f for f in os.listdir(self.dir) if f.endswith(".tmp")], [])

    def test_failed_write_is_harmless(self):
        with mock.patch.object(cache.config, "DATA_DIR", os.path.join(self.dir, "missing")):
            cache.set("k", 1)


class FailuresAreNotData(FreshCache):
    def profile(self, info, closes, fund_error=None, filings_error=None):
        ok_fund = {"error": fund_error, "years": [], "eps": [], "year_dates": []}
        with mock.patch.object(company.yf, "Ticker", return_value=mock.Mock(info=info)), \
             mock.patch.object(company, "_five_year_series", return_value=closes), \
             mock.patch.object(company.fundamentals, "get", return_value=ok_fund), \
             mock.patch.object(company.analysts, "expectations", return_value={"targets": {"upside_pct": float("nan")}}), \
             mock.patch.object(company.news, "recent", return_value={"items": []}), \
             mock.patch.object(company.edgar, "recent_filings", return_value={"filings": [], "error": filings_error}):
            return company.profile("TEST")

    CLOSES = pd.Series([10.0, 11.0, 12.0], index=pd.bdate_range(end="2026-12-31", periods=3))

    def test_good_profile_is_kept_and_clean(self):
        p = self.profile({"currentPrice": 12.0, "trailingPE": "Infinity", "beta": float("nan")}, self.CLOSES)
        self.assertFalse(p["partial"])
        json.dumps(p, allow_nan=False)   # raises on NaN/Infinity
        self.assertIsNone(p["valuation"]["trailing_pe"])
        self.assertIsNotNone(cache.get("company_TEST", 60, version=company._SCHEMA))

    def test_blank_or_broken_profile_is_only_held_briefly(self):
        for kw in ({"info": {}, "closes": pd.Series(dtype=float)},
                   {"info": {"currentPrice": 1.0}, "closes": self.CLOSES, "fund_error": "429"},
                   {"info": {"currentPrice": 1.0}, "closes": self.CLOSES, "filings_error": "403"}):
            cache.set("company_TEST_partial", None, version=-1)
            self.assertTrue(self.profile(**kw)["partial"])
            self.assertIsNone(cache.get("company_TEST", 60, version=company._SCHEMA))

    def test_sources_do_not_cache_errors(self):
        boom = mock.Mock(side_effect=RuntimeError("429"))
        with mock.patch.object(fundamentals.yf, "Ticker", boom), mock.patch("signalsift.headlines.fetch", return_value=[]), \
             mock.patch.object(analysts.yf, "Ticker", boom):
            self.assertTrue(fundamentals.get("T")["error"])
            self.assertTrue(news.recent("T")["error"])
            self.assertTrue(analysts.expectations("T")["error"])
        self.assertEqual(os.listdir(self.dir), [])


class Api(FreshCache):
    def setUp(self):
        super().setUp()
        self.c = web.app.test_client()
        self.screen = screener._load_precomputed()

    def test_unknown_ticker_is_a_clear_404_and_makes_no_calls(self):
        with mock.patch.object(web.company, "profile") as prof:
            r = self.c.get("/api/company/ZZZZ")
        self.assertEqual(r.status_code, 404)
        self.assertIn("ZZZZ", r.get_json()["error"])
        prof.assert_not_called()

    def test_dash_spelling_reaches_the_same_company(self):
        with mock.patch.object(web.company, "profile", return_value={}) as prof:
            self.assertEqual(self.c.get("/api/company/brk-b").status_code, 200)
        prof.assert_called_once_with("BRK.B")

    def test_odd_parameters_are_ignored(self):
        with mock.patch.object(screener, "run_screen", return_value=self.screen):
            base = self.c.get("/api/screen").get_json()
            for q in ("ceiling=abc", "ceiling=nan", "ceiling=inf", "over=bogus"):
                r = self.c.get("/api/screen?" + q)
                self.assertEqual(r.status_code, 200, q)
                self.assertEqual(r.get_json()["growing_count"], base["growing_count"], q)
                self.assertNotIn(b"NaN", r.data)

    def refresh(self, minutes_old):
        built = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) - dt.timedelta(minutes=minutes_old)
        with mock.patch.object(web.config, "LIVE_SCREEN", False), \
             mock.patch.object(screener, "run_screen", return_value={"generated_at": built.isoformat()}), \
             mock.patch.object(web.ghactions, "dispatch", return_value=(True, "ok")) as d:
            return self.c.post("/api/refresh").get_json(), d.call_count

    def test_refresh_is_throttled(self):
        body, calls = self.refresh(5)
        self.assertTrue(body["recent"])
        self.assertEqual(calls, 0)
        self.assertEqual(self.refresh(90)[1], 1)
        body, calls = self.refresh(90)   # second click joins the first run
        self.assertTrue(body["queued"])
        self.assertEqual(calls, 0)


class Uptime(unittest.TestCase):
    DAY = dt.date(2027, 1, 4)

    def test_checks(self):
        rows = [{}] * 503
        ok = json.dumps({"rows": rows, "as_of": "2026-12-31"})
        self.assertIsNone(uptime.check_screen(200, ok, self.DAY))
        self.assertIn("days old", uptime.check_screen(200, json.dumps({"rows": rows, "as_of": "2026-12-20"}), self.DAY))
        self.assertIn("only", uptime.check_screen(200, json.dumps({"rows": rows[:15], "as_of": "2026-12-31"}), self.DAY))
        self.assertIsNone(uptime.check_routing(405, ""))
        self.assertTrue(uptime.check_routing(404, ""))
        self.assertTrue(uptime.check_company(500, ""))
        self.assertTrue(uptime.check_company(200, json.dumps({"market": {"price": None}})))
        self.assertIsNone(uptime.check_company(200, json.dumps(
            {"market": {"price": 1}, "history": {"series": [0] * 200}})))

    def test_failure_is_reported_after_retries(self):
        with mock.patch.object(uptime, "fetch", return_value=(500, "")) as f, mock.patch("builtins.print"):
            self.assertEqual(len(uptime.run("x", tries=2, wait=0)), 4)
        self.assertEqual(f.call_count, 8)


if __name__ == "__main__":
    unittest.main()

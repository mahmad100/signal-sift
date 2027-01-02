"""Offline checks for the numbers and guards that must not regress.

    .\\.venv\\Scripts\\python.exe -m unittest discover -s tests
"""
import datetime as dt
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "scripts")]
os.environ["SIGNALSIFT_DATA_DIR"] = tempfile.mkdtemp(prefix="ss-test-")

import pandas as pd  # noqa: E402

import precompute  # noqa: E402
from signalsift import company, marketcaps, prices  # noqa: E402
from signalsift.app import app  # noqa: E402

NAN = float("nan")


def frame(rows, end="2026-12-31"):
    return pd.DataFrame(rows, index=pd.bdate_range(end=end, periods=len(next(iter(rows.values())))))


class Prices(unittest.TestCase):
    def test_trailing_return_uses_close_on_or_before_lookback(self):
        s = pd.Series([100.0, 110.0, 121.0],
                      index=pd.to_datetime(["2026-12-24", "2026-12-28", "2026-12-31"]))
        r = prices.trailing_returns(s, {"1D": 1, "1W": 7, "1Y": 365})
        self.assertAlmostEqual(r["1D"], 0.10)
        self.assertAlmostEqual(r["1W"], 0.21)
        self.assertIsNone(r["1Y"])

    def test_half_arrived_day_is_dropped(self):
        rows = {f"T{i}": [1.0, 2.0, NAN] for i in range(9)}
        rows["SPY"] = [1.0, 2.0, 3.0]
        c = prices.drop_partial_days(frame(rows), must_have="SPY")
        self.assertEqual(str(c.index[-1].date()), "2026-12-30")

    def test_complete_day_is_kept_despite_a_dead_symbol(self):
        rows = {f"T{i}": [float(i + 1)] * 12 for i in range(9)}
        rows["DEAD"] = [5.0] + [NAN] * 11
        c = prices.drop_partial_days(frame(rows))
        self.assertEqual(str(c.index[-1].date()), "2026-12-31")

    def test_day_without_the_benchmark_is_dropped(self):
        rows = {f"T{i}": [1.0, 2.0] for i in range(99)}
        rows["SPY"] = [1.0, NAN]
        self.assertEqual(len(prices.drop_partial_days(frame(rows), must_have="SPY")), 1)

    def test_gaps_are_pulled_again(self):
        have = frame({"AAA": [1.0, 2.0], "BBB": [3.0, NAN]})
        retry = frame({"BBB": [3.0, 4.0], "CCC": [5.0, 6.0]})
        with mock.patch.object(prices, "download_closes", return_value=retry) as dl:
            out = prices.fill_gaps(have, ["AAA", "BBB", "CCC"], 400)
        self.assertEqual(dl.call_args[0][0], ["BBB", "CCC"])
        self.assertEqual(out.iloc[-1].to_dict(), {"AAA": 2.0, "BBB": 4.0, "CCC": 6.0})

    def test_worse_retry_does_not_replace_good_data(self):
        have = frame({"AAA": [1.0, 2.0, NAN]})
        retry = frame({"AAA": [NAN, NAN, 9.0]})
        with mock.patch.object(prices, "download_closes", return_value=retry):
            out = prices.fill_gaps(have, ["AAA"], 400)
        self.assertEqual(out["AAA"].dropna().tolist(), [1.0, 2.0])


class Risk(unittest.TestCase):
    def test_off_high_looks_back_one_year_only(self):
        s = pd.Series([500.0, 100.0, 80.0],
                      index=pd.to_datetime(["2025-06-01", "2026-06-01", "2026-12-31"]))
        r = prices.risk(s)
        self.assertAlmostEqual(r["off_high"], -0.20)
        self.assertIsNone(r["volatility"])   # far too few days to say

    def test_volatility_is_annualised(self):
        vals = [100.0]
        for i in range(200):
            vals.append(vals[-1] * (1.01 if i % 2 else 0.99))
        r = prices.risk(frame({"A": vals})["A"])
        self.assertAlmostEqual(r["volatility"], 0.01 * 252 ** 0.5, places=3)

    def test_no_prices(self):
        self.assertEqual(prices.risk(pd.Series(dtype=float)), {"off_high": None, "volatility": None})


class PublishGuard(unittest.TestCase):
    TODAY = dt.date(2027, 1, 2)

    def payload(self, n=503, **kw):
        p = {"generated_at": "new", "as_of": "2026-12-31", "universe_size": n,
             "benchmark_returns": {"1Y": 0.1},
             "rows": [{"ticker": f"T{i}", "market_cap": 1} for i in range(n)]}
        p.update(kw)
        return p

    def bad(self, p, prev=None):
        return precompute.problems(p, prev, self.TODAY)

    def test_good_screen_passes(self):
        self.assertEqual(self.bad(self.payload(), {"generated_at": "old", "as_of": "2026-12-31"}), [])
        self.assertEqual(self.bad(self.payload(), {"generated_at": "old"}), [])  # pre-as_of file

    def test_bad_screens_are_refused(self):
        self.assertTrue(self.bad(self.payload(n=15)))
        self.assertTrue(self.bad(self.payload(as_of="2026-12-20")))
        self.assertTrue(self.bad(self.payload(as_of=None)))
        self.assertTrue(self.bad(self.payload(benchmark_returns={})) or
                        self.bad(self.payload(benchmark_returns={"1Y": None})))
        self.assertTrue(self.bad(self.payload(), {"generated_at": "new"}))
        self.assertTrue(self.bad(self.payload(), {"generated_at": "old", "as_of": "2027-01-01"}))
        no_caps = self.payload()
        for r in no_caps["rows"][:20]:
            r["market_cap"] = None
        self.assertTrue(self.bad(no_caps))

    def test_refused_run_writes_nothing_and_fails(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "screen.json")
            with mock.patch.object(precompute.config, "PRECOMPUTED_SCREEN", path), \
                 mock.patch.object(precompute.screener, "run_screen", return_value=self.payload(n=15)), \
                 mock.patch("sys.stderr"):
                self.assertEqual(precompute.main(), 1)
            self.assertFalse(os.path.exists(path))


class DualClass(unittest.TestCase):
    def test_each_class_counts_only_its_own_shares(self):
        fake = mock.Mock(info={"sharesOutstanding": 5_888},
                         fast_info={"market_cap": 1_229_400, "last_price": 100.0, "shares": 12_294})
        with mock.patch.object(marketcaps.yf, "Ticker", return_value=fake):
            self.assertEqual(marketcaps._implied_shares("GOOGL"), 5_888)
            self.assertEqual(marketcaps._implied_shares("AAPL"), 12_294)
            fake.info = {}
            self.assertEqual(marketcaps._implied_shares("GOOG"), 12_294 / 2)


class Narrative(unittest.TestCase):
    def say(self, r1, ex1, rg=None, fwd=None, trail=None, **kw):
        return " ".join(company._narrative({
            "returns": {"1Y": r1, "5Y": kw.get("r5")}, "excess": {"1Y": ex1, "5Y": kw.get("ex5")},
            "analysts": {}, "valuation": {"forward_pe": fwd, "trailing_pe": trail},
            "profitability": {"revenue_growth": rg}}))

    def test_a_huge_winner_is_not_in_line_or_flat(self):
        t = self.say(7.647, 7.575, rg=0.292)
        self.assertIn("757.5 points ahead of", t)
        self.assertNotIn("in line", t)
        self.assertNotIn("flat", t)

    def test_laggard_and_in_line(self):
        self.assertIn("34.7 points behind", self.say(-0.274, -0.347))
        self.assertIn("roughly in line", self.say(0.08, 0.01))
        self.assertIn("grew 10.0% year over year while the shares fell", self.say(-0.2, -0.3, rg=0.1))

    def test_five_year_line(self):
        self.assertIn("down 41.0% over five years, against +63.0%", self.say(0.1, 0.0, r5=-0.41, ex5=-1.04))

    def test_doubt_is_only_raised_for_very_low_multiples(self):
        self.assertIn("doubts", self.say(0.1, 0.0, fwd=8.1, trail=14.5))
        self.assertNotIn("doubts", self.say(0.1, 0.0, fwd=11.9, trail=12.8))

    def test_infinite_multiple_does_not_crash(self):
        self.assertNotIn("P/E", self.say(0.1, 0.0, fwd=10, trail="Infinity"))


class Routes(unittest.TestCase):
    def test_ticker_shaped_input_only(self):
        c = app.test_client()
        for bad in ("%3Cimg%20src=x%3E", "A" * 300, "A%22B", "..%2f"):
            for base in ("/company/", "/api/company/", "/api/detail/"):
                self.assertEqual(c.get(base + bad).status_code, 404, base + bad)
        for ok in ("NVDA", "brk.b", "BF-B"):
            r = c.get("/company/" + ok)          # the old page's address opens it in the app
            self.assertEqual((r.status_code, r.headers["Location"]), (302, "/#/company/" + ok.upper()))


class Installable(unittest.TestCase):
    def test_manifest_icons_exist(self):
        c = app.test_client()
        m = c.get("/manifest.webmanifest").get_json()
        self.assertEqual((m["display"], m["start_url"]), ("standalone", "/"))
        for icon in m["icons"]:
            with c.get(icon["src"]) as r:
                self.assertEqual((r.status_code, r.mimetype), (200, "image/png"))

    def test_service_worker_is_versioned_and_not_cached(self):
        r = app.test_client().get("/sw.js")
        self.assertEqual((r.status_code, r.mimetype, r.headers["Cache-Control"]), (200, "text/javascript", "no-cache"))
        self.assertNotIn(b"__VERSION__", r.data)


if __name__ == "__main__":
    unittest.main()

"""Offline checks for the headline rules, filing labels and index-wide fundamentals."""
import datetime as dt
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("SIGNALSIFT_DATA_DIR", tempfile.mkdtemp(prefix="ss-test-"))

from signalsift import edgar, factors, news  # noqa: E402


class Headlines(unittest.TestCase):
    def why(self, title, ticker, name):
        return news.read(title, ticker, name)["why"]

    def test_events_are_marked(self):
        for title, t, name, want in (
                ("Tesla beats quarterly delivery estimates", "TSLA", "Tesla, Inc.", "Beat estimates"),
                ("Moderna (MRNA) Upgraded to Buy: Here's Why", "MRNA", "Moderna", "Analyst upgrade"),
                ("Nike cuts full-year guidance", "NKE", "Nike, Inc.", "Cut its outlook"),
                ("Boeing (BA) Declines More Than Market", "BA", "Boeing", "Shares fell")):
            self.assertEqual(self.why(title, t, name), want, title)

    def test_no_mark_without_an_event_about_this_company(self):
        for title, t, name in (
                ("Is Nvidia Stock a Buy Now?", "NVDA", "Nvidia"),
                ("3 Stocks to Buy Before They Soar", "NVDA", "Nvidia"),
                ("AMD beats earnings estimates", "NVDA", "Nvidia"),
                ("Could Tesla miss estimates?", "TSLA", "Tesla, Inc."),
                ("HOOD headed for a decline: Goldman Sachs Cuts Q4 Forecast", "GS", "Goldman Sachs")):
            self.assertIsNone(self.why(title, t, name), title)

    def test_company_names_that_are_words(self):
        self.assertFalse(news.read("Analyst lifts price target on Nvidia", "TGT", "Target Corporation")["about"])
        self.assertTrue(news.read("Target names new CEO", "TGT", "Target Corporation")["about"])


class Filings(unittest.TestCase):
    def test_plain_words(self):
        self.assertEqual(edgar._meaning("8-K", "5.02,9.01"), "Executive or board change")
        self.assertEqual(edgar._meaning("8-K", "8.01,4.02"), "Past financials can no longer be relied on")
        self.assertEqual(edgar._meaning("10-K/A", ""), "Annual report (amended)")
        self.assertEqual(edgar._meaning("4", ""), "Insider bought or sold shares")


class Factors(unittest.TestCase):
    NOW = dt.datetime(2027, 1, 2, tzinfo=dt.timezone.utc)

    def test_units_and_bad_values(self):
        f = factors.from_info({"debtToEquity": 73.5, "dividendYield": 0.74, "forwardPE": "Infinity", "trailingPE": -5,
                               "epsCurrentYear": 2.0, "epsForward": 2.5, "marketCap": 100, "freeCashflow": 5,
                               "earningsTimestampStart": 1000}, self.NOW)
        self.assertEqual((f["debt_equity"], f["div_yield"], f["eps_growth"], f["fcf_yield"]), (0.735, 0.0074, 0.25, 0.05))
        self.assertIsNone(f["fpe"]); self.assertIsNone(f["tpe"])
        self.assertIsNone(f["next_report"])        # that date has passed

    def test_growth_from_a_loss_is_not_a_number(self):
        self.assertIsNone(factors.from_info({"epsCurrentYear": -1, "epsForward": 2}, self.NOW)["eps_growth"])

    def test_a_name_that_fails_keeps_its_old_values(self):
        def one(t):
            if t == "BAD":
                raise RuntimeError("429")
            return {"fpe": 10}
        with mock.patch.object(factors, "_one", one):
            self.assertEqual(factors.get_all(["OK", "BAD", "NEW"], {"BAD": {"fpe": 7}}), {"OK": {"fpe": 10}, "BAD": {"fpe": 7}, "NEW": {"fpe": 10}})


if __name__ == "__main__":
    unittest.main()

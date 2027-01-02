"""Offline checks for the headline themes, company matching, drivers and filed EPS."""
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from signalsift import drivers, edgar, fundamentals, headlines, news  # noqa: E402


def story(title, outlet="Reuters"):
    return {"title": title, "publisher": outlet, "url": "https://example.com/a", "published": "2027-01-02T10:00+00:00"}


class Headlines(unittest.TestCase):
    def test_themes_are_ranked_by_outlets(self):
        themes, _ = headlines.read([story("Oil jumps as Iran threatens Gulf", "A"), story("OPEC meets", "B"),
                                    story("Fed minutes point to hikes", "A"), story("Inflation cools", "A")], [])
        self.assertEqual([(t["id"], t["outlets"]) for t in themes], [("oil", 2), ("rates", 1)])

    def test_index_names_are_not_companies(self):
        names = [("SPGI", "S&P Global"), ("DOW", "Dow Inc."), ("NDAQ", "Nasdaq, Inc."), ("TGT", "Target Corporation"),
                 ("ON", "ON Semiconductor"), ("AOS", "A. O. Smith"), ("NVDA", "Nvidia")]
        for t in ("Dow, S&P 500 and Nasdaq tumble", "Occidental is an acquisition target", "AI layoffs rise on weak demand"):
            self.assertEqual(headlines.read([story(t)], names)[1], [], t)
        self.assertEqual([n["ticker"] for n in headlines.read([story("Nvidia falls after S&P Global cuts outlook")], names)[1]], ["SPGI", "NVDA"])

    def test_bad_feeds_give_nothing(self):
        for body in (b"<html>down</html><", b'<!DOCTYPE x [<!ENTITY a "b">]><rss/>'):
            with mock.patch.object(headlines.requests, "get", return_value=mock.Mock(content=body)):
                self.assertEqual(headlines.fetch("https://x"), [])

    def test_only_web_links_are_kept(self):
        body = b"<rss><channel><item><title>A</title><link>javascript:alert(1)</link></item><item><title>B - CNBC</title><link>https://x/y</link><source>CNBC</source></item></channel></rss>"
        with mock.patch.object(headlines.requests, "get", return_value=mock.Mock(content=body)):
            self.assertEqual([(s["title"], s["publisher"]) for s in headlines.fetch("https://x")], [("B", "CNBC")])


class Drivers(unittest.TestCase):
    def test_recovers_a_planted_link_and_ignores_noise(self):
        rng = np.random.default_rng(1)
        n, days = 520, pd.bdate_range("2024-12-02", periods=520)
        m, oil = rng.normal(0, .01, n), rng.normal(0, .02, n)
        linked = 1.2 * m + 0.5 * oil + rng.normal(0, .005, n)
        plain = 0.8 * m + rng.normal(0, .01, n)
        px = lambda r: 100 * np.cumprod(1 + r)
        closes = pd.DataFrame({"SPY": px(m), "AAA": px(linked), "BBB": px(plain)}, index=days)
        meta, got = drivers.measure(closes, pd.DataFrame({"CL=F": px(oil)}, index=days), ["AAA", "BBB"], "SPY")
        self.assertAlmostEqual(got["AAA"]["oil"], 0.5, delta=0.05)
        self.assertNotIn("oil", got["BBB"])
        self.assertAlmostEqual(got["BBB"]["market"], 0.8, delta=0.15)
        self.assertEqual([d["id"] for d in meta], ["oil"])
        self.assertGreater(meta[0]["track"]["right"], 0.95)


class WhoItHappenedTo(unittest.TestCase):
    """Headlines that hold two statements, or sound like news and aren't."""
    def test_only_the_part_naming_the_company_counts(self):
        for title, t, name, want in (
            ("Salesforce (CRM) Shares Slid Even Though Sales Rose", "CRM", "Salesforce", "bad"),
            ("Salesforce is down 21% in December while IBM rises", "CRM", "Salesforce", "bad"),
            ("Salesforce is down 21% in December while IBM rises", "IBM", "IBM", "good"),
            ("NetApp Stock Falls 1.80% as Raised FY2027 Guidance Meets Margin Risks", "NTAP", "NetApp", "bad"),
            ("Disney and Lionsgate Gain as Netflix and Skydance Lose Ground in 2026", "SKYD", "Skydance", "bad"),
            ("Kimberly-Clark stock: Connecticut PFAS class action dismissed", "KMB", "Kimberly-Clark", "good"),
            ("CJ Opens A Store, Tapestry Stock Gains, TUK Visits Fall 9.4% and Loro Piana Renovates", "TPR", "Tapestry", "good"),
            ("Kraft Heinz (KHC) Dropped, So What Is Behind The Fresh Attention?", "KHC", "Kraft Heinz", "bad"),
            ("H&R Block Inc. stock underperforms Wednesday when compared to competitors", "XYZ", "Block, Inc.", None),
            ("CRH stock gains new board director on January 1", "CRH", "CRH plc", None),
            ("Blackstone Mortgage Trust (BXMT) Stock Down 4.4% Today", "BX", "Blackstone Inc.", None),
            ("Lennar (LEN) Looks 49% Undervalued", "LEN", "Lennar", None),
            ("Is Ciena Stock Outperforming the Dow?", "CIEN", "Ciena", None),
        ):
            self.assertEqual(news.read(title, t, name)["signal"], want, title)


class Lenders(unittest.TestCase):
    def test_a_bank_is_still_a_bank_when_its_industry_is_missing(self):
        self.assertTrue(fundamentals.is_lender(None, {"net_interest_income": [95], "revenue": [182]}))
        self.assertFalse(fundamentals.is_lender(None, {"net_interest_income": [1], "revenue": [100]}))
        self.assertFalse(fundamentals.is_lender("Insurance", {"net_interest_income": [95], "revenue": [182]}))


class FiledEps(unittest.TestCase):
    def test_latest_filing_wins_and_quarters_are_ignored(self):
        facts = [{"start": "2024-01-29", "end": "2025-01-26", "val": 29.4, "form": "10-K", "filed": "2025-02-26"},
                 {"start": "2024-01-29", "end": "2025-01-26", "val": 2.94, "form": "10-K", "filed": "2026-02-26"},
                 {"start": "2024-10-28", "end": "2025-01-26", "val": 0.89, "form": "10-K", "filed": "2026-02-26"}]
        resp = mock.Mock(json=lambda: {"units": {"USD/shares": facts}})
        with mock.patch.object(edgar, "cik_for", return_value={"cik": 1}), mock.patch.object(edgar.requests, "get", return_value=resp):
            self.assertEqual(edgar.annual_eps("X", ["2024-01-31", "2025-01-31"]), [None, 2.94])

    def test_years_before_a_split_are_blanked(self):
        self.assertEqual(fundamentals._same_shares([10.0, 1.1, 1.2], [100, 110, 120]), [None, 1.1, 1.2])


if __name__ == "__main__":
    unittest.main()

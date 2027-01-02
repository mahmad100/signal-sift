"""Offline checks for which companies get bank measures, and how those are computed."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from signalsift import company, fundamentals  # noqa: E402


class Lenders(unittest.TestCase):
    def test_who_counts(self):
        f = lambda nii, rev: {"net_interest_income": [nii], "revenue": [rev]}
        self.assertTrue(fundamentals.is_lender("Banks - Regional", {}))
        self.assertTrue(fundamentals.is_lender("Credit Services", f(43, 53)))     # card lender
        self.assertFalse(fundamentals.is_lender("Credit Services", f(None, 36)))  # card network
        self.assertFalse(fundamentals.is_lender("Credit Services", f(17, 70)))
        self.assertFalse(fundamentals.is_lender("Capital Markets", f(13, 20)))
        self.assertFalse(fundamentals.is_lender(None, {}))

    def test_returns_use_average_balances(self):
        self.assertEqual(fundamentals._over_average([5, 10], [90, 110]), [None, 0.1])
        self.assertEqual(fundamentals._over_average([5, 10, 10], [None, 110, 90]), [None, None, 0.1])
        self.assertEqual(fundamentals._over_average([], []), [])

    def test_price_to_tangible(self):
        self.assertAlmostEqual(company._price_to_tangible(300, {"tangible_book": [90, 100, None]}), 3.0)
        for cap, fund in ((None, {"tangible_book": [1]}), (300, {}), (300, {"tangible_book": [-5]})):
            self.assertIsNone(company._price_to_tangible(cap, fund))


if __name__ == "__main__":
    unittest.main()

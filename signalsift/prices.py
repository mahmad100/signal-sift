"""Price history + trailing-return math via yfinance."""
from datetime import timedelta

import pandas as pd
import yfinance as yf

import config


def to_yahoo(ticker: str) -> str:
    """Yahoo uses dashes where S&P lists use dots (BRK.B -> BRK-B)."""
    return ticker.replace(".", "-").strip().upper()


def download_closes(tickers, lookback_days: int = 400) -> pd.DataFrame:
    """Return a DataFrame of daily closes: index=date, columns=yahoo tickers.

    Downloads in chunks to stay friendly to Yahoo's endpoints.
    """
    ymap = {to_yahoo(t): t for t in tickers}
    symbols = list(ymap.keys())
    period = f"{max(lookback_days + 40, 400)}d"

    frames = []
    for i in range(0, len(symbols), 100):
        chunk = symbols[i:i + 100]
        data = yf.download(
            chunk,
            period=period,
            interval="1d",
            auto_adjust=True,
            progress=False,
            threads=True,
            group_by="column",
        )
        if data is None or data.empty:
            continue
        # Single ticker -> flat columns; multi -> MultiIndex with 'Close'.
        if isinstance(data.columns, pd.MultiIndex):
            close = data["Close"] if "Close" in data.columns.levels[0] else data
        else:
            close = data[["Close"]].rename(columns={"Close": chunk[0]})
        frames.append(close)

    if not frames:
        return pd.DataFrame()
    out = pd.concat(frames, axis=1)
    out = out.loc[:, ~out.columns.duplicated()]
    return out


def drop_partial_days(closes: pd.DataFrame, min_coverage: float = 0.98, must_have=None):
    """Trim trailing rows that only some names have a close for.

    Shortly after midnight UTC Yahoo can hand back a new session for a handful of
    names and blanks for the rest. Kept, that row makes every other name quietly
    fall back to its previous close under a fresh timestamp. Coverage is judged
    against names that traded in the last two weeks, so a dead symbol can't veto
    a good day. `must_have` (the benchmark) has to be present too.
    """
    c = closes.sort_index().dropna(how="all")
    while len(c) > 1:
        active = c.columns[c.iloc[-10:].notna().any()]
        last = c.iloc[-1]
        bench_ok = must_have not in c.columns or pd.notna(last[must_have])
        if bench_ok and last[active].notna().mean() >= min_coverage:
            break
        c = c.iloc[:-1]
    return c


def fill_gaps(closes: pd.DataFrame, tickers, lookback_days: int) -> pd.DataFrame:
    """Re-pull, once, any name that is absent or has no close on the newest day."""
    symbols = [to_yahoo(t) for t in tickers]
    if closes.empty:
        return closes
    last = closes.sort_index().iloc[-1]
    gaps = [s for s in symbols if s not in closes.columns or pd.isna(last[s])]
    if not gaps:
        return closes
    again = download_closes(gaps, lookback_days=lookback_days)
    if again.empty:
        return closes
    out = closes.reindex(closes.index.union(again.index))
    for s in again.columns:
        new = again[s].dropna()
        old = out[s].dropna() if s in out.columns else new.iloc[:0]
        # Only take the retry when it is at least as complete as what we had.
        if not new.empty and len(new) >= len(old):
            out[s] = again[s].reindex(out.index)
    return out


def _asof_price(series: pd.Series, target_date) -> float:
    """Most recent close on or before target_date, or None."""
    s = series.dropna()
    s = s[s.index <= target_date]
    if s.empty:
        return None
    return float(s.iloc[-1])


def trailing_returns(series: pd.Series, windows=None) -> dict:
    """For one ticker's close series, return {window_label: pct_return or None}."""
    windows = windows or config.WINDOWS
    s = series.dropna()
    if s.empty:
        return {k: None for k in windows}
    latest_date = s.index[-1]
    latest = float(s.iloc[-1])
    out = {}
    for label, days in windows.items():
        base = _asof_price(s, latest_date - timedelta(days=days))
        out[label] = (latest / base - 1.0) if base else None
    return out


def risk(series: pd.Series) -> dict:
    """How far below its 1-year high a name closed, and how much it swings.

    off_high   : latest close / highest close of the past year - 1 (0 = at the high)
    volatility : standard deviation of daily returns over that year, annualised
    Both use the same dividend-adjusted closes as the returns.
    """
    s = series.dropna()
    if s.empty:
        return {"off_high": None, "volatility": None}
    year = s[s.index >= s.index[-1] - timedelta(days=365)]
    daily = year.pct_change().dropna()
    return {
        "off_high": float(year.iloc[-1] / year.max() - 1.0),
        # Under ~3 months of trading says little about a year.
        "volatility": float(daily.std() * 252 ** 0.5) if len(daily) >= 60 else None,
    }


def latest_price(series: pd.Series):
    s = series.dropna()
    return float(s.iloc[-1]) if not s.empty else None

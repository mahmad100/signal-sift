# ◑ Signal Sift

A trend radar for the **S&P 500**: it screens every name across 11 trailing windows
(1D / 1W / 1M / 3M / 6M / 9M / 1Y / 2Y / 3Y / 4Y / 5Y), lets you slice the whole universe
like a spreadsheet (sort and filter any column), and hands you the threads to pull on *why*
— fundamentals, news, analyst targets, and direct links to **SEC filings**.

The thesis: a large-cap that goes sideways while the index runs is a *signal*.
Sometimes it's a value trap; sometimes it's a coiled spring the market hasn't
re-rated yet. Signal Sift finds them and points you at the primary sources.

## Why this exists

Signal Sift is the tooling side of Ahmadi Research, my personal research project. The written
work there — decks on private credit, sovereign risk, the AI trade — kept needing the same
thing before it could start: trailing returns for a few hundred names, lined up against the
index, with the ones whose price and story had drifted apart pulled out. This is that chore
turned into an app.

It's a **learning project** and it stays one. Nothing is gated, nothing is for sale, there
are no accounts. The repo is public so the method is inspectable — the same reason the
spreadsheets behind the papers are. Building it end to end was the point: a real data
pipeline, a cache that behaves like a small database, a serverless deploy that can't afford
a 25-second cold start, a scheduled job that keeps the data fresh, and every chart drawn by
hand in SVG so I had to decide what a chart should actually say.

### It's vibe coded

This app was **vibe coded** — built conversationally with an AI coding agent rather than
typed line by line. The product decisions, the design calls, and the "that chart is
misleading, redo it" are mine, and I ran and read what came back. But I'm not going to claim
authorship of every function in here, and the code shouldn't be read as a portfolio piece of
hand-written craft.

That's the same split I use across my research: AI
drafts, I underwrite. The honest difference is one of scope. In a paper, every number is
traced to a primary source before it ships. Here the claim is narrower — **I verified the
app's behaviour, not every line of its source.** Which is exactly why the caveats at the
bottom matter, and why this is a tool for finding the question, not the answer.

## What it does

- **Screens the whole S&P 500** for trailing returns across eleven windows:
  **1D, 1W, 1M, 3M, 6M, 9M, 1Y, 2Y, 3Y, 4Y, 5Y** — short windows catch recent
  moves, the multi-year windows reveal the long-term trend. Every name, growers
  *and* laggards.
- **Slice it like a spreadsheet**: click any column header for a popover that
  **sorts** (ascending / descending) and **filters** that column — "contains" for
  ticker and company, a sector checklist, and min/max for price and every return
  window (e.g. "1Y above +30%", "5Y below −20%"). Active filters are marked; the
  whole set persists across refreshes and is the basis for saved screens.
- **The Universe**: the front page. Every company is a point on a glass globe you can turn, zoom
  and fly into, cut into one pane per sector and tinted by that sector's typical
  move. It is arranged to answer four questions, each ending in a short list with reasons:
  - *Today*: what moved unusually *for that stock*, and what the news is about, counted by how
    many outlets are on each theme.
  - *What if*: move oil, interest rates, chip stocks or the whole market and see who has tended
    to gain and lose. Links come from a year of daily prices with the market's own move removed.
    Each is checked on a year it wasn't measured on, and that score is shown next to the answer.
  - *Value* and *Risk*: four named corners (such as "Cheap and growing" or "Calm winners"), each
    with the question to ask next.

  Plain WebGL2, no libraries; without it, every number is still on the other tabs.
- **Today's read**: the market in one line, four vital signs (how many stocks
  are in an uptrend, what the index costs per dollar of profit, how much rides on ten stocks,
  how the typical stock is doing), a **map of all 503 stocks** sized by value and coloured by
  return, the biggest moves with context, and the company results due in the next three weeks.
  Every sentence comes from the numbers by fixed rules.
- **Since your last visit**: how your watchlist moved and which stocks entered or left each
  screen since the last prices you saw. Remembered in your browser only; no account.
- **Ready-made screens**: one click for "Big and going nowhere", "Dead money", "Stalled
  winners", "Momentum leaders", "Far below their high", "Steady climbers", "Cheap for their growth", "Quality on sale" or "Cash generators". Each is a set
  of ordinary column filters, so you can click one and then adjust it; click it again to
  get your own filters back.
- **Size & risk columns**: company size, 1-year return against SPY, distance from the
  1-year high and yearly volatility ("Swings"). Switch between these, valuation
  measures and the full set of return windows above the table.
- **Sector overview**: median return per GICS sector with a diverging bar chart
  and an up/down count per sector. Click a sector to filter the table to it.
- **Index-weight visualizer** (Weights tab): each stock's and sector's
  approximate share of the S&P 500 **and how it has shifted** over the chosen
  time frame — bars (now vs. then, with the change in points) or a line chart of
  sector weights across every lookback. Then **build a basket** in one click — a
  ready-made one (Top 10/25/50/100, Magnificent 7, Chipmakers, Big banks,
  Equal-weight S&P 500, …), whole sectors, names found by search, or **+ Add to
  basket** from any stock's detail page — and **compare it graphically**: $100 in
  your basket against up to three ready-made baskets and SPY on one chart, with
  each basket's share of the index and its return vs SPY, cap- or equal-weighted.
  **How would SPY do?** starts from the whole index and lets you take out a theme
  (an "AI trade" list, the Magnificent 7, chipmakers…), a sector or single names,
  over any date range in the last five years — then shows how the index would have
  done without them, how much of its gain they supplied, and which names drove it.
  Charts are drawn from real price history (weekly over 5 years, daily for the
  last ~3 months); hover any date to read every line at once.
  Answers "how few names replicate the S&P 500's return?" Weights are a full-market-cap approximation (not float-adjusted), and
  past weights hold today's share counts and constituents fixed.
- **Jump anywhere**: Ctrl-K / `/` command palette to any ticker, keyboard row
  navigation, and deep links (`#/company/NVDA`, `#/weights`) that survive refresh.
- **Animated intro** on a first visit, while the data loads (it leaves the moment the page
  is ready, and is skipped when the browser already has data): a short full-screen splash — the ◑ mark spins
  in and fills to half like a loader, then "Signal Sift" types out — which clears
  itself and reveals the dashboard. No button to press. It greets a *fresh arrival*
  in a tab (a link, a search result, a new tab) and stays out of the way after that:
  no replay on refresh, or when you come back to the main page from a company page.
  Themed to your palette. (It's an overlay in `index.html`, not a separate page.)
- **Finds dead money**: filter, say, `1Y` below `+5%` while `5Y` is above `+80%`
  — a large-cap that went sideways while the index (and its own history) ran.
- **A decision page for every stock** (click any name):
  - **Where it stands**: value, growth, profitability, momentum, steadiness and debt, each
    ranked against the whole index with the sector's typical company marked.
  - **Evidence for, evidence against, before you decide**: fixed checks on estimates, results
    against estimates, price, cash flow, margins, debt, trend and short interest. Each one
    shows its number. It never says buy or sell.
  - **What the price needs**: choose the return you'd want and see how fast earnings would
    have to grow to get it, next to the company's own record and what analysts expect.
  - **How expectations are moving**: estimates now against 30 and 90 days ago, the last four
    reports against estimates, rating changes and price targets.
  - **Your notes**: why you'd own it and what would prove you wrong, with the price on the day
    you wrote it and how the stock and SPY have done since. Kept in your browser only.
- **News that says when it isn't news**: headlines are split into those about the company and
  those that only mention it, with the sources listed. Good or bad is only marked when a
  headline reports an event ("beat estimates", "analyst downgrade"). Headlines often hold
  two statements ("Shares slid even though sales rose"), so only the part naming the company is
  read. Checked by hand on 170 headlines the rules had never seen: right 86% of the time, and 69%
  of real events found. (The first version, which counted words, was right 31% of the time.)
  SEC filings are listed beside it in plain words ("Executive or board change").
- **Sound and motion**: soft notes as you move around, made in the browser, with a mute button
  at the top. Animations switch off if your system asks for reduced motion.
- **Bank measures for banks** — net interest income, loans, returns on assets and tangible
  equity, and price to tangible book replace gross margin, EBITDA and free cash flow.
- **Charts you can read any way** — hover, tap or use the arrow keys for values; every chart
  describes itself to a screen reader.
- **The numbers underneath**:
  - Price against SPY over 1 month to 5 years, and trailing returns across all eleven windows.
  - **Fundamentals, charted**: revenue with **year-over-year growth marked on
    each bar**, margins (gross/operating/net lines), net income, free cash flow,
    diluted EPS, a **year-end P/E valuation-history** line, quarterly revenue &
    income, and a full statement-detail table.
  - **Peer comparison** — this stock's 1M/3M/6M/1Y returns vs. its **sector
    median** and SPY, plus its rank within the sector (e.g. "#4 of 74").
  - Valuation & profitability metrics, an analyst price-target gauge +
    **number of analysts following**, and a buy → sell rating distribution.
  - Business description and a few auto-written sentences on what the numbers say.
  - All charts are inline SVG (no libraries). Chrome (axes, gridlines, labels)
    follows the theme; data series use one fixed, colourblind-checked palette so
    a chart reads the same on every theme. Hover any bar or point for its value.

## Feels like an app

- **Install it** — "Add to home screen" in the settings panel puts it on a phone or desktop as an
  app. It opens without a connection, showing the last prices it saw.
- **Glass you can adjust** — one slider takes every panel from clear to frosted, in all five
  themes. Soft sounds and motion throughout; mute is one click, and your system's reduced-motion
  setting is respected.
- **Tabs** — *Universe*, *Today*, *Stocks*, *Watchlist*, *Sectors*, *Weights*, and a *detail*
  tab that opens when you click a name. Clicking a stock never loses your place or filters.
- **Watchlist** — ★ any stock (from the list or its detail page) to track it in
  its own tab, in the same sort/filter-any-column table. The count shows in the
  tab, and it persists across refreshes.
- **Instant filtering** — the full universe is fetched **once**; all sorting,
  filtering, and sector math happen in the browser, so nothing re-pulls when you
  change a column filter.
- **Local caching** — the screen and each company profile are cached in
  `localStorage`; reopening the app or a stock is instant. Once the cached screen
  is over an hour old the app re-checks in the background on load and adopts any
  newer data, so scheduled refreshes reach you without a click. **The refresh button**
  forces the issue and clears the caches.
- **Database-style server caches** — each data type is stored on disk with its
  own lifetime, so fast-moving data expires quickly while slow-moving data
  persists and is never needlessly re-pulled:

  | Layer | Refreshes every |
  |-------|-----------------|
  | Prices / screen, company pages, 5-year history | 6 hours |
  | News, analysts, filings | 24 hours |
  | **Financial statements** | **30 days** |
  | Implied shares (index weights) | 30 days |

  A price refresh reuses financial statements straight from disk — pulling
  income/cash-flow/balance-sheet data (which only changes quarterly) is avoided.
- **Self-invalidating caches** — each versioned payload carries a `_schema`
  stamp. Bump the `_SCHEMA` constant in a module (`company.py`, `fundamentals.py`,
  `news.py`) and its old caches are ignored and re-pulled automatically — no
  manual cache-clearing. The browser mirrors this with `APP_SCHEMA` in `app.js`,
  which purges stale `localStorage` data (keeping your column filters and theme).
- **Deploy-versioned assets** — the page loads `app.js` / `styles.css` with a
  `?v=<deploy>` token, so a new deploy is never masked by a stale browser cache.
- **Themes** — Midnight, Carbon, Daylight, Amber terminal, and Ocean. Charts
  recolor to match. Your choice is remembered.
- **Sector heatmap** — sectors × windows, color-graded by median return.

## Data sources (both free, no paid keys)

| Need                | Source                                   |
|---------------------|------------------------------------------|
| Prices / history    | Yahoo Finance via `yfinance`             |
| Market caps / weights | Yahoo Finance via `yfinance` (approx.) |
| Analyst estimates, index-wide fundamentals | Yahoo Finance via `yfinance`             |
| Filings             | SEC EDGAR (`data.sec.gov`, public JSON)  |
| S&P 500 membership  | `datasets/s-and-p-500-companies` (GitHub)|

## Setup

```powershell
cd "Signal Sift"
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python run.py
```

Then open **http://127.0.0.1:5000**.

> **SEC identifies API users by User-Agent, and enforces it:** an agent without a
> real contact email is refused with a 403 on *every* request. The committed default
> uses a role address on this project's own domain, so filings work out of the box —
> a personal address belongs neither in a public repo nor in an outbound header.
> Override it with `SIGNALSIFT_SEC_UA` where you want a more specific contact:
> `setx SIGNALSIFT_SEC_UA "Your Name your@email.com"` locally, or `vercel env add`
> plus a redeploy on Vercel, since env vars only take effect on a new deployment.
> If SEC refuses anyway, filings degrade to an explanatory note and the rest of the
> page renders normally.

## Deploy (Vercel)

The repo ships Vercel config: `api/index.py` exposes the Flask app as a Python
serverless function, `vercel.json` routes all traffic to it, and the on-disk
cache automatically moves to `/tmp` on serverless (see `config.py`). Import the
repo in Vercel and it builds from `requirements.txt` — no extra setup.

**Precomputed screen (no cold-start timeout).** Building the screen means pulling
~5 years of prices for all 500 names (~25s) — too slow for a serverless cold
start. So the slow work runs in CI instead: the **`Precompute screen` GitHub
Action** (`.github/workflows/precompute.yml`) runs the screen on a schedule and
commits `data/precomputed_screen.json`. On serverless (`config.LIVE_SCREEN` is
False) the app **serves that committed file**, so `/api/screen` returns in well
under a second and never runs the live pull. Each Action commit redeploys Vercel
with fresh data. Per-stock detail pages stay on-demand (a single ticker is fast).
Locally, `LIVE_SCREEN` is True so the screener pulls live as usual.

**Refresh: automatic twice a day, plus on demand.** The Action runs on a schedule
(12:00 and 22:00 UTC on weekdays — pre-open and after the US close), and the app
picks up each new publish on its own: a browser whose cached screen has aged past
an hour quietly re-checks on load and adopts anything newer.

**The refresh button** works on top of that. Locally it just pulls live. On Vercel it
can't (that's the 25s pull the precompute exists to avoid), so it does two things:
serves the newest published screen immediately, then asks the same Action for an
off-schedule pull and polls until that commit redeploys — a few minutes, with the
current data on screen the whole time (measured end-to-end: **4m46s** from click to
fresh data). Triggering the Action needs a GitHub token — already configured on the
live deployment; for a new one:

```powershell
# Fine-grained PAT: repo access = signal-sift, Repository permissions -> Actions: read & write
vercel env add SIGNALSIFT_GH_TOKEN     # or add it in the Vercel dashboard, then redeploy
```

Two things that will bite: the token must be scoped to **the repo itself** (a
"Public repositories" token can't see a private repo — the API 404s), and it needs
an explicit **Actions: read & write** permission (a token with no permissions also
404s). `GET /api/screen` reports `can_trigger_refresh` so you can check from outside
whether the server actually has a working token. Env vars only take effect on a new
deployment.

Without the token nothing breaks — Refresh still serves the latest published
screen and says so; it just can't pull off-schedule. You can always run one by
hand: **Actions tab → Precompute screen → Run workflow**.

## Search visibility

The app is deliberately kept out of search results: an `X-Robots-Tag: noindex,
nofollow, noarchive, nosnippet` header on **every** response (set in one
`after_request`, so it covers pages, the JSON API and static assets alike), plus a
matching `noindex` meta tag in the page for anything that reads markup instead
of headers.

`robots.txt` **allows** general crawling on purpose. Disallowing it would stop
crawlers fetching the pages at all, so they would never read the `noindex` — and a
blocked URL can still be listed from inbound links alone. Letting them fetch and then
telling them not to index is what actually keeps it out. Archivers are the one
exception and are refused by name, since they honour `Disallow` and ignore `noindex`.

## Using the dashboard

Every column of the *Stocks* and *Watchlist* tables is a button. Click a
header for a popover that lets you:

- **Sort** — ascending or descending on that column (A→Z for text, low→high for numbers).
- **Filter** —
  - *Ticker / Company* → "contains" text
  - *Sector* → a checklist (pick one or several; all-checked or none = no filter)
  - *Price* → min / max in dollars
  - *1D … 5Y* → min / max as a **percentage** (`10` means +10%; negatives filter losers)

Filtered columns are highlighted; the sorted column shows ▲ / ▼. A **Clear all filters**
link appears in the status line, and each popover has its own **Clear**. Your sort and
filters are saved and restored on the next visit.

Other bits:

- Click a **sector** in the Sectors tab → opens *Individual stocks* filtered to it.
- **The refresh button** — newest prices. Locally a live Yahoo pull; on the deployed app it
  loads the latest published screen instantly, then runs an off-schedule precompute in the
  background (a few minutes).
- Click a **row** → the full pitchbook (fundamentals, analyst targets, news, filings, and a
  "what the numbers say" summary).

## How the returns are measured

For each window of *D* calendar days, the trailing return is
`close_today / close_asof(today − D) − 1`, using the last close on or before the
lookback date — so `1Y` means "bought a year ago, held to now". A dash (—) means there's
no price history that far back (a recent listing). Sector medians aggregate these returns
across each GICS sector's constituents; the Sectors tab's up/down split counts names above
vs. at-or-below a fixed +5% line over the chosen window.

## Layout

```
Signal Sift/
├── run.py                  # start the server
├── config.py               # windows, thresholds, SEC user-agent
├── signalsift/
│   ├── universe.py         # S&P 500 constituents (+ offline fallback)
│   ├── prices.py           # yfinance download + trailing-return math
│   ├── screener.py         # compute & filter the screen
│   ├── edgar.py            # ticker→CIK, recent filings + links
│   ├── analysts.py         # price targets, ratings, estimates
│   ├── marketcaps.py       # implied share counts → index weights (30-day cache)
│   ├── news.py             # headlines: about this company? did something happen?
│   ├── headlines.py        # live feeds: what the news is about, by theme
│   ├── drivers.py          # how each stock has moved with oil, rates and chips
│   ├── factors.py          # index-wide valuation, growth, debt, next results
│   ├── fundamentals.py     # income / cash-flow / balance-sheet (30-day cache)
│   ├── company.py          # full pitchbook profile (fundamentals + history + news)
│   ├── cache.py            # TTL JSON cache under data/
│   └── app.py              # Flask routes + API
├── templates/index.html    # opens with the intro splash overlay
└── static/                 # styles.css, app.js (the app), today.js (front page + map), company.js (stock page
                            # + charts), brief.js (rankings, evidence, notes), fx.js (sound + motion),
                            # universe.js (the 3D view), sw.js (offline support)
```

## Uptime check

The `Uptime check` Action loads the live site every four hours: the home page, routing, the
screen (size and price date) and a real company page. A failed run is the alert. Run it by
hand with `python scripts/uptime.py [url]`.

## Tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests   # returns, data guards, routes
node --test tests/*.test.js     # profile rendering + escaping, Today's read, the Universe's layout
```

The `Tests` Action runs both on every push and pull request.

## Caveats

- **yfinance scrapes Yahoo.** Occasional gaps and rate-limits are normal — hit Refresh. It's
  fine for a personal research tool; it would not hold up under anything with real users
  depending on it. That would need licensed market data.
- **Index weights are approximate** — full market cap, not float-adjusted. (Alphabet, Fox
  and News Corp count each share class once.) Good enough to reason with, not good
  enough to quote.
- **Ready-made baskets are picked with hindsight.** They hold today's names all the way
  back, which flatters their past returns.
- **Vibe coded** — see [above](#its-vibe-coded). I verified the app's behaviour, not every
  line of its source.
- **Nothing here is investment advice.** It's a research-idea generator, not a signal to
  trade — a way to find the question, not the answer.

## Licence

The code is under the [MIT licence](LICENSE). That covers the code only: prices, estimates,
headlines and filings belong to their sources (Yahoo Finance, the publishers, the SEC) and
come with their own terms. See [SECURITY.md](SECURITY.md) for privacy and reporting.

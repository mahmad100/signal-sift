// "Today's read": the front page. Every sentence is built from the screen's own
// numbers by the fixed rules below. Loads before app.js and shares its global
// scope, so names here start with `td`; app.js's helpers are only used when called.

const TD_SEEN = "ss-seen";          // what this browser last saw (never sent anywhere)
const TD_WINDOWS = { "1D": { days: 1, per: 252, title: "Last day", usual: "day" },
                     "1W": { days: 7, per: 52, title: "Past week", usual: "week" } };

const tdSigned = (v, d = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)}%`;
const tdSize = (v, d = 1) => `${Math.abs(v * 100).toFixed(d)}%`;
const tdDay = (iso, weekday) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US",
  { month: "short", day: "numeric", timeZone: "UTC", ...(weekday ? { weekday: "long" } : {}) });
const tdAsOf = () => State.base.meta.as_of || (State.base.meta.generated_at || "").slice(0, 10);
const tdLink = (t) => `<a class="tk" href="#/company/${encodeURIComponent(t)}">${esc(t)}</a>`;

// ---------------- The market in a line ----------------
function tdBreadth(w) {
  const v = State.base.rows.map((r) => r.returns[w]).filter((x) => x != null);
  return { up: v.filter((x) => x > 0).length, down: v.filter((x) => x < 0).length, n: v.length, mid: median(v) };
}
function tdHeadline(spy, b) {
  const share = b.n ? b.up / b.n : 0.5;
  const crowd = share >= 0.6 ? 1 : share <= 0.4 ? -1 : 0;
  const stocks = crowd > 0 ? "most stocks rose" : crowd < 0 ? "most stocks fell" : "stocks were split";
  if (spy == null) return stocks[0].toUpperCase() + stocks.slice(1) + ".";
  const flat = Math.abs(spy) < 0.0025, dir = flat ? 0 : Math.sign(spy);
  const lead = flat ? `SPY barely moved (${tdSigned(spy)})` : `SPY ${spy > 0 ? "rose" : "fell"} ${tdSize(spy)}`;
  return `${lead}${crowd === dir ? " and" : ", but"} ${stocks}.`;
}

// ---------------- What stands out ----------------
// One listing per company, so Alphabet's two lines don't take two places.
function tdUnique(rows, n) {
  const seen = new Set(), out = [];
  for (const r of rows) {
    const k = companyName(r);
    if (seen.has(k)) continue;
    seen.add(k); out.push(r);
    if (out.length === n) break;
  }
  return out;
}
function tdMovers(w, n = 4) {
  const rows = State.base.rows.filter((r) => r.returns[w] != null).sort((a, b) => b.returns[w] - a.returns[w]);
  return { up: tdUnique(rows.filter((r) => r.returns[w] > 0), n),
           down: tdUnique(rows.filter((r) => r.returns[w] < 0).reverse(), n) };
}
// Context for a move: is it unusual for this stock, and where does it leave the price?
function tdWhy(r, w) {
  const out = [], t = TD_WINDOWS[w];
  if (r.volatility) {
    const times = Math.abs(r.returns[w]) / (r.volatility / Math.sqrt(t.per));
    if (times >= 2) out.push(`about ${Math.round(times)} times its usual ${t.usual}`);
  }
  if (r.off_high != null) {
    out.push(r.off_high >= -0.0005 ? "at its highest close in a year" : `${tdSize(r.off_high, r.off_high > -0.1 ? 1 : 0)} below its 1-year high`);
  }
  if (!out.length && r.returns["1Y"] != null) out.push(`${tdSigned(r.returns["1Y"])} over the past year`);
  return out.join(", ");
}

// ---------------- Names from the ready-made screens ----------------
const tdScreens = () => SCREENS.filter((s) => hasField(s.needs));
function tdMembers(s) {
  const cols = tableCols();
  return sortRows(State.base.rows.filter((r) => rowPasses(r, s.filters, cols)), s.sort, cols);
}
const TD_PICK = {
  bigflat: (r) => `${sizeText(companySize(r))} company, ${tdSigned(r.returns["1Y"])} in a year`,
  dead: (r) => `${tdSigned(r.returns["5Y"])} over five years`,
  stalled: (r) => `${tdSigned(r.returns["5Y"], 0)} in five years, ${tdSigned(r.returns["1Y"])} in the last one`,
  momentum: (r) => `${tdSigned(r.returns["6M"], 0)} in six months`,
  beaten: (r) => `${tdSize(r.off_high, 0)} below its 1-year high`,
  steady: (r) => `${tdSigned(r.returns["5Y"], 0)} in five years, swings of ${tdSize(r.volatility, 0)} a year`,
};

// ---------------- Since your last visit ----------------
// A snapshot is one trading day's prices and screen members. We keep the newest day
// this browser has seen (`cur`) and the one before it (`prev`), so reloading, or
// coming back before new prices exist, never wipes out the comparison.
const tdRule = (s) => JSON.stringify(s.filters);
function tdSnapshot() {
  const prices = {}, screens = {};
  State.base.rows.forEach((r) => { if (r.price != null) prices[r.ticker] = r.price; });
  tdScreens().forEach((s) => (screens[s.id] = { rule: tdRule(s), list: tdMembers(s).map((r) => r.ticker) }));
  return { as_of: tdAsOf(), prices, screens };
}
function tdLoadSeen() {
  const ok = (s) => s && /^\d{4}-\d\d-\d\d$/.test(s.as_of || "") && s.prices && s.screens;
  try {
    const s = JSON.parse(localStorage.getItem(TD_SEEN)) || {};
    return { prev: ok(s.prev) ? s.prev : null, cur: ok(s.cur) ? s.cur : null };
  } catch (e) { return { prev: null, cur: null }; }
}
// Call whenever a screen is loaded, whichever tab is showing.
function tdNoteVisit() {
  if (!State.base || !tdAsOf()) return;
  const seen = tdLoadSeen(), day = tdAsOf();
  if (seen.cur && day < seen.cur.as_of) return;          // an older copy; keep what we know
  if (seen.cur && day > seen.cur.as_of) seen.prev = seen.cur;
  seen.cur = tdSnapshot();
  safeSave(TD_SEEN, JSON.stringify(seen));
}
// Snapshots hold actual closes, so a stock split would read as a crash. Check any
// huge move against the stock's own split-adjusted return and drop it if they clash.
function tdMoveSince(r, prev) {
  const was = prev.prices[r.ticker];
  if (!was || r.price == null) return null;
  const move = r.price / was - 1;
  if (Math.abs(move) < 0.3) return move;
  const gap = (Date.parse(tdAsOf()) - Date.parse(prev.as_of)) / 864e5;
  const w = [["1D", 1], ["1W", 7], ["1M", 31], ["3M", 92], ["6M", 183], ["1Y", 366], ["5Y", 1e9]].find(([, d]) => gap <= d)[0];
  const adj = r.returns[w];
  return adj != null && Math.abs(move - adj) <= 0.3 ? move : null;
}
function tdScreenChanges(prev) {
  return tdScreens().map((s) => {
    const was = prev.screens[s.id];
    if (!was || was.rule !== tdRule(s)) return null;      // new screen, or its rule changed
    const now = tdMembers(s).map((r) => r.ticker), had = new Set(was.list), has = new Set(now);
    const inIndex = new Set(State.base.rows.map((r) => r.ticker));
    return { s, added: now.filter((t) => !had.has(t) && prev.prices[t]), left: was.list.filter((t) => !has.has(t) && inIndex.has(t)) };
  }).filter((c) => c && (c.added.length || c.left.length));
}

// ---------------- Rendering ----------------
const tdRow = (r, val, why) => `<li><div class="td-name">${tdLink(r.ticker)} <span>${esc(companyName(r))}</span></div>` +
  `<div class="td-val">${val == null ? pct(null) : pct(val)}</div>${why ? `<div class="td-why">${why}</div>` : ""}</li>`;
const tdNames = (list, n = 6) => list.slice(0, n).map(tdLink).join(", ") + (list.length > n ? ` and ${list.length - n} more` : "");

function tdSinceHTML() {
  // `prev` can be as new as an older cached copy we're showing; then there's nothing to compare.
  let { prev } = tdLoadSeen();
  if (prev && prev.as_of >= tdAsOf()) prev = null;
  const mine = State.base.rows.filter((r) => State.watchlist.has(r.ticker));
  const val = (r) => (prev ? tdMoveSince(r, prev) : r.returns["1D"]);
  const rows = mine.map((r) => [r, val(r)]).sort((a, b) => Math.abs(b[1] ?? -1) - Math.abs(a[1] ?? -1));
  const list = !mine.length
    ? `<p class="na">Nothing on your watchlist yet. Star ☆ any stock and its moves will show here.</p>`
    : `<ul class="td-list">${rows.slice(0, 6).map(([r, v]) => tdRow(r, v)).join("")}</ul>` +
      (rows.length > 6 ? `<button class="linkbtn" data-td-tab="watchlist">See all ${rows.length}</button>` : "");
  let changes;
  if (!prev) {
    changes = `<p class="na">Come back after the next trading day to see which stocks entered or left each screen. ` +
      `This is remembered in this browser only.</p>`;
  } else {
    const c = tdScreenChanges(prev);
    changes = c.length ? `<ul class="td-changes">${c.map(({ s, added, left }) =>
      `<li><button class="linkbtn" data-td-screen="${s.id}">${esc(s.label)}</button>` +
      (added.length ? `<div><span class="na">In:</span> ${tdNames(added)}</div>` : "") +
      (left.length ? `<div><span class="na">Out:</span> ${tdNames(left)}</div>` : "") + `</li>`).join("")}</ul>`
      : `<p class="na">No stock entered or left a ready-made screen.</p>`;
  }
  const mid = prev && median(State.base.rows.map((r) => tdMoveSince(r, prev)).filter((v) => v != null));
  return `<h2>Since your last visit</h2><p class="td-sub">${prev
    ? `You last saw prices from ${tdDay(prev.as_of)}.${mid != null ? ` The typical stock has moved ${tdSigned(mid)} since then.` : ""}`
    : "No newer prices to compare with yet."}</p>
    <div class="td-grid">
      <div class="card"><h3>Your watchlist · ${prev ? `since ${tdDay(prev.as_of)}` : "last day"}</h3>${list}</div>
      <div class="card"><h3>Changes in the screens</h3>${changes}</div>
    </div>`;
}

function renderToday() {
  if (!State.base) return;
  const w = TD_WINDOWS[State.todayOver] ? State.todayOver : "1D", t = TD_WINDOWS[w];
  const br = State.base.meta.benchmark_returns || {}, day = tdBreadth("1D");
  const share = (n) => (day.n ? (n / day.n) * 100 : 0);
  const m = tdMovers(w), secs = computeSectors(w).sectors.filter((s) => s.medByWin[w] != null);
  const sec = (s) => s && `<li><div class="td-name"><button class="linkbtn" data-td-sector="${esc(s.sector)}">${esc(s.sector)}</button></div>` +
    `<div class="td-val">${pct(s.medByWin[w])}</div></li>`;
  const top = secs.slice(0, 3), bottom = secs.slice(3).slice(-3).reverse();
  const asOf = tdAsOf();

  $("todayBody").innerHTML = `
    <div class="td-hero">
      <p class="td-date">${asOf ? `At the close on ${tdDay(asOf, true)}` : "Latest close"}</p>
      <h2 class="td-headline">${tdHeadline(br["1D"], day)}</h2>
      <div class="td-breadth" aria-hidden="true"><span class="up" style="width:${share(day.up)}%"></span><span class="down" style="width:${share(day.down)}%"></span></div>
      <p class="td-sub">${day.up} rose, ${day.down} fell. The typical stock moved ${day.mid == null ? "—" : tdSigned(day.mid)}.
        ${br["1W"] != null && br["1Y"] != null ? `SPY is ${tdSigned(br["1W"])} over the past week and ${tdSigned(br["1Y"])} over the past year.` : ""}</p>
    </div>
    <section>${tdSinceHTML()}</section>
    <section>
      <div class="td-head"><h2>What stands out</h2><div id="tdOver" class="seg" role="group" aria-label="Time frame"></div></div>
      <div class="td-grid three">
        <div class="card"><h3>Biggest rises</h3><ul class="td-list">${m.up.map((r) => tdRow(r, r.returns[w], tdWhy(r, w))).join("") || '<li class="na">None</li>'}</ul></div>
        <div class="card"><h3>Biggest falls</h3><ul class="td-list">${m.down.map((r) => tdRow(r, r.returns[w], tdWhy(r, w))).join("") || '<li class="na">None</li>'}</ul></div>
        <div class="card"><h3>Sectors · median stock</h3>
          <p class="td-k">Strongest</p><ul class="td-list">${top.map(sec).join("")}</ul>
          <p class="td-k">Weakest</p><ul class="td-list">${bottom.map(sec).join("")}</ul></div>
      </div>
    </section>
    <section>
      <h2>Worth a closer look</h2><p class="td-sub">The first few names in each ready-made screen. Starting points for research, not recommendations.</p>
      <div class="td-grid three">${tdScreens().map((s) => {
        const all = tdMembers(s);
        return `<div class="card"><h3>${esc(s.label)}</h3><p class="td-note">${esc(s.note)}</p>
          <ul class="td-list">${tdUnique(all, 3).map((r) => `<li><div class="td-name">${tdLink(r.ticker)} <span>${esc(companyName(r))}</span></div><div class="td-why">${TD_PICK[s.id] ? TD_PICK[s.id](r) : ""}</div></li>`).join("")
            || '<li class="na">No stock fits right now.</li>'}</ul>
          ${all.length ? `<button class="linkbtn" data-td-screen="${s.id}">See all ${all.length}</button>` : ""}</div>`;
      }).join("")}</div>
    </section>
    <p class="td-more"><button class="ghost" data-td-tab="stocks">Browse all ${State.base.rows.length} stocks</button></p>`;

  const body = $("todayBody");
  wtSegs("tdOver", w, Object.entries(TD_WINDOWS).map(([k, x]) => [k, x.title]));
  $("tdOver").querySelectorAll("button").forEach((b) => {
    b.setAttribute("aria-pressed", b.dataset.v === w);
    b.onclick = () => {
      State.todayOver = b.dataset.v; renderToday();
      $("tdOver").querySelector(`[data-v="${State.todayOver}"]`).focus();   // the redraw replaced it
    };
  });
  const go = (sel, fn) => body.querySelectorAll(`[${sel}]`).forEach((b) => (b.onclick = () => { fn(b.getAttribute(sel)); window.scrollTo(0, 0); }));
  go("data-td-tab", switchTab);
  go("data-td-sector", openSector);
  go("data-td-screen", (id) => {
    const cur = currentScreen();
    if (!cur || cur.id !== id) applyScreen(id);           // applying it twice would switch it off
    switchTab("stocks");
  });
}

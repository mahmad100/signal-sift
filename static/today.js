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
  garp: (r) => `${r.f.fpe.toFixed(1)}x earnings, expected to grow ${tdSize(r.f.eps_growth, 0)}`,
  quality: (r) => `${tdSize(r.f.roe, 0)} return on equity, ${tdSize(r.off_high, 0)} below its high`,
  cash: (r) => `cash flow worth ${tdSize(r.f.fcf_yield)} of its price a year`,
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

// ---------------- Vital signs ----------------
// Four readings on the whole market, each with what it means in plain words.
function tdVitals() {
  const rows = State.base.rows, f = (k) => rows.map((r) => (r.f ? r.f[k] : null)), out = [];
  const trend = f("vs_200d").filter((v) => v != null), spy = (State.base.meta.benchmark_returns || {})["1Y"];
  if (trend.length > 100) {
    const s = trend.filter((v) => v > 0).length / trend.length;
    out.push(["In an uptrend", `${Math.round(s * 100)}%`, "of stocks are above their 200-day average. " +
      (s >= 0.65 ? "That's a broad, healthy market." : s >= 0.45 ? "That's a mixed market." : "Most of the market is sliding."), s]);
  }
  const pe = median(f("fpe").filter((v) => v != null)), val = rows.filter((r) => r.market_cap && r.f && r.f.fpe > 0);
  if (val.length > 100) {
    const whole = val.reduce((a, r) => a + r.market_cap, 0) / val.reduce((a, r) => a + r.market_cap / r.f.fpe, 0);
    out.push(["Price of a dollar of profit", `$${whole.toFixed(2)}`, `for the index, on next year's earnings. The typical stock costs $${pe.toFixed(2)}, so the giants are ${whole > pe * 1.1 ? "what make it look expensive" : whole < pe * 0.9 ? "the cheaper part" : "priced like the rest"}.`]);
  }
  const top = wtIndexAt("now").top(10);
  if (top) out.push(["Riding on ten stocks", `${Math.round(top * 100)}%`, `of an S&P 500 fund is in its ten largest holdings. The other ${rows.length - 10} share the rest.`, top]);
  const mid = median(rows.map((r) => r.returns["1Y"]).filter((v) => v != null));
  if (mid != null && spy != null) out.push(["Typical stock, 1 year", tdSigned(mid), `against ${tdSigned(spy)} for SPY. ` +
    (spy - mid > 0.03 ? "A few big winners are carrying the index." : mid - spy > 0.03 ? "The average company is beating the giants." : "Gains are spread fairly evenly.")]);
  return out;
}
const tdVitalsHTML = () => `<div class="vitals">${tdVitals().map(([k, v, say, share]) => `<div class="vital"><p class="tk-k">${k}</p><p class="vital-v">${v}</p>
  ${share == null ? "" : `<div class="vital-b" aria-hidden="true"><i style="width:${(share * 100).toFixed(1)}%"></i></div>`}<p>${say.replace(/&/g, "&amp;")}</p></div>`).join("")}</div>`;

// ---------------- The map ----------------
// Every stock as a tile: area = market value, colour = return. Sectors are laid out
// first, then the stocks inside each (squarified treemap, Bruls et al. 2000).
function tdSquarify(items, x, y, w, h) {
  const out = [], total = items.reduce((a, i) => a + i.v, 0);
  if (!(total > 0) || w <= 0 || h <= 0) return out;
  const k = (w * h) / total;
  let rest = items.map((i) => ({ ...i, a: i.v * k }));
  const worst = (r, side) => { const s = r.reduce((a, i) => a + i.a, 0); return Math.max(...r.map((i) => Math.max((side * side * i.a) / (s * s), (s * s) / (side * side * i.a)))); };
  while (rest.length) {
    const side = Math.min(w, h), line = [rest[0]];
    let n = 1;
    while (n < rest.length && worst([...line, rest[n]], side) <= worst(line, side)) line.push(rest[n++]);
    const thick = line.reduce((a, i) => a + i.a, 0) / side;
    let at = 0;
    line.forEach((i) => {
      const len = i.a / thick;
      out.push(w >= h ? { ...i, x, y: y + at, w: thick, h: len } : { ...i, x: x + at, y, w: len, h: thick });
      at += len;
    });
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    rest = rest.slice(n);
  }
  return out;
}
const TD_MAP = { "1D": ["Day", 0.03], "1W": ["Week", 0.06], "1M": ["Month", 0.12], "6M": ["6 months", 0.3], "1Y": ["Year", 0.5] };   // return at full colour
// Pure black or white: on mid-tone tiles anything softer drops under 4.5:1.
const tdMapInk = (bg) => (inkOn(bg) === "#ffffff" ? "#ffffff" : "#000000");
function tdMapColor(v, full) {
  if (v == null) return C.line;
  return mix(mix(C.panel, C.muted, 0.28), v >= 0 ? C.up : C.down, Math.min(1, Math.abs(v) / full) * 0.9);
}
const tdPx = (n) => n.toFixed(1);
function tdLayMap(el, secs, W, H, w, full) {
  const HEAD = 20;
  el.innerHTML = tdSquarify(secs, 0, 0, W, H).map((s) => {
    const head = s.h > 60 && s.w > 50 ? HEAD : 0;
    return (head ? `<button class="map-s" data-td-sector="${esc(s.name)}" style="left:${tdPx(s.x + 1)}px;top:${tdPx(s.y)}px;width:${tdPx(s.w - 4)}px">${esc(s.name)}</button>` : "") +
      tdSquarify(s.l, s.x + 1, s.y + head, s.w - 3, s.h - head - 3).map(({ r, x, y, w: tw, h: th }) => {
        const v = r.returns[w], bg = tdMapColor(v, full), size = Math.min(tw / (r.ticker.length * 0.72 + 0.6), th / 2.1, 30);
        return `<a tabindex="-1" href="#/company/${encodeURIComponent(r.ticker)}" data-t="${esc(r.ticker)}" style="left:${tdPx(x)}px;top:${tdPx(y)}px;width:${tdPx(Math.max(1, tw - 1))}px;height:${tdPx(Math.max(1, th - 1))}px;background:${bg};color:${tdMapInk(bg)}">` +
          (size >= 8.5 ? `<b style="font-size:${tdPx(size)}px">${esc(r.ticker)}</b>${size >= 12 && th > size * 2.4 ? `<span style="font-size:${tdPx(Math.max(9.5, size * 0.55))}px">${v == null ? "—" : tdSigned(v)}</span>` : ""}` : "") + `</a>`;
      }).join("");
  }).join("");
}
function tdDrawMap() {
  const el = document.getElementById("tdMap");
  if (!el || !State.base) return;
  palette();
  const w = TD_MAP[State.mapOver] ? State.mapOver : "1D", full = TD_MAP[w][1];
  const W = el.clientWidth, H = W < 600 ? 620 : Math.round(Math.min(600, W * 0.5));
  const groups = {};
  State.base.rows.forEach((r) => { if (r.market_cap > 0) (groups[r.sector] ||= []).push({ r, v: r.market_cap }); });
  const secs = Object.entries(groups).map(([name, l]) => ({ name, l: l.sort((a, b) => b.v - a.v), v: l.reduce((a, i) => a + i.v, 0) })).sort((a, b) => b.v - a.v);
  // Same layout, new time frame: recolour the tiles in place so they fade across.
  const same = `${W} ${State.base.meta.generated_at} ${document.documentElement.dataset.theme}`;
  if (el.dataset.key === same) {
    el.querySelectorAll("a[data-t]").forEach((a) => {
      const v = brRow(a.dataset.t).returns[w], bg = tdMapColor(v, full), s = a.querySelector("span");
      a.style.background = bg; a.style.color = tdMapInk(bg);
      if (s) s.textContent = v == null ? "—" : tdSigned(v);
    });
  } else { el.dataset.key = same; el.style.height = H + "px"; tdLayMap(el, secs, W, H, w, full); }
  el.setAttribute("aria-label", `Map of the S&P 500 by size. ${computeSectors(w).sectors.map((s) => `${s.sector} ${tdSigned(s.medByWin[w] ?? 0)}`).join(", ")}. Every stock is also listed on the Stocks tab.`);
  el.querySelectorAll("[data-td-sector]").forEach((b) => (b.onclick = () => openSector(b.dataset.tdSector)));
  const total = secs.reduce((a, s) => a + s.v, 0), tip = document.getElementById("tdMapTip");
  const show = (e) => {
    const a = e.target.closest("a[data-t]"), r = a && brRow(a.dataset.t);
    if (!r || e.pointerType === "touch") { tip.classList.add("hidden"); return; }
    tip.innerHTML = `<b>${esc(companyName(r))}</b><span>${esc(r.sector)}</span><p>${pct(r.returns[w])} ${w === "1D" ? "on the day" : `over ${TD_MAP[w][0].toLowerCase().replace(/^(w|m|y)/, "a $1")}`} · ${((r.market_cap / total) * 100).toFixed(2)}% of the index</p>`;
    tip.classList.remove("hidden");
    const b = el.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, x + 16)) + "px";
    tip.style.top = (y + 20 + tip.offsetHeight > H ? y - tip.offsetHeight - 12 : y + 20) + "px";
  };
  el.onpointermove = show; el.onpointerleave = () => tip.classList.add("hidden");
  const key = document.getElementById("tdMapKey");
  key.innerHTML = `<span>−${Math.round(full * 100)}%</span>${[-1, -0.6, -0.25, 0, 0.25, 0.6, 1].map((t) => `<i style="background:${tdMapColor(t * full, full)}"></i>`).join("")}<span>+${Math.round(full * 100)}%</span>`;
}

// ---------------- Results coming up ----------------
// The next three weeks' reports: your own stocks first, then the largest companies.
function tdUpcoming(today, n = 8) {
  const end = new Date(Date.parse(today) + 21 * 864e5).toISOString().slice(0, 10);
  const due = State.base.rows.filter((r) => r.f && r.f.next_report && r.f.next_report >= today && r.f.next_report <= end);
  const noted = brLoadNotes(), mine = (r) => State.watchlist.has(r.ticker) || !!noted[r.ticker];
  const pick = tdUnique(due.sort((a, b) => mine(b) - mine(a) || (b.market_cap || 0) - (a.market_cap || 0)), n);
  return { total: due.length, list: pick.sort((a, b) => a.f.next_report.localeCompare(b.f.next_report)).map((r) => ({ r, mine: mine(r) })) };
}
function tdUpcomingHTML() {
  const { total, list } = tdUpcoming(new Date().toISOString().slice(0, 10));
  return `<div class="card"><h3>Results coming up</h3>${list.length ? `<p class="cardnote">${total} companies report in the next three weeks. Your stocks first, then the largest. ~ means the date isn't confirmed.</p>
    <ul class="events cal">${list.map(({ r, mine }) => `<li${mine ? ' class="mine"' : ""}><span class="when">${r.f.report_estimated ? "~" : ""}${tdDay(r.f.next_report)}</span><span>${tdLink(r.ticker)} ${esc(companyName(r))}</span></li>`).join("")}</ul>`
    : `<p class="na">No dates in the next three weeks.</p>`}</div>`;
}
// Your written reasons, with what the stock has done since you wrote them.
function tdNotesHTML() {
  const notes = Object.entries(brLoadNotes()).map(([t, n]) => ({ n, r: brRow(t) })).filter((x) => x.r).sort((a, b) => b.n.at.localeCompare(a.n.at));
  if (!notes.length) return "";
  return `<div class="card"><h3>Your notes</h3><ul class="td-list">${notes.slice(0, 5).map(({ n, r }) => tdRow(r, n.price && r.price ? r.price / n.price - 1 : null,
    `since ${tdDay(n.at)}. ${n.wrong ? `Wrong if: ${esc(n.wrong.slice(0, 110))}` : esc(n.why.slice(0, 110))}`)).join("")}</ul></div>`;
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
  const notes = tdNotesHTML();
  return `<h2>Since your last visit</h2><p class="td-sub">${prev
    ? `You last saw prices from ${tdDay(prev.as_of)}.${mid != null ? ` The typical stock has moved ${tdSigned(mid)} since then.` : ""}`
    : "No newer prices to compare with yet."}</p>
    <div class="td-grid${notes ? " three" : ""}">
      <div class="card"><h3>Your watchlist · ${prev ? `since ${tdDay(prev.as_of)}` : "last day"}</h3>${list}</div>
      <div class="card"><h3>Changes in the screens</h3>${changes}</div>${notes}
    </div>`;
}

function renderToday() {
  if (!State.base) return;
  const w = TD_WINDOWS[State.todayOver] ? State.todayOver : "1D", t = TD_WINDOWS[w];
  const br = State.base.meta.benchmark_returns || {}, day = tdBreadth("1D");
  const share = (n) => (day.n ? (n / day.n) * 100 : 0);
  const m = tdMovers(w, 6), secs = computeSectors(w).sectors.filter((s) => s.medByWin[w] != null);
  const sec = (s) => s && `<li><div class="td-name"><button class="linkbtn" data-td-sector="${esc(s.sector)}">${esc(s.sector)}</button></div>` +
    `<div class="td-val">${pct(s.medByWin[w])}</div></li>`;
  const top = secs.slice(0, 3), bottom = secs.slice(3).slice(-3).reverse();
  const asOf = tdAsOf(), dates = hasField("f");

  $("todayBody").innerHTML = `
    <div class="td-hero">
      <p class="td-date">${asOf ? `At the close on ${tdDay(asOf, true)}` : "Latest close"}</p>
      <h2 class="td-headline">${tdHeadline(br["1D"], day)}</h2>
      <div class="td-breadth" aria-hidden="true"><span class="up" style="width:${share(day.up)}%"></span><span class="down" style="width:${share(day.down)}%"></span></div>
      <p class="td-sub">${day.up} rose, ${day.down} fell. The typical stock moved ${day.mid == null ? "—" : tdSigned(day.mid)}.
        ${br["1W"] != null && br["1Y"] != null ? `SPY is ${tdSigned(br["1W"])} over the past week and ${tdSigned(br["1Y"])} over the past year.` : ""}</p>
    </div>
    <section class="td-vitals">${tdVitalsHTML()}</section>
    <section>
      <div class="td-head"><h2>The whole index at a glance</h2><div id="tdMapOver" class="seg" role="group" aria-label="Map time frame"></div></div>
      <div class="mapwrap"><div id="tdMap" class="map" role="group"></div><div id="tdMapTip" class="maptip hidden" aria-hidden="true"></div></div>
      <div class="mapfoot"><span>Bigger tile, bigger company. Click one to open it, or a sector name to list it.</span><div id="tdMapKey" class="mapkey" aria-hidden="true"></div></div>
    </section>
    <section>${tdSinceHTML()}</section>
    <section>
      <div class="td-head"><h2>What stands out</h2><div id="tdOver" class="seg" role="group" aria-label="Time frame"></div></div>
      <div class="td-grid ${dates ? "four" : "three"}">
        <div class="card"><h3>Biggest rises</h3><ul class="td-list">${m.up.map((r) => tdRow(r, r.returns[w], tdWhy(r, w))).join("") || '<li class="na">None</li>'}</ul></div>
        <div class="card"><h3>Biggest falls</h3><ul class="td-list">${m.down.map((r) => tdRow(r, r.returns[w], tdWhy(r, w))).join("") || '<li class="na">None</li>'}</ul></div>
        <div class="card"><h3>Sectors · median stock</h3>
          <p class="td-k">Strongest</p><ul class="td-list">${top.map(sec).join("")}</ul>
          <p class="td-k">Weakest</p><ul class="td-list">${bottom.map(sec).join("")}</ul></div>
        ${dates ? tdUpcomingHTML() : ""}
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
  const mapOver = TD_MAP[State.mapOver] ? State.mapOver : "1D";
  wtSegs("tdMapOver", mapOver, Object.entries(TD_MAP).map(([k, x]) => [k, x[0]]));
  $("tdMapOver").querySelectorAll("button").forEach((b) => {
    b.setAttribute("aria-pressed", b.dataset.v === mapOver);
    b.onclick = () => {
      State.mapOver = b.dataset.v; tdDrawMap();
      $("tdMapOver").querySelectorAll("button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
      fxThumb($("tdMapOver"));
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
  tdDrawMap();
}

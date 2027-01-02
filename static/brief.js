// The decision side of a company page: where it ranks in the index, the evidence each
// way, what the price needs, how expectations are moving, its news, and your own notes.
// Everything is fixed arithmetic on the numbers shown; nothing here is a forecast.
// Names start with `br`/`BR_`: the scripts share one global scope.

const brRows = () => (typeof State !== "undefined" && State.base ? State.base.rows : []);
const brRow = (t) => brRows().find((r) => r.ticker === t) || null;
const brMid = (list) => { const v = list.filter((x) => x != null).sort((a, b) => a - b), m = v.length >> 1;
  return !v.length ? null : v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const brPct = (v, d = 0) => (v == null ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(d)}%`);
const brX = (v) => (v == null ? "—" : `${v.toFixed(1)}x`);
const brDate = (iso, year) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US",
  { month: "short", day: "numeric", timeZone: "UTC", ...(year ? { year: "numeric" } : {}) });
const brF = (k) => (r) => (r.f ? r.f[k] : null);

// ---------------- Where it stands ----------------
// Each lens averages the company's rank on a few measures. `low` = lower ranks better.
// `bank: 0` leaves out measures that don't describe a lender.
const BR_LENSES = [
  { id: "value", name: "Value", say: (n) => `cheaper than ${n}% of the index`, m: [
    ["Price / next year's earnings", brF("fpe"), brX, { low: 1 }],
    ["Price / book", brF("pb"), brX, { low: 1, only: "bank" }],
    ["EV / EBITDA", brF("ev_ebitda"), brX, { low: 1, bank: 0 }],
    ["Free cash flow yield", brF("fcf_yield"), (v) => brPct(v, 1), { bank: 0 }]] },
  { id: "growth", name: "Growth", say: (n) => `growing faster than ${n}%`, m: [
    ["Sales growth, latest quarter", brF("rev_growth"), (v) => brPct(v, 1), {}],
    ["Expected earnings growth, next year", brF("eps_growth"), (v) => brPct(v, 1), {}]] },
  { id: "quality", name: "Profitability", say: (n) => `more profitable than ${n}%`, m: [
    ["Return on equity", brF("roe"), (v) => brPct(v, 1), {}],
    ["Operating margin", brF("op_margin"), (v) => brPct(v, 1), { bank: 0 }]] },
  { id: "momentum", name: "Momentum", say: (n) => `stronger trend than ${n}%`, m: [
    ["6-month return", (r) => r.returns["6M"], (v) => brPct(v, 1), {}],
    ["1-year return", (r) => r.returns["1Y"], (v) => brPct(v, 1), {}],
    ["Against its 200-day average", brF("vs_200d"), (v) => brPct(v, 1), {}]] },
  { id: "calm", name: "Steadiness", say: (n) => `calmer than ${n}%`, m: [
    ["Yearly swings", (r) => r.volatility, (v) => brPct(v), { low: 1 }],
    ["Beta", brF("beta"), (v) => v.toFixed(2), { low: 1 }]] },
  { id: "debt", name: "Low debt", say: (n) => `less debt than ${n}%`, m: [
    ["Debt / equity", brF("debt_equity"), (v) => `${v.toFixed(2)}x`, { low: 1, bank: 0 }]] },
];
// Share of the others this value beats, 0-100. Ties count half.
function brRank(v, all, low) {
  const o = all.filter((x) => x != null);
  if (v == null || o.length < 20) return null;
  const below = o.filter((x) => x < v).length, same = o.filter((x) => x === v).length;
  const p = ((below + (same - 1) / 2) / Math.max(1, o.length - 1)) * 100;
  return Math.max(0, Math.min(100, low ? 100 - p : p));
}
const brAvg = (l) => { const v = l.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
let brFor = null, brCols = null;
function brColumn(get, key) {                 // one sorted-out column per measure per data load
  if (brFor !== State.base) { brFor = State.base; brCols = {}; }
  return (brCols[key] ||= brRows().map(get));
}
function brLenses(row, bank) {
  return BR_LENSES.map((L) => {
    const ms = L.m.filter(([, , , o]) => (bank ? o.bank !== 0 : o.only !== "bank")).map(([name, get, fmt, o]) => {
      const all = brColumn(get, L.id + name), v = get(row);
      const sector = brRows().filter((r) => r.sector === row.sector).map(get);
      return { name, fmt, v, rank: brRank(v, all, o.low), sec: brMid(sector), mid: brMid(all),
               secRank: brRank(brMid(sector), all, o.low) };
    });
    return { ...L, ms, rank: brAvg(ms.map((m) => m.rank)), secRank: brAvg(ms.map((m) => m.secRank)) };
  }).filter((l) => l.rank != null);
}
function brStands(p, row) {
  const ls = row ? brLenses(row, p.kind === "bank") : [];
  if (!ls.length) return "";
  return `<div class="card stands"><h3>Where it stands in the S&amp;P 500</h3>
    <p class="cardnote">Ranked against all ${brRows().length} stocks. The line marks the typical ${esc(row.sector)} company. Open a row for the numbers.</p>
    <div class="meterlist">${ls.map((l) => {
      const n = Math.round(l.rank), tone = n >= 67 ? "hi" : n <= 33 ? "lo" : "mid";
      return `<details class="meter ${tone}"><summary>
        <span class="meter-n">${l.name}</span><span class="meter-s">${l.say(n)}</span>
        <span class="meter-b" aria-hidden="true"><i style="width:${Math.max(2, l.rank).toFixed(1)}%"></i>${l.secRank != null ? `<b style="left:${l.secRank.toFixed(1)}%"></b>` : ""}</span></summary>
        <table class="mini"><thead><tr><th></th><th>${esc(p.ticker)}</th><th>Sector</th><th>Index</th></tr></thead><tbody>${l.ms.map((m) =>
          `<tr><td>${m.name}</td>${[m.v, m.sec, m.mid].map((v) => `<td>${v == null ? "—" : m.fmt(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></details>`;
    }).join("")}</div></div>`;
}

// ---------------- What moves it, besides the market ----------------
function brMoves(row) {
  const ds = (typeof State !== "undefined" && State.base && State.base.meta.drivers) || [], s = (row && row.s) || {};
  if (!ds.length || s.market == null) return "";
  const pctOf = (v) => `<span class="${v >= 0 ? "ret-up" : "ret-down"}">${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}%</span>`;
  const li = ds.map((d) => {
    const size = d.unit === "pts" ? 0.5 : 0.1, say = d.unit === "pts" ? "rises half a point" : "rise 10%".replace("rise", d.id === "oil" ? "rises" : "rise");
    return `<div class="kv"><span class="k">${esc(d.name)} ${say}</span><b>${s[d.id] == null ? '<span class="na">no clear link</span>' : pctOf(s[d.id] * size)}</b></div>`;
  }).join("");
  return `<div class="card"><h3>What tends to move it</h3><p class="cardnote">Measured on the past year of daily prices. The first line is the market itself; the others are on top of it.</p>
    <div class="kv"><span class="k">S&amp;P 500 falls 10%</span><b>${pctOf(s.market * -0.1)}</b></div>${li}
    <p class="na">A tendency, not a forecast: links change, and big moves rarely follow a straight line.</p></div>`;
}

// ---------------- The evidence each way ----------------
function brCase(p, row) {
  const up = [], down = [], check = [], bank = p.kind === "bank", f = (row && row.f) || p.factors || {};
  const add = (list, head, body, rank = 1) => list.push({ head, body, rank });
  const out = (p.analysts || {}).outlook || {}, ny = (out.years || {})["+1y"] || {}, fu = p.fundamentals || {};
  const typical = brMid(brRows().map(brF("fpe"))), rows = brRows(), sector = row ? row.sector : "";
  const sec = (k) => brMid(rows.filter((r) => r.sector === sector).map(brF(k)));

  if (ny.eps != null && ny.eps_90d > 0) {
    const c = ny.eps / ny.eps_90d - 1, n = ny.up != null && ny.down != null ? ` In the last 30 days ${ny.up} analysts raised it and ${ny.down} cut it.` : "";
    if (c > 0.02) add(up, "Expectations are rising", `Next year's earnings estimate is up ${brPct(c, 1)} in 90 days.${n}`, 3);
    if (c < -0.02) add(down, "Expectations are falling", `Next year's earnings estimate is down ${brPct(-c, 1)} in 90 days.${n}`, 3);
  }
  const res = (out.results || []).filter((r) => r.surprise != null);
  if (res.length >= 3) {
    const beat = res.filter((r) => r.surprise > 0).length;
    if (beat === res.length) add(up, "It has been delivering", `Beat earnings estimates in each of its last ${res.length} reports.`, 2);
    else if (beat <= res.length / 2) add(down, "It has been missing", `Beat earnings estimates in only ${beat} of its last ${res.length} reports.`, 2);
  }
  if (f.fpe != null && typical) {
    const fast = f.rev_growth != null && f.rev_growth > brMid(rows.map(brF("rev_growth")));
    if (f.fpe < typical * 0.8) add(up, fast ? "Cheaper, and growing faster" : "Priced below the index",
      `${brX(f.fpe)} next year's earnings, against ${brX(typical)} for the typical S&P 500 stock.` + (fast ? ` Its sales are growing ${brPct(f.rev_growth)}.` : " A low price can also mean the market expects trouble."), fast ? 3 : 1);
    if (f.fpe > typical * 1.5) add(down, "A lot is already priced in", `${brX(f.fpe)} next year's earnings, against ${brX(typical)} for the typical S&P 500 stock.`, 3);
  }
  if (!bank && f.fcf_yield != null) {
    if (f.fcf_yield > 0.06) add(up, "It throws off cash", `Free cash flow is ${brPct(f.fcf_yield, 1)} of what the company costs; the typical stock manages ${brPct(brMid(rows.map(brF("fcf_yield"))), 1)}.`, 2);
    if (f.fcf_yield < 0) add(down, "It is burning cash", "Free cash flow over the past year was negative.", 3);
  }
  const om = (bank ? fu.net_margin : fu.operating_margin) || [], mg = om.filter((v) => v != null);
  if (mg.length >= 3) {
    const c = mg[mg.length - 1] - mg[0], what = bank ? "Net margin" : "Operating margin";
    if (c > 0.03) add(up, "Margins are widening", `${what} went from ${brPct(mg[0], 1)} to ${brPct(mg[mg.length - 1], 1)} over ${mg.length} years.`, 2);
    if (c < -0.03) add(down, "Margins are shrinking", `${what} went from ${brPct(mg[0], 1)} to ${brPct(mg[mg.length - 1], 1)} over ${mg.length} years.`, 2);
  }
  const b = p.balance || {};
  if (!bank && b.cash != null && b.debt != null && b.cash > b.debt && b.debt >= 0) add(up, "More cash than debt", `${money(b.cash)} of cash against ${money(b.debt)} of debt.`, 1);
  if (!bank && f.debt_equity != null && f.debt_equity > 1.5 && sec("debt_equity") != null && f.debt_equity > sec("debt_equity") * 1.5)
    add(down, "Heavier debt than its peers", `Debt is ${f.debt_equity.toFixed(1)}x equity, against ${sec("debt_equity").toFixed(1)}x for the typical ${sector} company.`, 2);
  if (f.vs_200d != null) {
    if (f.vs_200d > 0.05 && row && row.returns["6M"] > 0) add(up, "The trend is up", `${brPct(f.vs_200d)} above its 200-day average price.`, 1);
    if (f.vs_200d < -0.08) add(down, "The trend is down", `${brPct(-f.vs_200d)} below its 200-day average price.`, 2);
  }
  if (f.short_float > 0.08) add(down, "Many are betting against it", `${brPct(f.short_float, 1)} of its shares are sold short; the typical stock has ${brPct(brMid(rows.map(brF("short_float"))), 1)}.`, 2);
  if (row && row.volatility > 0.45) add(down, "A rough ride", `The price swings about ${brPct(row.volatility)} a year, so large drops are normal for it.`, 1);
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const recent = (out.changes || []).filter((c) => c.date >= day(90)), cuts = recent.filter((c) => c.action === "down").length, ups = recent.filter((c) => c.action === "up").length;
  if (cuts > ups && cuts >= 2) add(down, "Analysts are backing away", `${cuts} downgrades and ${ups} upgrades among its latest rating changes.`, 2);
  if (ups > cuts && ups >= 2) add(up, "Analysts are warming to it", `${ups} upgrades and ${cuts} downgrades among its latest rating changes.`, 2);

  // Things to find out, rather than points for or against.
  const serious = ((p.filings || {}).filings || []).find((x) => x.date >= day(180) && /^(Past financials|Cybersecurity|Bankruptcy|Listing at risk|Large write-down|Changed auditor|Restructuring)/.test(x.meaning || ""));
  if (serious) add(check, serious.meaning, `Filed with the SEC on ${brDate(serious.date)}. <a class="ext" href="${safeUrl(serious.url)}" target="_blank" rel="noopener">Read the filing</a>`, 4);
  if (f.next_report) add(check, `Next results ${f.report_estimated ? "around " : ""}${brDate(f.next_report)}`, "Prices often jump on the day. Decide beforehand what number would change your mind.", 3);
  if (ny.low > 0 && ny.high > 0 && ny.high / ny.low > 1.35) add(check, "Analysts disagree widely", `Next year's earnings estimates run from $${num(ny.low)} to $${num(ny.high)}. What does the low one see that the high one doesn't?`, 2);
  const total = rows.reduce((a, r) => a + (r.market_cap || 0), 0), w = row && total ? (row.market_cap || 0) / total : 0;
  if (w >= 0.005) add(check, "You may already own it", `It makes up about ${brPct(w, 1)} of the S&P 500, so $1,000 in an index fund already holds roughly $${Math.round(w * 1000)} of it.`, 1);
  const sort = (l, n) => l.sort((a, b) => b.rank - a.rank).slice(0, n);
  return { up: sort(up, 5), down: sort(down, 5), check: sort(check, 4) };
}
function brCaseHTML(c) {
  const col = (cls, title, list, none) => `<div class="card case ${cls}"><h3>${title}</h3>${list.length
    ? `<ul>${list.map((x) => `<li><b>${esc(x.head)}</b><span>${x.body.includes("<a ") ? x.body : esc(x.body)}</span></li>`).join("")}</ul>` : `<p class="na">${none}</p>`}</div>`;
  return `<div class="cases">${col("for", "Evidence for", c.up, "None of the checks came out clearly in its favour.")}
    ${col("against", "Evidence against", c.down, "None of the checks came out clearly against it.")}
    ${col("check", "Before you decide", c.check, "Nothing specific flagged.")}</div>`;
}

// ---------------- What the price needs ----------------
// Earnings growth a year, for five years, that turns today's price into the return you
// want, if the stock then trades at `exit` times earnings. Dividends count towards it.
function brNeeded(fpe, want, exit, dividend = 0) {
  if (!(fpe > 0) || !(exit > 0)) return null;
  return (1 + want - dividend) * (fpe / exit) ** (1 / 5) - 1;
}
function brCagr(v) {
  const x = (v || []).filter((n) => n != null);
  return x.length >= 3 && x[0] > 0 && x[x.length - 1] > 0 ? (x[x.length - 1] / x[0]) ** (1 / (x.length - 1)) - 1 : null;
}
function brPriceHTML(p, row) {
  const f = (row && row.f) || p.factors || {}, mid = brMid(brRows().map(brF("fpe"))) || 17;
  if (!(f.fpe > 0)) return `<div class="card needs"><h3>What the price needs</h3><p class="na">It isn't expected to earn a profit next year, so this can't be worked out from earnings.</p></div>`;
  const top = Math.max(40, Math.ceil(f.fpe / 5) * 5);
  return `<div class="card needs" data-fpe="${f.fpe}" data-div="${f.div_yield || 0}" data-next="${f.eps_growth ?? ""}" data-past="${brCagr((p.fundamentals || {}).eps) ?? ""}">
    <h3>What the price needs</h3>
    <p class="cardnote">Pick the return you'd want. This shows how fast earnings would have to grow to get you there.</p>
    <div class="sliders">
      <label>Return you want <output id="brWantV"></output><input type="range" id="brWant" min="3" max="20" step="1" value="8"></label>
      <label>Price / earnings in five years <output id="brExitV"></output><input type="range" id="brExit" min="5" max="${top}" step="1" value="${Math.max(5, Math.round(Math.min(mid, f.fpe)))}"></label>
    </div>
    <div id="brNeed" aria-live="polite"></div></div>`;
}
function brPaintNeed(card) {
  const d = card.dataset, want = +card.querySelector("#brWant").value / 100, exit = +card.querySelector("#brExit").value;
  const g = brNeeded(+d.fpe, want, exit, +d.div), past = d.past === "" ? null : +d.past, next = d.next === "" ? null : +d.next;
  card.querySelector("#brWantV").textContent = `${Math.round(want * 100)}% a year`;
  card.querySelector("#brExitV").textContent = `${exit}x (now ${(+d.fpe).toFixed(0)}x)`;
  const bars = [["Needed, for five years", g, "need"], ["Its own record", past, ""], ["Analysts expect next year", next, ""]].filter((b) => b[1] != null);
  const max = Math.max(0.05, ...bars.map((b) => Math.abs(b[1])));
  const best = Math.max(past ?? -9, next ?? -9), least = Math.min(past ?? 9, next ?? 9);
  const say = g <= 0 ? "Earnings could stand still or shrink and still get you there, if that price/earnings holds."
    : past == null && next == null ? "There's no clean earnings record to compare this with."
    : g <= least ? "That's less than it has been doing. The question is whether growth can last."
    : g > best ? "That's faster than both its record and what analysts expect next year."
    : "That's between its record and what analysts expect next year.";
  card.querySelector("#brNeed").innerHTML = `<p class="need-big"><b>${fmtPct(g, 1)}</b> <span>earnings growth a year</span></p>
    <div class="needbars">${bars.map(([n, v, c]) => `<div class="${c}"><span>${n}</span><i><u style="width:${((Math.abs(v) / max) * 100).toFixed(1)}%" class="${v < 0 ? "neg" : ""}"></u></i><b>${fmtPct(v, 0)}</b></div>`).join("")}</div>
    <p class="cardnote">${say}</p>`;
}

// ---------------- How expectations are moving ----------------
function brBeats(res) {
  const r = (res || []).filter((x) => x.actual != null && x.estimate != null);
  if (!r.length) return "";
  const W = 440, H = 168, all = r.flatMap((x) => [x.actual, x.estimate]), lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.2 || 1;
  const x = (i) => 50 + (i + 0.5) * ((W - 60) / r.length), y = (v) => 16 + (1 - (v - lo + pad) / (hi - lo + 2 * pad)) * (H - 62);
  const tips = { n: ["Reported", "Expected"], c: [C.accent, C.muted], p: r.map((q, i) => [+x(i).toFixed(1), `Quarter to ${brDate(q.quarter, 1)}`, `$${num(q.actual)}`, `$${num(q.estimate)}`]) };
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" ${chartAttrs("Earnings per share against estimates", tips)}>${r.map((q, i) => {
    const s = q.surprise, c = s > 0 ? C.up : s < 0 ? C.down : C.muted;
    return `<line x1="${x(i)}" x2="${x(i)}" y1="${y(q.estimate)}" y2="${y(q.actual)}" stroke="${c}" stroke-width="2" opacity=".6"/>
      <circle cx="${x(i)}" cy="${y(q.estimate)}" r="6" fill="${C.panel}" stroke="${C.muted}" stroke-width="2"/><circle cx="${x(i)}" cy="${y(q.actual)}" r="6" fill="${c}"/>
      <text x="${x(i)}" y="${H - 24}" fill="${C.muted}" font-size="11" text-anchor="middle">${brDate(q.quarter).split(" ")[0]} ’${q.quarter.slice(2, 4)}</text>
      <text x="${x(i)}" y="${H - 8}" fill="${c}" font-size="11.5" font-weight="700" text-anchor="middle">${s == null ? "" : fmtPct(s, 1)}</text>`;
  }).join("")}</svg><div class="legend"><span><i class="ring"></i>expected</span><span><i style="background:${C.up}"></i>beat</span><span><i style="background:${C.down}"></i>missed</span></div>`;
}
function brExpectHTML(p) {
  const a = p.analysts || {}, t = a.targets || {}, rt = a.rating || {}, o = a.outlook || {}, yrs = o.years || {};
  const est = [["0y", "This year"], ["+1y", "Next year"]].map(([k, n]) => [n, yrs[k] || {}]).filter(([, y]) => y.eps != null);
  const moved = (y, k) => (y[k] > 0 && y.eps != null ? y.eps / y[k] - 1 : null);
  const tone = (v) => (v == null ? "na" : v > 0.001 ? "ret-up" : v < -0.001 ? "ret-down" : "na");
  const verb = { up: "upgraded", down: "downgraded", init: "started coverage", main: "kept", reit: "repeated" };
  const changes = (o.changes || []).slice(0, 6).map((c) => `<li><span class="when">${esc(brDate(String(c.date)))}</span><span><b>${esc(c.firm)}</b> ${verb[c.action] || "rated"}
      <span class="${c.action === "up" ? "ret-up" : c.action === "down" ? "ret-down" : ""}">${esc(c.from && c.from !== c.to && c.action !== "init" ? `${c.from} → ${c.to}` : c.to || "")}</span>${c.target ? `, target $${num(c.target, 0)}${c.was && c.was !== c.target ? ` <span class="na">was $${num(c.was, 0)}</span>` : ""}` : ""}</span></li>`).join("");
  return `<div class="grid2">
    <div class="card"><h3>Earnings estimates</h3>${est.length ? `<table class="mini wide"><thead><tr><th></th><th>Estimate</th><th>vs 30 days ago</th><th>vs 90 days ago</th><th>Raised / cut</th></tr></thead><tbody>${est.map(([n, y]) =>
      `<tr><td>${n}</td><td><b>$${num(y.eps)}</b></td>${["eps_30d", "eps_90d"].map((k) => `<td class="${tone(moved(y, k))}">${fmtPct(moved(y, k))}</td>`).join("")}<td>${y.up == null && y.down == null ? "—" : `${y.up ?? 0} / ${y.down ?? 0}`}</td></tr>`).join("")}</tbody></table>
      <p class="cardnote">Profit per share, averaged over ${est[0][1].analysts || "the"} analysts. Raised / cut counts the last 30 days.</p>` : `<p class="na">No estimates available.</p>`}
      ${brBeats(o.results) ? `<h4>Last reports against estimates</h4>${brBeats(o.results)}` : ""}</div>
    <div class="card"><h3>Analyst price targets</h3>${targetGauge(t)}
      ${kvRows([["Average target", t.mean != null ? `$${num(t.mean)} <span class="${cls(t.upside_pct)}">${fmtPct(t.upside_pct)}</span>` : "—"],
        ["Consensus", rt.key ? `${esc(rt.key)} · ${esc(rt.num_analysts ?? "?")} analysts` : "—"]])}
      <div class="ratingwrap">${ratingBar(a.recommendations)}</div>
      ${changes ? `<h4>Latest rating changes</h4><ul class="events">${changes}</ul>` : ""}
      <p class="cardnote">Targets tend to follow the price, so changes in estimates usually tell you more.</p></div></div>`;
}

// ---------------- News and filings ----------------
function newsCard(news, filings, ticker) {
  const items = (news && news.items) || [], f = filings || {}, fs = f.filings || [];
  const mine = items.filter((n) => n.about), others = items.filter((n) => !n.about);
  const src = {}; items.forEach((n) => { const k = n.publisher || "Unknown"; src[k] = (src[k] || 0) + 1; });
  const good = mine.filter((n) => n.signal === "good").length, bad = mine.filter((n) => n.signal === "bad").length;
  const line = (n) => `<li><span class="when">${n.published ? esc(/^\d{4}-\d\d-\d\d$/.test(n.published) ? brDate(n.published) : n.published) : ""}</span><span>
      <a href="${safeUrl(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a><span class="newsmeta">${esc(n.publisher)}${n.topic ? ` · ${esc(n.topic)}` : ""}</span></span>
      ${n.signal ? `<span class="sig ${n.signal === "good" ? "good" : "bad"}">${esc(n.why)}</span>` : ""}</li>`;
  const left = !items.length ? `<p class="na">${esc((news && news.error) || "No recent headlines found.")}</p>` : `
      <p class="newsread"><b>${mine.length}</b> of ${items.length} headlines are about ${esc(ticker || "this company")}. ${good || bad
        ? `<span class="ret-up">${good} good</span>, <span class="ret-down">${bad} bad</span>, and the rest don't report a clear event.` : "None of them report a clearly good or bad event."}</p>
      <ul class="events news">${mine.map(line).join("") || '<li class="na">Nothing recent is specifically about this company.</li>'}</ul>
      ${others.length ? `<details class="more"><summary>${others.length} more that only mention it or cover the wider market</summary><ul class="events news">${others.map(line).join("")}</ul></details>` : ""}
      <p class="cardnote"><b>Where these came from:</b> Yahoo Finance's feed and Google News, which carried ${Object.entries(src).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(k)}${n > 1 ? ` (${n})` : ""}`).join(", ")}. Good and bad are only marked when a headline says something happened, by fixed rules.</p>`;
  const right = `${f.error ? `<p class="na">${esc(f.error)}</p>` : ""}${fs.length ? `<ul class="events">${fs.map((x) => `<li><span class="when">${esc(/^\d{4}-\d\d-\d\d$/.test(x.date) ? brDate(x.date) : x.date)}</span><span>
      <a href="${safeUrl(x.url)}" target="_blank" rel="noopener">${esc(x.meaning || x.description || "View filing")}</a><span class="newsmeta">${/^[0-9]$/.test(x.form) ? "Form " : ""}${esc(x.form)}</span></span></li>`).join("")}</ul>` : f.error ? "" : `<p class="na">No recent notable filings.</p>`}
      ${f.edgar_url ? `<a class="ext" href="${safeUrl(f.edgar_url)}" target="_blank" rel="noopener">All filings at the SEC →</a>` : ""}`;
  return `<div class="grid2 newsgrid"><div class="card"><h3>In the news</h3>${left}</div>
    <div class="card"><h3>On the record</h3><p class="cardnote">What the company itself had to tell the SEC.</p>${right}</div></div>`;
}

// ---------------- Your notes ----------------
// Kept in this browser only. Each note remembers the day and price it was first written.
const BR_NOTES = "ss-notes";
function brLoadNotes() {
  try { const n = JSON.parse(localStorage.getItem(BR_NOTES)); return n && typeof n === "object" && !Array.isArray(n) ? n : {}; } catch (e) { return {}; }
}
function brSaveNote(ticker, why, wrong, price) {
  const all = brLoadNotes(), old = all[ticker];
  if (!why.trim() && !wrong.trim()) delete all[ticker];
  else all[ticker] = { why: why.trim(), wrong: wrong.trim(), at: (old && old.at) || new Date().toISOString().slice(0, 10), price: (old && old.price) || price || null };
  return safeSave(BR_NOTES, JSON.stringify(all));
}
// Return since a date for the stock and SPY, from the page's own price history.
function brSince(p, iso) {
  const at = (arr) => { const i = (arr || []).findIndex((d) => d.t >= iso); return i < 0 || i === arr.length - 1 ? null : arr[arr.length - 1].n / arr[i].n - 1; };
  const h = p.history || {};
  return { stock: at(h.series), spy: at(h.benchmark) };
}
function brNotesHTML(p) {
  const n = brLoadNotes()[p.ticker], s = n && brSince(p, n.at);
  return `<div class="card notes"><h3>Your notes</h3>
    <p class="cardnote">${n ? `First written ${brDate(n.at, 1)}${n.price ? ` at $${num(n.price)}` : ""}.${s.stock != null && s.spy != null ? ` Since then ${esc(p.ticker)} is <b class="${cls(s.stock)}">${fmtPct(s.stock)}</b> and SPY is <b>${fmtPct(s.spy)}</b>.` : ""}`
      : "Write your reasoning before you act, so you can check it against what happens. Saved in this browser only."}</p>
    <div class="notegrid"><label>Why I'd own it (or not)<textarea id="brWhy" rows="4" maxlength="2000">${esc(n ? n.why : "")}</textarea></label>
      <label>What would prove me wrong<textarea id="brWrong" rows="4" maxlength="2000">${esc(n ? n.wrong : "")}</textarea></label></div>
    <div class="noterow"><button id="brSave">Save notes</button><span id="brSaved" class="na" role="status"></span></div></div>`;
}

// ---------------- Wiring (after the page is in the document) ----------------
function wireProfile(p, root) {
  const q = (s) => root.querySelector(s);
  root.querySelectorAll("#pxRange button").forEach((b) => (b.onclick = () => {
    PxView.range = b.dataset.v;
    hideChartTip();
    q("#pxChart").innerHTML = priceChart(p.history, p.ticker, PxView.range);
    root.querySelectorAll("#pxRange button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
    fxThumb(q("#pxRange"));
    fxDrawCharts(q("#pxChart"));
  }));
  const needs = q(".needs[data-fpe]");
  if (needs) { brPaintNeed(needs); needs.querySelectorAll("input").forEach((i) => (i.oninput = () => brPaintNeed(needs))); }
  const save = q("#brSave");
  if (save) save.onclick = () => {
    const ok = brSaveNote(p.ticker, q("#brWhy").value, q("#brWrong").value, p.market.price);
    q("#brSaved").textContent = ok ? "Saved in this browser" : "Couldn't save: this browser's storage is full or blocked";
    if (ok) fxSound("done");
  };
  const nav = q(".pagenav"), tabs = [...root.querySelectorAll(".pagenav button")];
  tabs.forEach((b) => (b.onclick = () => {
    if (b.classList.contains("on")) return;
    const forward = tabs.indexOf(b) > tabs.findIndex((x) => x.classList.contains("on"));
    tabs.forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); });
    hideChartTip();
    root.querySelectorAll(".psec").forEach((s) => { s.hidden = s.id !== b.dataset.to; s.classList.remove("slide-l", "slide-r"); });
    const sec = document.getElementById(b.dataset.to);
    if (!fxCalm()) sec.classList.add(forward ? "slide-l" : "slide-r");
    fxThumb(nav); sec.querySelectorAll(".seg").forEach(fxThumb);
    fxSound("tab", ["today", "stocks", "watchlist", "sectors", "weights"][tabs.indexOf(b) % 5]);
    const top = nav.getBoundingClientRect().top + window.scrollY - 76;
    if (window.scrollY > top) window.scrollTo(0, top);
  }));
  fxThumb(nav); root.querySelectorAll(".seg").forEach(fxThumb);
  fxDrawCharts(root);
}

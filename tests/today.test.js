// Offline checks for the front page's rules:  node --test tests/today.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

// The real scripts, minus the final boot() call, in one shared scope as on the page.
function load() {
  const store = {};
  const ctx = vm.createContext({
    document: { body: { classList: { contains: () => false } }, documentElement: {} },
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  });
  const src = (f) => fs.readFileSync(path.join(__dirname, "../static", f), "utf8");
  ["fx.js", "company.js", "brief.js", "today.js", "universe.js"].forEach((f) => vm.runInContext(src(f), ctx));
  vm.runInContext(src("app.js").replace(/\nboot\(\);\s*$/, "\n"), ctx);
  return (code) => vm.runInContext(code, ctx);
}
const row = (ticker, price, returns = {}, over = {}) => ({ ticker, name: ticker, sector: "Energy", price, market_cap: 1e10, returns, ...over });
const show = (run, as_of, rows) => run(`State.base = ${JSON.stringify({ rows, meta: { as_of }, ts: 0 })}; tdNoteVisit();`);
const json = (run, code) => JSON.parse(run(`JSON.stringify(${code})`));

test("headline says when SPY and most stocks disagree", () => {
  const run = load();
  const h = (spy, up, n) => run(`tdHeadline(${spy}, { up: ${up}, n: ${n} })`);
  assert.equal(h(-0.0085, 59, 503), "SPY fell 0.9% and most stocks fell.");
  assert.equal(h(0.01, 100, 503), "SPY rose 1.0%, but most stocks fell.");
  assert.equal(h(0.001, 250, 503), "SPY barely moved (+0.1%) and stocks were split.");
  assert.equal(h(null, 400, 503), "Most stocks rose.");
});

test("last visit is the previous trading day seen, and reloads don't erase it", () => {
  const run = load();
  show(run, "2026-12-30", [row("AAA", 100)]);
  assert.equal(run("tdLoadSeen().prev"), null);
  show(run, "2026-12-30", [row("AAA", 101)]);
  assert.equal(run("tdLoadSeen().prev"), null);
  show(run, "2026-12-31", [row("AAA", 110)]);
  show(run, "2026-12-31", [row("AAA", 110)]);
  assert.equal(run("tdLoadSeen().prev.as_of"), "2026-12-30");
  assert.ok(Math.abs(run("tdMoveSince(State.base.rows[0], tdLoadSeen().prev)") - (110 / 101 - 1)) < 1e-9);
  show(run, "2026-12-30", [row("AAA", 101)]);   // an older cached copy
  assert.equal(run("tdLoadSeen().cur.as_of"), "2026-12-31");
});

test("damaged saved data is ignored", () => {
  const run = load();
  for (const v of ["{oops", "null", '{"prev":{"as_of":"<img>","prices":{},"screens":{}}}', "[1]"]) {
    run(`localStorage.setItem("ss-seen", ${JSON.stringify(v)})`);
    assert.equal(run("tdLoadSeen().prev"), null, v);
  }
});

test("a stock split is not reported as a crash, a real crash is", () => {
  const run = load();
  show(run, "2026-12-30", [row("SPLT", 1000), row("CRSH", 100)]);
  show(run, "2026-12-31", [row("SPLT", 101, { "1D": 0.01 }), row("CRSH", 55, { "1D": -0.45 })]);
  assert.equal(run("tdMoveSince(State.base.rows[0], tdLoadSeen().prev)"), null);
  assert.ok(Math.abs(run("tdMoveSince(State.base.rows[1], tdLoadSeen().prev)") + 0.45) < 1e-9);
});

test("screens report who entered and left, but not index changes", () => {
  const run = load();
  const flat = { "1Y": 0.5, "5Y": 0 }, dead = { "1Y": 0, "5Y": 0 };
  show(run, "2026-12-30", [row("IN", 10, flat), row("OUT", 10, dead), row("GONE", 10, dead)]);
  show(run, "2026-12-31", [row("IN", 10, dead), row("OUT", 10, flat), row("NEWCO", 10, dead)]);
  const c = json(run, "tdScreenChanges(tdLoadSeen().prev).map((c) => [c.s.id, c.added, c.left])");
  assert.deepEqual(c, [["dead", ["IN"], ["OUT"]]]);
});

test("one line per company, and unusual moves are called out", () => {
  const run = load();
  show(run, "2026-12-31", [
    row("GOOGL", 10, { "1D": 0.05 }, { name: "Alphabet Inc. (Class A)" }), row("GOOG", 10, { "1D": 0.049 }, { name: "Alphabet Inc. (Class C)" }),
    row("BBB", 10, { "1D": 0.04 }, { volatility: 0.2, off_high: 0 }), row("CCC", 10, { "1D": -0.01 }, { volatility: 0.5, off_high: -0.3 })]);
  assert.deepEqual(json(run, "tdMovers('1D').up.map((r) => r.ticker)"), ["GOOGL", "BBB"]);
  assert.equal(run("tdWhy(State.base.rows[2], '1D')"), "about 3 times its usual day, at its highest close in a year");
  assert.equal(run("tdWhy(State.base.rows[3], '1D')"), "30% below its 1-year high");
});

test("map: areas follow size and fill the box", () => {
  const run = load(), t = json(run, 'tdSquarify([6, 6, 4, 3, 2, 2, 1].map((v) => ({ v })), 0, 0, 600, 400)');
  assert.equal(t.length, 7);
  t.forEach((r) => assert.ok(Math.abs(r.w * r.h - r.v * 10000) < 1e-6 && r.x >= 0 && r.y >= 0 && r.x + r.w <= 600.001 && r.y + r.h <= 400.001));
});

test("upcoming results: yours first, only the next three weeks", () => {
  const run = load(), f = (d) => ({ f: { next_report: d } });
  show(run, "2026-12-31", [row("BIG", 1, {}, { ...f("2027-01-15"), market_cap: 9e12 }), row("MINE", 1, {}, f("2027-01-20")), row("LATER", 1, {}, f("2027-03-01")), row("PAST", 1, {}, f("2026-12-01"))]);
  run('State.watchlist = new Set(["MINE"])');
  assert.deepEqual(json(run, 'tdUpcoming("2027-01-02", 1).list.map((x) => x.r.ticker)'), ["MINE"]);
  assert.deepEqual(json(run, 'tdUpcoming("2027-01-02").list.map((x) => x.r.ticker)'), ["BIG", "MINE"]);
});

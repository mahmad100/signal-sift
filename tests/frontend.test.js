// Offline checks for the shared profile renderer:  node --test tests/frontend.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ctx = vm.createContext({
  window: { innerWidth: 1200 },
  document: { body: { classList: { contains: () => false } }, documentElement: {} },
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
});
vm.runInContext(fs.readFileSync(path.join(__dirname, "../static/company.js"), "utf8"), ctx);
const run = (code) => vm.runInContext(code, ctx);

const profile = (over = {}) => ({
  ticker: "NVDA", identity: { name: "NVIDIA" }, market: { dividend_yield: 0.74 },
  valuation: {}, profitability: {}, returns: {}, excess: {}, history: {}, why: [], ...over,
});
const html = (p) => { ctx.P = p; return run("buildProfileHTML(P)"); };

test("dividend yield is shown as the percent Yahoo sends", () => {
  for (const [y, want] of [[0.74, "0.74%"], [2.16, "2.16%"], [0, "0.00%"]]) {
    const h = html(profile({ market: { dividend_yield: y } }));
    assert.ok(h.includes(`Div yield</div><div class="tk-v">${want}<`), want);
  }
});

test("remote text and links cannot inject markup", () => {
  const evil = '"><img src=x onerror=alert(1)>';
  const h = html(profile({
    ticker: evil, identity: { name: evil, website: "javascript:alert(1)" }, why: [evil],
    news: { items: [{ title: evil, url: 'https://a.com/" onmouseover="x', publisher: evil, published: evil, sentiment: "neutral" }] },
    filings: { filings: [{ form: evil, url: "javascript:alert(1)", description: evil, date: evil }], edgar_url: "javascript:alert(1)" },
    analysts: { rating: { key: evil } },
  }));
  assert.ok(!h.includes("<img"), "raw tag");
  assert.ok(!/href="javascript:/i.test(h), "script link");
  assert.ok(!/" onmouseover="/.test(h), "attribute breakout");
});

test("ticker shape", () => {
  for (const t of ["NVDA", "BRK.B", "BF-B", "A"]) assert.ok(run(`TICKER_RE.test(${JSON.stringify(t)})`), t);
  for (const t of ["", "<IMG>", 'A"B', "ABCDEFGHIJKL", ".A"]) assert.ok(!run(`TICKER_RE.test(${JSON.stringify(t)})`), t);
});

const statements = { years: ["2024", "2025"], revenue: [100e9, 110e9], revenue_yoy: [null, 0.1], net_income: [20e9, 25e9],
  net_margin: [0.2, 0.23], pretax_margin: [0.3, 0.31], net_interest_income: [60e9, 62e9], free_cash_flow: [1e9, 2e9], gross_margin: [0.5, 0.6] };

test("a lender gets bank measures, others keep theirs", () => {
  const bank = html(profile({ kind: "bank", fundamentals: statements })), other = html(profile({ fundamentals: statements }));
  for (const t of ["Net interest income", "Price / tangible book", "Return on assets"]) { assert.ok(bank.includes(t), t); assert.ok(!other.includes(t), t); }
  for (const t of ["<h3>Free cash flow", "EV / EBITDA", ">Gross margin<"]) { assert.ok(!bank.includes(t), t); assert.ok(other.includes(t), t); }
  assert.ok(!bank.includes("—x") && !other.includes("—x"), "a missing multiple is just a dash");
});

test("every chart describes itself, and its values are readable data", () => {
  const h = html(profile({ fundamentals: statements, returns: { "1M": 0.05, "1Y": -0.2 }, excess: { "1M": 0.01, "1Y": -0.3 },
    history: { series: [{ t: "2022-01-03", n: 100 }, { t: "2026-12-31", n: 250 }], benchmark: [{ t: "2022-01-03", n: 100 }, { t: "2026-12-31", n: 160 }] } }));
  const svgs = h.match(/<svg [^>]*>/g);
  assert.ok(svgs.length >= 5);
  svgs.forEach((s) => assert.match(s, /aria-label="[^"]{15,}"/));
  assert.ok(h.includes("2025: Revenue $110.00B, Change +10%"));
  assert.ok(h.includes("NVDA ends at 250 and SPY at 160"));
  assert.ok(!h.includes("<title>"), "no second, native tooltip");
});

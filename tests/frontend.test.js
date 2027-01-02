// Offline checks for the shared profile renderer:  node --test tests/frontend.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ctx = vm.createContext({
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

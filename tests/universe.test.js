// Offline checks for the 3D view's layout:  node --test tests/universe.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ctx = vm.createContext({ document: { getElementById: () => null } });
vm.runInContext(fs.readFileSync(path.join(__dirname, "../static/universe.js"), "utf8"), ctx);
const json = (code) => JSON.parse(vm.runInContext(`JSON.stringify(${code})`, ctx));

test("each sector gets exactly as many places as it has companies", () => {
  const want = [78, 75, 74, 59, 53, 38, 32, 31, 26, 22, 15];
  const { own, pts } = json(`uvRegions(${JSON.stringify(want)})`);
  assert.equal(pts.length, 503);
  assert.deepEqual(want.map((_, c) => own.filter((o) => o === c).length), want);
});

test("ranks run 0 to 1, flip for cheapness, and leave gaps alone", () => {
  assert.deepEqual(json("uvRanks([10, null, 30, 20])"), [0, null, 1, 0.5]);
  assert.deepEqual(json("uvRanks([10, null, 30, 20], 1)"), [1, null, 0, 0.5]);
});

test("height follows the return's sign and never runs away", () => {
  const [up, none, down, wild] = json("[uvLift(0.03, 0.03), uvLift(null, 0.03), uvLift(-0.03, 0.03), uvLift(50, 0.03)]");
  assert.ok(up > 0 && none === 0 && down === -up && wild <= 1);
});

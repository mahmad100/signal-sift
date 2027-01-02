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

test("every company stays inside its own sector's pane", () => {
  const [wrong, close, names] = json(`(() => {
    const want = [78, 75, 74, 59, 53, 38, 32, 31, 26, 22, 15], R = uvRegions(want), stars = [];
    want.forEach((n, s) => R.pts.filter((_, i) => R.own[i] === s).forEach((p, j) => stars.push({ sector: s, size: j ? 0.02 : 0.09, dir: p.slice() })));
    const spots = want.map((_, s) => uvNameSpot(s, R, 0.15, 0.08));
    uvSettle(stars, R, spots);
    return [stars.filter((x) => uvSectorAt(x.dir, R) !== x.sector).length, stars.filter((x) => uvInside(x.dir, x.sector, R)[0] < x.size).length, spots.filter((q, s) => uvSectorAt(uvNorm(q.dir), R) !== s).length];
  })()`);
  assert.equal(wrong, 0, "in another sector's pane");
  assert.equal(close, 0, "touching a line");
  assert.equal(names, 0, "a sector's name outside its own pane");
});

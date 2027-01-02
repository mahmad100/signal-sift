// The Universe: every S&P 500 company as a point of light, arranged to answer four
// questions in the order an analyst would ask them. Each view ends in a short list.
// Plain WebGL2, no libraries. Names start with `uv`/`UV_` (shared global scope).

const UV_WINDOWS = { "1D": ["Day", 1], "1W": ["Week", 5], "1M": ["Month", 21], "6M": ["6 months", 126], "1Y": ["Year", 252] };
const UV_WORLDS = { today: "Today", whatif: "What if", value: "Value", risk: "Risk" };
// What can be shocked: biggest move offered, step, starting point, and how to say it.
const UV_SHOCKS = {
  oil: { name: "Oil", max: 50, step: 5, start: 20, noun: "oil" },
  rates: { name: "Rates", max: 1.5, step: 0.1, start: 0.5, noun: "the 10-year yield" },
  chips: { name: "Chips", max: 30, step: 5, start: -10, noun: "chip stocks" },
  market: { name: "Market", max: 30, step: 5, start: -10, noun: "the whole market" },
};
// The four corners of each chart. `at` is the corner; `is` decides who belongs.
const UV_ZONES = {
  value: [
    { id: "cg", name: "Cheap and growing", at: [1, 1], is: (x) => x.cheap >= 0.5 && x.grow >= 0.5, ask: "Is the market missing something, or does it expect the growth to stop?" },
    { id: "pg", name: "Pricey and growing", at: [-1, 1], is: (x) => x.cheap < 0.5 && x.grow >= 0.5, ask: "Good companies with little room for a slip. What growth is already in the price?" },
    { id: "cs", name: "Cheap and slow", at: [1, -1], is: (x) => x.cheap >= 0.5 && x.grow < 0.5, ask: "Cheap for a reason? Look for a cause that could end." },
    { id: "ps", name: "Pricey and slow", at: [-1, -1], is: (x) => x.cheap < 0.5 && x.grow < 0.5, ask: "You pay up without the growth. What else justifies the price?" },
  ],
  risk: [
    { id: "cw", name: "Calm winners", at: [-1, 1], is: (x) => x.vol < 0.5 && x.ex >= 0, ask: "They beat the market without the swings. Are they now expensive?" },
    { id: "ww", name: "Wild winners", at: [1, 1], is: (x) => x.vol >= 0.5 && x.ex >= 0, ask: "They paid off, with a rough ride. Could you have held on?" },
    { id: "cl", name: "Calm laggards", at: [-1, -1], is: (x) => x.vol < 0.5 && x.ex < 0, ask: "Steady but behind. Is a dividend making up the difference?" },
    { id: "wl", name: "Wild laggards", at: [1, -1], is: (x) => x.vol >= 0.5 && x.ex < 0, ask: "All of the risk, none of the reward. What would have to change?" },
  ],
};
const UV_AXES = {
  value: [["Expensive", [-1.24, 0, 0]], ["Cheap", [1.24, 0, 0]], ["Growing faster", [0, 1.24, 0]], ["Growing slower", [0, -1.24, 0]]],
  risk: [["Calm", [-1.24, 0, 0]], ["Wild", [1.24, 0, 0]], ["Beat the market", [0, 1.24, 0]], ["Behind the market", [0, -1.24, 0]]],
};
const Uv = {
  world: "today", over: "1D", driver: "oil", shock: 20, zone: { value: "cg", risk: "cw" }, news: null, ready: false, running: false, stars: [], sel: null, hover: null, sector: null, hits: null,
  yaw: 0.6, pitch: 0.25, dist: 3.4, tx: 0, ty: 0, tz: 0,          // where the camera is
  to: { yaw: 0.6, pitch: 0.25, dist: 3.4, tx: 0, ty: 0, tz: 0 },  // where it's heading
  vx: 0, vy: 0, px: 0, py: 0, mx: 0, my: 0, idle: 0, last: 0, frame: 0, gen: null, shift: 0, rise: 0,
};
const uvEl = (id) => document.getElementById(id);
const uvClamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uvRgb = (hex) => [1, 3, 5].map((i) => parseInt(String(hex).trim().slice(i, i + 2), 16) / 255);

// ---------------- Where the points go ----------------
function uvFib(n) {                       // n points spread evenly over a sphere
  const g = Math.PI * (3 - Math.sqrt(5)), out = [];
  for (let i = 0; i < n; i++) { const y = 1 - ((i + 0.5) / n) * 2, r = Math.sqrt(1 - y * y); out.push([Math.cos(i * g) * r, y, Math.sin(i * g) * r]); }
  return out;
}
const uvDist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const uvNorm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

// Give each sector one connected region holding exactly as many points as it has companies.
function uvRegions(counts) {
  const n = counts.reduce((a, b) => a + b, 0), pts = uvFib(n), k = counts.length;
  let centres = uvFib(k);
  const w = new Array(k).fill(0);
  let own = new Array(n).fill(0);
  for (let it = 0; it < 90; it++) {
    const got = new Array(k).fill(0), sum = centres.map(() => [0, 0, 0]);
    pts.forEach((p, i) => {
      let b = 0, bd = Infinity;
      for (let c = 0; c < k; c++) { const d = uvDist2(p, centres[c]) - w[c]; if (d < bd) { bd = d; b = c; } }
      own[i] = b; got[b]++; for (let a = 0; a < 3; a++) sum[b][a] += p[a];
    });
    for (let c = 0; c < k; c++) { w[c] += ((counts[c] - got[c]) / n) * 1.1; if (it < 45 && got[c]) centres[c] = uvNorm(sum[c]); }
  }
  // Settle the last few by passing points to whichever short region is nearest.
  const got = counts.map((_, c) => own.filter((o) => o === c).length);
  for (let guard = 0; guard < n; guard++) {
    if (got.every((g, i) => g <= counts[i])) break;
    let best = null;
    pts.forEach((p, i) => { if (got[own[i]] > counts[own[i]]) for (let c = 0; c < k; c++) if (got[c] < counts[c]) { const d = uvDist2(p, centres[c]) - uvDist2(p, centres[own[i]]); if (!best || d < best[0]) best = [d, i, c]; } });
    if (!best) break;
    got[own[best[1]]]--; got[best[2]]++; own[best[1]] = best[2];
  }
  return { pts, own, centres, w };
}
// How far inside sector s a direction is (0 = on the line, negative = outside), and the
// way back in from whichever neighbour is nearest. Borders are flat cuts through the sphere.
function uvInside(d, s, R) {
  const a = R.centres[s]; let m = Infinity, n = null;
  R.centres.forEach((b, o) => {
    if (o === s) return;
    const l = Math.sqrt(uvDist2(a, b)), v = [0, 1, 2].map((k) => (a[k] - b[k]) / l), q = v[0] * d[0] + v[1] * d[1] + v[2] * d[2] + (R.w[s] - R.w[o]) / (2 * l);
    if (q < m) { m = q; n = v; }
  });
  return [m, n];
}
const uvSectorAt = (d, R) => R.centres.reduce((b, c, i) => { const v = 2 * (c[0] * d[0] + c[1] * d[1] + c[2] * d[2]) + R.w[i]; return v > b[0] ? [v, i] : b; }, [-Infinity, 0])[1];
// Keep every company inside its own sector, off its neighbours, and clear of the sector's name.
function uvSettle(stars, R, spots) {
  for (let it = 0; it < 70; it++) {
    for (let i = 0; i < stars.length; i++) for (let j = i + 1; j < stars.length; j++) {
      const a = stars[i], b = stars[j]; if (a.sector !== b.sector) continue;
      const need = a.size + b.size + 0.016, d2 = uvDist2(a.dir, b.dir); if (d2 >= need * need) continue;
      const d = Math.sqrt(d2) || 1e-4, push = (need - d) / d, ma = b.size / (a.size + b.size);
      for (let k = 0; k < 3; k++) { const q = (b.dir[k] - a.dir[k]) * push; a.dir[k] -= q * ma; b.dir[k] += q * (1 - ma); }
    }
    stars.forEach((x) => {
      const L = spots && spots[x.sector];
      if (L) {
        const dx = uvDot(x.dir, L.side), dy = uvDot(x.dir, L.up) - uvDot(L.dir, L.up), w = L.w + x.size, h = L.h + x.size, r = Math.hypot(dx / w, dy / h);
        if (r < 1 && uvDot(x.dir, L.dir) > 0) { const k = (1 - r) * 0.5, sy = dy > 0 && r > 0.5 ? 1 : -1; for (let a = 0; a < 3; a++) x.dir[a] += L.side[a] * dx * k + L.up[a] * sy * h * k; }
      }
      for (let n = 0; n < 2; n++) { const [m, v] = uvInside(x.dir, x.sector, R), need = x.size + 0.02; if (m < need) for (let a = 0; a < 3; a++) x.dir[a] += v[a] * (need - m); }
      x.dir = uvNorm(x.dir);
    });
  }
}
const uvDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Where a sector's name sits: as high in its region as it fits.
function uvNameSpot(s, R, w, h) {
  const c = R.centres[s], up = uvNorm([0, 1, 0].map((v, k) => v - c[1] * c[k])), side = [up[1] * c[2] - up[2] * c[1], up[2] * c[0] - up[0] * c[2], up[0] * c[1] - up[1] * c[0]];
  let best = c;
  for (let t = 0; t < 0.46; t += 0.02) {
    const d = c.map((v, k) => v * Math.cos(t) + up[k] * Math.sin(t)), ok = [-1, 1].every((q) => uvInside(uvNorm(d.map((v, k) => v + side[k] * w * q + up[k] * h)), s, R)[0] > 0.015);
    if (ok) best = d;
  }
  return { dir: best, up, side, w, h };
}

// Percentile 0-1 of each value among the rest (null stays null).
function uvRanks(vals, flip) {
  const s = vals.filter((v) => v != null).sort((a, b) => a - b), at = new Map();
  s.forEach((v, i) => { if (!at.has(v)) at.set(v, i); });
  return vals.map((v) => { if (v == null || s.length < 2) return null; const p = at.get(v) / (s.length - 1); return flip ? 1 - p : p; });
}
const uvMean = (l) => { const v = l.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

function uvBuild() {
  const rows = State.base.rows.filter((r) => r.market_cap > 0), groups = {};
  rows.forEach((r) => (groups[r.sector] ||= []).push(r));
  const spy = (State.base.meta.benchmark_returns || {})["1Y"] || 0;
  const names = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
  const R = uvRegions(names.map((n) => groups[n].length)), { pts, own, centres } = R;
  const top = Math.max(...rows.map((r) => r.market_cap));
  const f = (k) => rows.map((r) => (r.f ? r.f[k] : null));
  const pe = uvRanks(f("fpe"), 1), ev = uvRanks(f("ev_ebitda"), 1), rg = uvRanks(f("rev_growth")), eg = uvRanks(f("eps_growth"));
  const roe = uvRanks(f("roe")), om = uvRanks(f("op_margin")), vol = uvRanks(rows.map((r) => r.volatility));
  const idx = new Map(rows.map((r, i) => [r, i])), stars = [];
  names.forEach((name, s) => {
    const slots = pts.filter((_, i) => own[i] === s).sort((a, b) => uvDist2(a, centres[s]) - uvDist2(b, centres[s]));
    groups[name].sort((a, b) => b.market_cap - a.market_cap).forEach((r, j) => {
      const i = idx.get(r), share = Math.sqrt(r.market_cap / top);
      const cheap = uvMean([pe[i], ev[i]]), grow = uvMean([rg[i], eg[i]]), prof = uvMean([roe[i], om[i]]);
      const deep = (((i * 0.618) % 1) - 0.5) * 0.5;        // a little depth, so flat charts still have parallax
      const ex = r.returns["1Y"] == null ? null : r.returns["1Y"] - spy;
      stars.push({ r, sector: s, size: 0.013 + 0.082 * share, dir: slots[j].slice(), cheap, grow, prof, vol: vol[i], ex, wait: 0,
        value: cheap == null || grow == null ? null : [(cheap - 0.5) * 2.3, (grow - 0.5) * 2.1, deep],
        risk: vol[i] == null || ex == null ? null : [(vol[i] - 0.5) * 2.3, uvLift(ex, 0.5) * 1.02, deep],
        p: [0, 0, 0], v: [0, 0, 0], goal: [0, 0, 0], c: [0.5, 0.5, 0.5], cg: [0.5, 0.5, 0.5], a: 1, ag: 1, sx: 0, sy: 0, sr: 0, depth: 0 });
    });
  });
  const spots = names.map((n, s) => uvNameSpot(s, R, 0.15, / /.test(uvShortName(n)) ? 0.1 : 0.075));
  uvSettle(stars, R, spots);
  Uv.map = R; Uv.sectors = names.map((name, s) => ({ name, dir: centres[s], spot: spots[s].dir, c: [0.5, 0.5, 0.5], cg: [0.5, 0.5, 0.5], lit: 0, t: 0 }));
  // First time in, the points fly in from deep space and settle.
  const old = new Map(Uv.stars.map((x) => [x.r.ticker, x]));
  stars.forEach((x) => { const o = old.get(x.r.ticker); if (o) { x.p = o.p; x.c = o.c; } else if (!fxCalm()) { const k = 4 + Math.random() * 5; x.p = uvNorm([0, 1, 2].map(() => Math.random() - 0.5)).map((v) => v * k); } });
  Uv.stars = stars; Uv.gen = State.base.meta.generated_at;
  uvPaint(); uvPlace();
  if (!Uv.faced) { Uv.faced = true; if (uvRound()) { const d = stars.reduce((a, x) => (x.size > a.size ? x : a)).dir; uvFace(d, Uv.to.dist); Uv.to.yaw += 0.35; Uv.to.pitch = uvClamp(Uv.to.pitch, -0.35, 0.45); Uv.yaw = Uv.to.yaw - (fxCalm() ? 0 : 1.6); } }
}

// Return -> height, gently capped so one wild stock doesn't leave the picture.
const uvLift = (v, full) => (v == null ? 0 : Math.tanh((v / full) * 1.1));
const uvRound = () => Uv.world === "today" || Uv.world === "whatif";
// How unusual a move is for this stock: 1 = an ordinary day (or week, or year) for it.
function uvOdd(r, w = Uv.over) {
  const v = r.returns[w];
  return v == null || !r.volatility ? null : v / ((r.volatility / Math.sqrt(252)) * Math.sqrt(UV_WINDOWS[w][1]));
}
// What a shock has tended to mean for a stock; null when there is no clear link.
function uvEffect(r, d = Uv.driver, amount = Uv.shock) {
  const b = (r.s || {})[d];
  return b == null ? null : b * (d === "rates" ? amount : amount / 100);
}
function uvPlace(wave) {
  Uv.stars.forEach((x) => {
    const flat = !uvRound() && x[Uv.world];
    if (flat) x.goal = flat;
    else if (!uvRound()) x.goal = [x.dir[0] * 3, -2, x.dir[2] * 3];
    else x.goal = x.dir;                                   // exactly on the glass, so it can't drift over a line
    // A change of view ripples outwards from the front instead of snapping.
    x.wait = wave && !fxCalm() ? 0.34 * (0.5 - x.dir[2] * Math.cos(Uv.yaw) * 0.5 - x.dir[0] * Math.sin(Uv.yaw) * 0.5) : 0;
    if (fxCalm()) { x.p = x.goal.slice(); x.v = [0, 0, 0]; }
  });
  uvDim();
}
function uvPaint() {
  const pal = palette();
  Uv.col = { up: uvRgb(pal.up), down: uvRgb(pal.down), mid: uvRgb(pal.muted), accent: uvRgb(pal.accent), text: uvRgb(pal.text), muted: uvRgb(pal.muted) };
  Uv.light = document.documentElement.dataset.theme === "light" ? 1 : 0;
  Uv.stars.forEach((x) => {
    let t = 0;                                             // -1 .. 1, red to green
    if (Uv.world === "today") t = (uvOdd(x.r) || 0) / 2.2;
    else if (Uv.world === "whatif") t = (uvEffect(x.r) || 0) / 0.06;
    else if (Uv.world === "value") t = ((x.prof ?? 0.5) - 0.5) * 2;
    else t = (x.ex || 0) / 0.4;
    x.loud = Math.min(1, Math.abs(t));
    const k = x.loud ** 1.1, c = t >= 0 ? Uv.col.up : Uv.col.down;
    x.cg = Uv.col.mid.map((m, n) => m + (c[n] - m) * k);
  });
  // Each pane takes the colour of its typical company.
  (Uv.sectors || []).forEach((s, i) => {
    const all = Uv.stars.filter((x) => x.sector === i), v = Uv.world === "whatif" ? all.map((x) => uvEffect(x.r) || 0) : all.map((x) => x.r.returns[Uv.over]).filter((q) => q != null);
    s.val = v.length ? median(v) : null;
    const full = Uv.world === "whatif" ? 0.05 : 0.016 * Math.sqrt(UV_WINDOWS[Uv.over][1]), t = uvClamp((s.val || 0) / full, -1, 1), c = t >= 0 ? Uv.col.up : Uv.col.down;
    s.cg = Uv.col.accent.map((m, n) => m + (c[n] - m) * Math.min(1, Math.abs(t) * 1.6)); s.tg = Math.abs(t); s.html = null;
  });
}
// Everyday names, short enough to sit on the globe.
const uvShortName = (n) => ({ "Information Technology": "Technology", "Communication Services": "Communication" }[n] || n);
// Fade everything outside the chosen sector, or outside a highlighted set.
function uvDim() {
  const zone = UV_ZONES[Uv.world] && UV_ZONES[Uv.world].find((z) => z.id === Uv.zone[Uv.world]);
  Uv.stars.forEach((x) => {
    if (!uvRound() && !x[Uv.world]) { x.ag = 0; return; }
    if (Uv.sector != null && uvRound()) { x.ag = x.sector === Uv.sector ? (Uv.world === "whatif" && uvEffect(x.r) == null ? 0.4 : 1) : 0.1; return; }
    if (zone) { x.ag = zone.is(x) ? 1 : 0.16; return; }
    // Ordinary days recede, so what is left standing out is worth a look.
    x.ag = Uv.world === "whatif" ? (uvEffect(x.r) == null ? 0.13 : 0.45 + 0.55 * x.loud) : 0.5 + 0.5 * Math.min(1, x.loud * 1.4);
  });
  Uv.idle = Math.min(Uv.idle, 1);
}

// ---------------- Drawing ----------------
const UV_STAR_VS = `#version 300 es
in vec2 q; in vec4 pos; in vec4 col; in float mark; uniform mat4 V; uniform vec2 P; uniform vec2 shift;
out vec2 uv; out vec4 c; out float m; out vec3 vp;
void main(){ vec4 e=V*vec4(pos.xyz,1.); e.xy+=q*pos.w*2.6; vp=e.xyz; uv=q*2.6; c=col; m=mark; gl_Position=vec4(e.x*P.x+shift.x*-e.z,e.y*P.y+shift.y*-e.z,-e.z-.2,-e.z); }`;
const UV_STAR_FS = `#version 300 es
precision highp float; in vec2 uv; in vec4 c; in float m; uniform float light; uniform vec3 ink; out vec4 o;
void main(){ float r=length(uv), w=fwidth(r); float body=1.-smoothstep(1.-w*1.5,1.,r);
  vec3 n=vec3(uv,sqrt(max(0.,1.-r*r))); float d=max(0.,dot(n,normalize(vec3(-.45,.65,.7))));
  vec3 s=c.rgb*(mix(.34,.8,light)+mix(.74,.42,light)*d)+vec3(1.)*(pow(d,60.)*.55+pow(d,9.)*.1); s+=mix(c.rgb,vec3(1.),.25)*pow(1.-n.z,3.5)*.55;
  float halo=pow(max(0.,1.-r/2.6),2.8)*mix(.42,.14,light)*c.a*c.a;
  float ring=m*(1.-smoothstep(w*.8,w*1.8,abs(r-1.16-w*3.)))*.9;
  float a=max(body,halo*(1.-body)); vec3 rgb=mix(c.rgb,s,body)*a; rgb=mix(rgb,ink,ring); a=max(a,ring);
  o=vec4(rgb,a)*c.a; }`;
// The globe: a ball of dark glass cut into one pane per sector. Everything is worked out
// per pixel from where the eye's ray meets the sphere, so the lines stay sharp at any zoom.
const UV_BALL_FS = `#version 300 es
precision highp float; in vec3 vp; in vec4 c; uniform mat4 V; uniform float light; uniform vec3 ink; uniform vec4 C[16]; uniform vec4 T[16]; uniform float L[16]; uniform int count; out vec4 o;
int own; float edge(vec3 N){ float b=-9.; own=0; for(int i=0;i<count;i++){ float s=2.*dot(N,C[i].xyz)+C[i].w; if(s>b){b=s;own=i;} }
  float sum=0.; for(int i=0;i<count;i++){ if(i==own) continue; float m=(b-2.*dot(N,C[i].xyz)-C[i].w)/(2.*length(C[own].xyz-C[i].xyz)); sum+=exp(-m/.01); } return -.01*log(max(sum,1e-30)); }
void main(){ vec3 d=normalize(vp), O=V[3].xyz; float tc=dot(O,d), r=length(O-d*tc), w=fwidth(r), body=1.-smoothstep(1.-w*1.5,1.,r), z=sqrt(max(0.,1.-r*r));
  mat3 B=transpose(mat3(V)); vec3 Nv=d*(tc-z)-O; vec3 N=B*Nv; vec2 h=normalize(Nv.xy+1e-5);
  float side=.14+.86*smoothstep(-.35,1.,dot(h,normalize(vec2(-.62,.7))));
  float far=edge(B*(d*(tc+z)-O)); vec3 gx=dFdx(N), gy=dFdy(N); float ef=edge(N), fw=max(sqrt(max(dot(gx,gx),dot(gy,gy)))*1.1,1e-5); int me=own; vec4 t=T[me]; float lit=L[me], on=max(0.,lit), off=max(0.,-lit);
  fw=min(fw,.03); float line=1.-smoothstep(fw*.55,fw*1.7,ef); float seam=exp(-max(ef,0.)/.05), bevel=exp(-max(ef,0.)/.016);
  float rim=pow(1.-z,2.8), sun=max(0.,dot(Nv,normalize(vec3(-.55,.68,.5)))), facing=smoothstep(.06,.5,z);
  vec3 pane=ink*(1.-.14*light)+t.rgb*(mix(.055,.11,light)+.13*t.a+.2*on)*(.45+.9*sun)*(1.-.88*off);
  pane+=t.rgb*(seam*(.10+.4*on)+bevel*(.16+.3*on))*facing*(.5+.7*sun)*(1.-.9*off)*mix(1.,.45,light);
  pane+=vec3(1.)*pow(sun,22.)*mix(.07,.25,light)*(1.-line);
  pane+=c.rgb*1.05*rim*side*mix(1.,.5,light);
  float glass=body*mix(.74,.8,light); vec3 rgb=pane*glass;
  vec3 lc=mix(mix(c.rgb,vec3(1.),.45),mix(c.rgb,vec3(.1,.14,.25),.35),light); float la=line*body*facing*min(1.,.5+.5*on)*(1.-.7*off)*(.6+.5*sun);
  float fl=(1.-smoothstep(.004,.014,far))*body*.05*facing*(1.-light);
  rgb+=c.rgb*fl; rgb=mix(rgb,lc,la); float a=max(glass,la);
  float glow=pow(max(0.,1.-max(0.,r-1.)/1.5),11.)*(1.-body)*mix(.46,.2,light)*side;
  o=vec4(rgb+mix(c.rgb,vec3(1.),.2)*glow,a+glow*.6)*c.a; }`;
const UV_DOT_VS = `#version 300 es
in vec3 pos; in float s; uniform mat4 V; uniform vec2 P; uniform vec2 shift; uniform float px; uniform float back; uniform float t; out float f; out float seed;
void main(){ vec4 e=V*vec4(pos,1.); f=back>.5?1.:smoothstep(-.25,.35,dot(normalize(mat3(V)*pos),normalize(-e.xyz))); seed=.65+.35*sin(t*(.4+s)+s*40.);
  gl_Position=vec4(e.x*P.x+shift.x*-e.z,e.y*P.y+shift.y*-e.z,-e.z-.2,-e.z); gl_PointSize=max(1.,px*(.6+s)*(back>.5?9.:3.4)/-e.z); }`;
const UV_DOT_FS = `#version 300 es
precision highp float; in float f; in float seed; uniform vec4 tint; out vec4 o;
void main(){ float r=length(gl_PointCoord-.5)*2.; float a=(1.-smoothstep(.5,1.,r))*f*seed*tint.a; o=vec4(tint.rgb*a,a); }`;
const UV_LINE_VS = `#version 300 es
in vec3 pos; uniform mat4 V; uniform vec2 P; uniform vec2 shift; void main(){ vec4 e=V*vec4(pos,1.); gl_Position=vec4(e.x*P.x+shift.x*-e.z,e.y*P.y+shift.y*-e.z,-e.z-.2,-e.z); }`;
const UV_LINE_FS = `#version 300 es
precision highp float; uniform vec4 tint; out vec4 o; void main(){ o=vec4(tint.rgb*tint.a,tint.a); }`;

function uvProgram(gl, vs, fs, attrs) {
  const p = gl.createProgram();
  [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([t, src]) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); });
  attrs.forEach((n, i) => gl.bindAttribLocation(p, i, n));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
  return { p, u };
}
function uvSetup() {
  const cv = uvEl("uvCanvas"), gl = cv.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "high-performance" });
  if (!gl) return false;
  const A = ["q", "pos", "col", "mark"], B = ["pos", "s"];
  const G = (Uv.g = { gl, star: uvProgram(gl, UV_STAR_VS, UV_STAR_FS, A), ball: uvProgram(gl, UV_STAR_VS, UV_BALL_FS, A), dot: uvProgram(gl, UV_DOT_VS, UV_DOT_FS, B), line: uvProgram(gl, UV_LINE_VS, UV_LINE_FS, ["pos"]) });
  const buf = (data, usage) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW); return b; };
  G.vao = gl.createVertexArray(); gl.bindVertexArray(G.vao);
  buf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  G.data = new Float32Array(9 * 600); G.inst = buf(G.data, gl.DYNAMIC_DRAW);
  [[1, 4, 0], [2, 4, 16], [3, 1, 32]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 36, o); gl.vertexAttribDivisor(l, 1); });
  const cloud = (pts) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); buf(new Float32Array(pts.flat())); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12); return { v, n: pts.length }; };
  const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  G.sky = cloud(Array.from({ length: 900 }, () => { const d = uvNorm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]), k = 7 + rnd() * 9; return [d[0] * k, d[1] * k, d[2] * k, rnd()]; }));
  const lines = (segs) => cloud(segs.map((p) => [...p, 0]));
  G.cross = lines([[-1.15, 0, 0], [1.15, 0, 0], [0, -1.05, 0], [0, 1.05, 0]]);
  gl.bindVertexArray(null);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST);
  cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); Uv.running = false; Uv.g = null; });
  cv.addEventListener("webglcontextrestored", () => { if (uvSetup()) uvStart(); });
  Uv.ball = Uv.flat = 0;
  return true;
}

// Column-major view matrix looking at the target from (yaw, pitch, dist).
function uvView(yaw, pitch) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const r = [cy, 0, -sy], u = [-sy * sp, cp, -cy * sp], f = [sy * cp, sp, cy * cp], t = [Uv.tx, Uv.ty, Uv.tz];
  const d = (a) => -(a[0] * t[0] + a[1] * t[1] + a[2] * t[2]);
  return [r[0], u[0], f[0], 0, r[1], u[1], f[1], 0, r[2], u[2], f[2], 0, d(r), d(u), d(f) - Uv.dist, 1];
}

function uvFrame(now) {
  if (!Uv.running) return;
  requestAnimationFrame(uvFrame);
  const { gl, star, ball, dot, line, data } = Uv.g, cv = gl.canvas, calm = fxCalm();
  const dt = Math.min(0.05, (now - Uv.last) / 1000 || 0.016); Uv.last = now; Uv.idle += dt; Uv.frame++;
  const ease = (rate) => 1 - Math.exp(-dt * rate), T = Uv.to;

  // Camera: inertia from dragging, a slow drift when left alone, and a lean towards the pointer.
  if (!Uv.drag) { T.yaw += Uv.vx * dt; T.pitch += Uv.vy * dt; const k = Math.exp(-dt * 2.6); Uv.vx *= k; Uv.vy *= k; }
  if (!calm && uvRound() && Uv.idle > 3 && !Uv.sel && Uv.sector == null) T.yaw += dt * 0.055 * Math.min(1, (Uv.idle - 3) / 2);
  T.pitch = uvClamp(T.pitch, -1.35, 1.35);
  const k = calm ? 1 : ease(Uv.drag ? 18 : 4.2);
  for (const n of ["yaw", "pitch", "dist", "tx", "ty", "tz"]) Uv[n] += (T[n] - Uv[n]) * k;
  Uv.mx += (Uv.px - Uv.mx) * ease(3.5); Uv.my += (Uv.py - Uv.my) * ease(3.5);
  const lean = calm ? 0 : 0.11, V = uvView(Uv.yaw + Uv.mx * lean, Uv.pitch - Uv.my * lean);

  Uv.V = V;
  const W = cv.width, H = cv.height, fl = 1.9, P = Uv.P = W > H ? [fl * H / W, fl] : [fl * 1.12, fl * 1.12 * W / H];
  const wide = innerWidth > 820;                          // make room for the words, or for the open card
  Uv.shift += ((wide ? (Uv.sel && innerWidth > 1180 ? -0.06 : innerWidth > 1180 ? 0 : Uv.sel ? -0.2 : 0.16) : 0) - Uv.shift) * (calm ? 1 : ease(4));
  Uv.rise += ((wide ? 0 : Uv.sel ? 0.47 : -0.02) - Uv.rise) * (calm ? 1 : ease(4));
  Uv.ball += ((uvRound() ? 1 : 0) - Uv.ball) * (calm ? 1 : ease(3)); Uv.flat = 1 - Uv.ball;

  // Points: springs, each a touch different so a world assembles rather than snaps.
  const S = Uv.stars, ck = calm ? 1 : ease(5);
  for (let i = 0; i < S.length; i++) {
    const x = S[i], stiff = 16 + (i % 13) * 1.5, damp = 2 * Math.sqrt(stiff) * 0.86;
    if (x.wait > 0) { x.wait -= dt; if (x.wait <= 0 && uvRound()) for (let a = 0; a < 3; a++) x.v[a] += x.dir[a] * 0.8; }
    else if (!calm) for (let a = 0; a < 3; a++) { x.v[a] += ((x.goal[a] - x.p[a]) * stiff - x.v[a] * damp) * dt; x.p[a] += x.v[a] * dt; }
    for (let a = 0; a < 3; a++) x.c[a] += (x.cg[a] - x.c[a]) * ck;
    x.a += (x.ag - x.a) * ck;
    const [X, Y, Z] = x.p, ez = V[2] * X + V[6] * Y + V[10] * Z + V[14];
    x.depth = ez;
    const grow = x === Uv.hover || x === Uv.sel || x === Uv.point ? 1.35 : 1; x.big = (x.big || 1) + (grow - (x.big || 1)) * ease(12);
    if (ez < -0.05) {
      x.sx = (((V[0] * X + V[4] * Y + V[8] * Z + V[12]) * P[0]) / -ez + Uv.shift + 1) / 2 * W;
      x.sy = (1 - ((V[1] * X + V[5] * Y + V[9] * Z + V[13]) * P[1]) / -ez - Uv.rise) / 2 * H;
      x.sr = ((x.size * x.big * P[1]) / -ez) * H / 2;
    } else x.sr = 0;
  }
  // How far round the far side a point is: those are seen through the glass.
  const order = S.slice().sort((a, b) => a.depth - b.depth), mid = V[14];
  let cut = 0;
  order.forEach((x, i) => {
    const o = i * 9, far = x.depth < mid - 0.1;
    if (far) cut = i + 1;
    data[o] = x.p[0]; data[o + 1] = x.p[1]; data[o + 2] = x.p[2]; data[o + 3] = x.size * x.big;
    data[o + 4] = x.c[0]; data[o + 5] = x.c[1]; data[o + 6] = x.c[2]; data[o + 7] = x.a * (1 - Uv.ball * 0.8 * uvClamp((mid + 0.06 - x.depth) / 0.3, 0, 1));
    data[o + 8] = x === Uv.sel || x === Uv.point || isWatched(x.r.ticker) ? 1 : 0;
  });
  const n = order.length; data.set([0, 0, 0, 1, ...Uv.col.accent, Uv.ball, 0], n * 9);

  gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  const use = (x) => { gl.useProgram(x.p); gl.uniformMatrix4fv(x.u.V, false, V); gl.uniform2fv(x.u.P, P); gl.uniform2f(x.u.shift, Uv.shift, Uv.rise); };
  const px = H / 900;
  const dots = (c, tint, back) => { if (tint[3] < 0.01) return; use(dot); gl.uniform1f(dot.u.px, px * (back ? 2 : 2.1)); gl.uniform1f(dot.u.back, back ? 1 : 0); gl.uniform1f(dot.u.t, calm ? 0 : now / 1000); gl.uniform4fv(dot.u.tint, tint); gl.bindVertexArray(c.v); gl.drawArrays(gl.POINTS, 0, c.n); };
  const wire = (c, a) => { if (a < 0.01) return; use(line); gl.uniform4fv(line.u.tint, [...Uv.col.muted, a]); gl.bindVertexArray(c.v); gl.drawArrays(gl.LINES, 0, c.n); };
  dots(Uv.g.sky, [...Uv.col.text, Uv.light ? 0.16 : 0.5], true);
  wire(Uv.g.cross, Math.max(0, Uv.flat * 1.4 - 0.4) * 0.5);
  gl.bindBuffer(gl.ARRAY_BUFFER, Uv.g.inst); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, (n + 1) * 9);
  const draw = (prog, from, count) => {
    if (!count) return;
    use(prog); gl.uniform1f(prog.u.light, Uv.light); gl.uniform3fv(prog.u.ink, prog === ball ? Uv.ground : Uv.col.text);
    gl.bindVertexArray(Uv.g.vao); gl.bindBuffer(gl.ARRAY_BUFFER, Uv.g.inst);
    [[1, 4, 0], [2, 4, 16], [3, 1, 32]].forEach(([l, s, o]) => gl.vertexAttribPointer(l, s, gl.FLOAT, false, 36, from * 36 + o));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  };
  draw(star, 0, cut);
  if (Uv.ball > 0.01) { uvPanes(use, ball, ck); draw(ball, n, 1); }
  draw(star, cut, n - cut);
  uvLabels(V, P, W, H);
  if (Uv.frame % 3 === 0) uvHover();
}

// Hand the sector map, colours and highlights to the globe's shader.
function uvPanes(use, ball, ck) {
  const { gl } = Uv.g, S = Uv.sectors, C = new Float32Array(64), T = new Float32Array(64), L = new Float32Array(16), mine = Uv.sel ? Uv.sel.sector : Uv.sector;
  S.slice(0, 16).forEach((s, i) => {
    s.lit += ((mine === i ? 1 : mine != null ? (Uv.sel ? -0.35 : -1) : Uv.hot === i ? 0.8 : 0) - s.lit) * ck; s.t += ((s.tg || 0) - s.t) * ck;
    for (let a = 0; a < 3; a++) s.c[a] += (s.cg[a] - s.c[a]) * ck;
    C.set([...Uv.map.centres[i], Uv.map.w[i]], i * 4); T.set([...s.c, s.t], i * 4); L[i] = s.lit;
  });
  use(ball); gl.uniform4fv(ball.u["C[0]"], C); gl.uniform4fv(ball.u["T[0]"], T); gl.uniform1fv(ball.u["L[0]"], L); gl.uniform1i(ball.u.count, Math.min(16, S.length));
}
// Which sector is under a point on the screen? null when it misses the globe.
function uvGround(x, y) {
  if (!uvRound() || !Uv.V) return null;
  const V = Uv.V, r = Uv.ratio, W = Uv.g.gl.canvas.width / r, H = Uv.g.gl.canvas.height / r;
  const d = uvNorm([((x / W) * 2 - 1 - Uv.shift) / Uv.P[0], (1 - (y / H) * 2 - Uv.rise) / Uv.P[1], -1]), O = [V[12], V[13], V[14]], tc = uvDot(O, d), h = 1 - (uvDot(O, O) - tc * tc);
  if (h < 0) return null;
  const q = d.map((v, k) => v * (tc - Math.sqrt(h)) - O[k]);
  return uvSectorAt([0, 1, 2].map((k) => V[k * 4] * q[0] + V[k * 4 + 1] * q[1] + V[k * 4 + 2] * q[2]), Uv.map);
}

// ---------------- Labels (HTML over the canvas, a fixed pool) ----------------
function uvLabels(V, P, W, H) {
  const r = Uv.ratio, mid = V[14], box = uvEl("uvLabels");
  if (!Uv.tags) { Uv.tags = Array.from({ length: 46 }, () => { const s = document.createElement("span"); s.className = "uv-tag"; box.appendChild(s); return { s, t: null }; }); Uv.secTags = []; }
  if (Uv.frame % 8 === 1) {
    const hide = uvRound() ? mid + 0.28 : -99, used = [];
    const want = Uv.stars.filter((x) => x.a > 0.42 && x.sr / r > 11.5 && x.depth > hide && x.sx > 0 && x.sx < W && x.sy > 0 && x.sy < H).sort((a, b) => b.sr - a.sr);
    for (const x of want) { if (used.length >= Uv.tags.length) break; if (!used.some((u) => Math.hypot(u.sx - x.sx, u.sy - x.sy) < (u.sr + x.sr) * 0.72)) used.push(x); }
    const have = new Set(used), free = [];
    Uv.tags.forEach((t) => { if (t.x && have.has(t.x)) have.delete(t.x); else free.push(t); });
    have.forEach((x) => { const t = free.pop(); if (t) { t.x = x; t.s.textContent = x.r.ticker; } });
    free.forEach((t) => { t.x = null; });
  }
  Uv.tags.forEach((t) => {
    const on = t.x && t.x.sr / r > 9;
    if (t.on !== on) { t.on = on; t.s.style.opacity = on ? 1 : 0; }
    if (!on) return;
    const size = uvClamp((t.x.sr / r) * 1.25 / Math.max(2.4, t.x.r.ticker.length * 0.62), 7.5, 44);
    t.s.style.transform = `translate3d(${(t.x.sx / r).toFixed(1)}px,${(t.x.sy / r).toFixed(1)}px,0) translate(-50%,-50%) scale(${(size / 20).toFixed(3)})`;
  });
  if (Uv.secFor !== Uv.sectors) {
    Uv.secFor = Uv.sectors; Uv.secTags.forEach((b) => b.remove());
    Uv.secTags = Uv.sectors.map((s, i) => { const b = document.createElement("button"); b.className = "uv-sec"; b.setAttribute("aria-label", s.name); b.onmouseenter = () => { Uv.tagHot = i; }; b.onmouseleave = () => { Uv.tagHot = null; }; b.onclick = () => uvSector(i); box.appendChild(b); return b; });
  }
  Uv.sectors.forEach((s, i) => {
    const d = s.spot, ez = V[2] * d[0] + V[6] * d[1] + V[10] * d[2] + V[14], b = Uv.secTags[i];
    if (s.html == null) { s.html = `${esc(uvShortName(s.name))}${s.val == null ? "" : Uv.world === "whatif" && Math.abs(s.val) < 0.0005 ? '<i class="flat">little link</i>' : `<i class="${s.val >= 0 ? "ret-up" : "ret-down"}">${uvPc(s.val)}</i>`}`; b.innerHTML = s.html; }
    const face = uvClamp((ez - mid - (innerWidth > 820 ? 0.46 : 0.5)) / 0.12, 0, 1) * (Uv.sector == null || Uv.sector === i ? 1 : 0.4) * (Uv.sel ? 0 : 1) * uvClamp(Uv.ball * 2 - 1, 0, 1), show = face > 0.02;
    b.style.opacity = face.toFixed(2); b.classList.toggle("hot", Uv.hot === i || Uv.sector === i);
    if (b.dataset.on !== String(show)) { b.dataset.on = show; b.style.pointerEvents = show ? "auto" : "none"; b.tabIndex = show ? 0 : -1; }
    if (show) b.style.transform = `translate3d(${((((V[0] * d[0] + V[4] * d[1] + V[8] * d[2] + V[12]) * P[0]) / -ez + Uv.shift + 1) / 2 * W / r).toFixed(1)}px,${((1 - ((V[1] * d[0] + V[5] * d[1] + V[9] * d[2] + V[13]) * P[1]) / -ez - Uv.rise) / 2 * H / r).toFixed(1)}px,0) translate(-50%,-50%)`;
  });
  // Chart words: corner zones you can press, and what each direction means.
  if (Uv.zonesFor !== Uv.world) {
    Uv.zonesFor = Uv.world; (Uv.zoneTags || []).forEach((t) => t.el.remove()); Uv.zoneTags = [];
    (UV_ZONES[Uv.world] || []).forEach((z) => {
      const b = document.createElement("button"); b.className = "uv-zone"; b.dataset.zone = z.id;
      b.innerHTML = `<b>${z.name}</b><span>${Uv.stars.filter((x) => x[Uv.world] && z.is(x)).length} companies</span>`;
      b.onclick = () => uvZone(z.id); box.appendChild(b); Uv.zoneTags.push({ el: b, at: [z.at[0] * 0.66, z.at[1] * 1.0, 0], z });
    });
    (UV_AXES[Uv.world] || []).forEach(([t, at]) => { const e = document.createElement("span"); e.className = "uv-axis"; e.textContent = t; box.appendChild(e); Uv.zoneTags.push({ el: e, at }); });
    uvZoneMarks();
  }
  const seen = uvRound() ? 0 : uvClamp(Uv.flat * 2 - 1, 0, 1) * (Uv.sel ? 0.35 : 1);
  (Uv.zoneTags || []).forEach((t) => {
    const d = t.at, ez = V[2] * d[0] + V[6] * d[1] + V[10] * d[2] + V[14];
    t.el.style.opacity = seen;
    t.el.style.transform = `translate3d(${((((V[0] * d[0] + V[4] * d[1] + V[8] * d[2] + V[12]) * P[0]) / -ez + Uv.shift + 1) / 2 * W / r).toFixed(1)}px,${((1 - ((V[1] * d[0] + V[5] * d[1] + V[9] * d[2] + V[13]) * P[1]) / -ez - Uv.rise) / 2 * H / r).toFixed(1)}px,0) translate(-50%,-50%)`;
  });
}

// ---------------- Pointing and choosing ----------------
function uvPick(x, y, slack = 5) {
  const r = Uv.ratio, back = uvRound() ? -Uv.dist + 0.05 : -99;
  let best = null, score = Infinity;
  Uv.stars.forEach((s) => {
    if (s.a < 0.1 || s.depth < back || !s.sr) return;
    const d = Math.hypot(s.sx / r - x, s.sy / r - y), rad = Math.max(s.sr / r, 4) + slack;
    if (d < rad && d / rad - s.depth * 0.001 < score) { score = d / rad - s.depth * 0.001; best = s; }
  });
  return best;
}
function uvHover() {
  const tip = uvEl("uvTip");
  const x = Uv.at && !Uv.drag ? uvPick(...Uv.at) : null, hot = Uv.tagHot ?? (x && uvRound() ? x.sector : Uv.at && !Uv.drag ? uvGround(...Uv.at) : null);
  if (hot !== Uv.hot) { Uv.hot = hot; if (!x) uvEl("uvCanvas").style.cursor = hot == null ? "" : "pointer"; }
  if (x !== Uv.hover) {
    Uv.hover = x; uvEl("uvCanvas").style.cursor = x || hot != null ? "pointer" : "";
    if (x) tip.innerHTML = `<b>${esc(companyName(x.r))}</b><span>${uvWhy(x)}</span><em>${esc(x.r.sector)}</em>`;
    tip.classList.toggle("on", !!x && x !== Uv.sel);
  }
  if (x) { const r = Uv.ratio; tip.style.transform = `translate3d(${(x.sx / r).toFixed(1)}px,${(x.sy / r - x.sr / r - 14).toFixed(1)}px,0) translate(-50%,-100%)`; }
}
const uvSpan = (w) => ({ "1W": "a week", "1M": "a month", "6M": "6 months", "1Y": "a year" }[w] || w);
// Turn the camera so a direction faces us, taking the short way round.
function uvFace(d, dist) {
  const yaw = Math.atan2(d[0], d[2]), turn = Math.PI * 2;
  Uv.to.yaw += ((((yaw - Uv.to.yaw) % turn) + turn * 1.5) % turn) - Math.PI;
  Uv.to.pitch = uvClamp(Math.asin(uvClamp(d[1] / (Math.hypot(...d) || 1), -1, 1)), -1.2, 1.2);
  Uv.to.dist = dist; Uv.vx = Uv.vy = 0;
}
function uvSelect(x) {
  if (!x) { if (Uv.sel) { Uv.sel = null; uvHome(Uv.sector); } uvCard(); return; }
  Uv.sel = x; fxSound("star3d", x.r.returns[Uv.over]);
  const g = x.goal;
  if (uvRound()) { uvFace(x.dir, 1.25 + 0.75 + x.size * 5); Object.assign(Uv.to, { tx: 0, ty: 0, tz: 0 }); }
  else Object.assign(Uv.to, { tx: g[0], ty: g[1], tz: g[2], dist: 1.9 + x.size * 5 });
  uvCard();
}
function uvHome(sector) {
  Object.assign(Uv.to, { tx: 0, ty: 0, tz: 0 });
  if (sector != null && uvRound()) { uvFace(Uv.sectors[sector].dir, innerWidth > 820 ? 2.9 : 2.6); return; }
  Uv.to.dist = innerWidth > 820 ? (uvRound() ? 3.2 : 3.55) : uvRound() ? 2.8 : 3.1; Uv.to.pitch = uvRound() ? 0.25 : 0;
  if (!uvRound()) { const t = Math.PI * 2; Uv.to.yaw = Math.round(Uv.to.yaw / t) * t; }
}
function uvSector(i) {
  Uv.sector = Uv.sector === i ? null : i; Uv.sel = null;
  if (Uv.sector != null && !fxCalm()) Uv.sectors[i].lit = 2.2;      // switches on with a flash, then settles
  fxSound("tab", "sectors"); uvDim(); uvHome(Uv.sector); uvCard(); uvSay();
}
function uvZone(id) {
  Uv.zone[Uv.world] = Uv.zone[Uv.world] === id ? null : id; Uv.sel = null;
  fxSound("tab", "sectors"); uvDim(); uvHome(); uvCard(); uvSay(); uvZoneMarks();
}
const uvZoneMarks = () => (Uv.zoneTags || []).forEach((t) => { if (t.z) t.el.setAttribute("aria-pressed", Uv.zone[Uv.world] === t.z.id); });
function uvWorld(w) {
  if (w === Uv.world) return;
  const was = uvRound();
  Uv.world = w; Uv.sel = null; Uv.sector = null; Uv.idle = 0;
  uvEl("uvPicks").classList.remove("open");
  fxSound("world"); uvPaint(); uvPlace(true); if (!was || !uvRound()) uvHome(); if (w === "whatif") uvFaceHit(); uvCard(); uvSay(); uvDock();
  safeSave("ss-world", w);
}
function uvShockTo(driver, amount, quiet) {
  Uv.driver = driver; Uv.shock = amount ?? UV_SHOCKS[driver].start; Uv.sel = null;
  if (Uv.world !== "whatif") { uvWorld("whatif"); return; }
  if (!quiet) fxSound("tab", "weights");
  uvPaint(); uvPlace(!quiet); uvCard(); uvSay(quiet); if (!quiet) { uvDock(); uvFaceHit(); }
}
// Turn the globe to whoever the shock reaches hardest, bigger companies counting more.
function uvFaceHit() {
  const d = [0, 0, 0];
  Uv.stars.forEach((x) => { const e = Math.abs(uvEffect(x.r) || 0); for (let k = 0; k < 3; k++) d[k] += x.dir[k] * e * e * x.size; });
  if (Math.hypot(...d) > 0) { uvFace(d, innerWidth > 820 ? 3.2 : 2.8); Uv.to.pitch = uvClamp(Uv.to.pitch, -0.9, 0.9); Uv.idle = -6; }
}
function uvOver(w) { Uv.over = w; fxSound("tab", "weights"); uvPaint(); uvPlace(); uvSay(); uvDock(); if (Uv.sel) uvCard(); }
function uvZoom(f) { Uv.to.dist = uvClamp(Uv.to.dist * f, 1.32, 6.5); Uv.idle = 0; }

// ---------------- The words ----------------
const uvDrivers = () => (State.base && State.base.meta.drivers) || [];
const uvDriver = (id = Uv.driver) => uvDrivers().find((d) => d.id === id);
const uvPc = (v, d = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)}%`;
const uvCol = (v, d) => `<span class="${v >= 0 ? "ret-up" : "ret-down"}">${uvPc(v, d)}</span>`;
function uvAmount(d = Uv.driver, v = Uv.shock) { return d === "rates" ? `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)} pts` : `${v >= 0 ? "+" : "−"}${Math.abs(v)}%`; }
const uvMove = (d) => { const v = d.change["1D"]; return v == null ? "" : d.unit === "pts" ? `${v >= 0 ? "up" : "down"} ${Math.abs(v).toFixed(2)} points to ${d.level}%` : `${v >= 0 ? "up" : "down"} ${Math.abs(v * 100).toFixed(1)}%`; };
const uvNamed = (t) => ((Uv.news && Uv.news.named) || []).find((n) => n.ticker === t);

// Why one company is where it is in the current view, in a few words.
function uvWhy(x) {
  const r = x.r, f = r.f || {};
  if (Uv.world === "today") { const v = r.returns[Uv.over], o = uvOdd(r); return v == null ? "No price for this period" : `${uvCol(v)} · ${o == null ? "" : Math.abs(o) < 1.5 ? "normal for it" : `${Math.abs(o).toFixed(1)}× its usual ${{ "1D": "day", "1W": "week", "1M": "month", "6M": "half-year", "1Y": "year" }[Uv.over]}`}`; }
  if (Uv.world === "whatif") { const e = uvEffect(r); return e == null ? "No clear link" : `has tended to move ${uvCol(e)}`; }
  if (Uv.world === "value") return [f.fpe > 0 && `${f.fpe.toFixed(0)}× earnings`, f.rev_growth != null && `sales ${uvPc(f.rev_growth, 0)}`, f.op_margin != null && `${Math.round(f.op_margin * 100)}% margin`].filter(Boolean).join(" · ");
  return `${uvCol(r.returns["1Y"], 0)} in a year · swings ${Math.round(r.volatility * 100)}%`;
}
// The same, split for a list row: the figure that matters, then the reason.
function uvBits(x) {
  const r = x.r, f = r.f || {};
  if (Uv.world === "today") { const o = uvOdd(r); return [uvCol(r.returns[Uv.over] || 0), `${Math.abs(o || 0).toFixed(1)}× its usual ${{ "1D": "day", "1W": "week", "1M": "month", "6M": "half-year", "1Y": "year" }[Uv.over]}`]; }
  if (Uv.world === "whatif") return [uvCol(uvEffect(r) || 0), esc(r.sector)];
  if (Uv.world === "value") return [f.fpe > 0 ? `${f.fpe.toFixed(0)}×` : "–", [f.rev_growth != null && `Sales ${uvPc(f.rev_growth, 0)}`, f.op_margin != null && `${Math.round(f.op_margin * 100)}% margin`].filter(Boolean).join(", ")];
  return [uvCol(r.returns["1Y"], 0), `Swings ${Math.round(r.volatility * 100)}% a year`];
}
// The short list for what is on screen: [{ title, note, items }].
function uvShort() {
  const S = Uv.stars.filter((x) => Uv.sector == null || x.sector === Uv.sector), uniq = (l, n) => { const ok = new Set(tdUnique(l.map((x) => x.r), n)); return l.filter((x) => ok.has(x.r)).slice(0, n); };
  if (Uv.world === "today") {
    const l = S.filter((x) => Math.abs(uvOdd(x.r) || 0) >= 1.5).sort((a, b) => Math.abs(uvOdd(b.r)) - Math.abs(uvOdd(a.r)));
    return [{ title: "Worth a look", note: "The most unusual moves, each judged against how much that stock normally moves.", items: uniq(l, 7) }].filter((g) => g.items.length);
  }
  if (Uv.world === "whatif") {
    const l = S.filter((x) => uvEffect(x.r) != null && Uv.shock).sort((a, b) => uvEffect(b.r) - uvEffect(a.r));
    const up = uniq(l.filter((x) => uvEffect(x.r) > 0), 4), dn = uniq(l.filter((x) => uvEffect(x.r) < 0).reverse(), 4);
    const mine = uniq(l.filter((x) => isWatched(x.r.ticker)).sort((a, b) => Math.abs(uvEffect(b.r)) - Math.abs(uvEffect(a.r))), 4);
    return [mine.length && { title: "On your watchlist", items: mine }, up.length && { title: "Have tended to gain", items: up }, dn.length && { title: "Have tended to lose", items: dn }].filter(Boolean);
  }
  const z = UV_ZONES[Uv.world].find((q) => q.id === Uv.zone[Uv.world]), l = Uv.stars.filter((x) => x[Uv.world] && (!z || z.is(x)));
  if (Uv.world === "value") {
    const far = (x) => Math.abs(x.cheap - 0.5) + Math.abs(x.grow - 0.5) + (x.prof ?? 0.5) * 0.6;
    return [{ title: z ? z.name : "Furthest from average", note: "Price is shown as times next year's earnings. Profitable companies first.", items: uniq(l.filter((x) => x.r.f && x.r.f.fpe > 0).sort((a, b) => far(b) - far(a)), 7) }];
  }
  const far = (x) => Math.abs(x.vol - 0.5) + Math.min(1, Math.abs(x.ex));
  return [{ title: z ? z.name : "Furthest from average", note: "Return over the past year, and how much the price swings.", items: uniq(l.sort((a, b) => far(b) - far(a)), 7) }];
}
// Headline and reading for each view, from the same numbers the points are drawn with.
function uvFinding() {
  const S = Uv.stars, big = (l, n = 3) => tdUnique(l.map((x) => x.r).sort((a, b) => b.market_cap - a.market_cap), n).map((r) => r.ticker).join(", ");
  if (Uv.sector != null) {
    const w = Uv.world === "whatif" ? null : Uv.over, l = S.filter((x) => x.sector === Uv.sector && (w ? x.r.returns[w] : uvEffect(x.r)) != null), val = (x) => (w ? x.r.returns[w] : uvEffect(x.r)), up = l.filter((x) => val(x) > 0).length;
    const all = S.filter((x) => x.sector === Uv.sector).length;
    return { ask: "Sector", head: Uv.sectors[Uv.sector].name, sector: true, text: !l.length ? "No company here has a clear link to this." : w ? `${up} of ${l.length} rose ${w === "1D" ? "on the day" : `over ${uvSpan(w)}`}; the typical one moved ${tdSigned(median(l.map(val)))}.` : `${l.length} of ${all} have a clear link: ${up} have tended to gain and ${l.length - up} to lose.` };
  }
  if (Uv.world === "whatif") {
    const D = uvDriver(), K = UV_SHOCKS[Uv.driver], l = S.filter((x) => uvEffect(x.r) != null), up = l.filter((x) => uvEffect(x.r) > 0), dn = l.filter((x) => uvEffect(x.r) < 0), v = Uv.shock;
    const verb = `${v >= 0 ? "rise" : "fall"}${Uv.driver === "chips" ? "" : "s"}`, much = Uv.driver === "rates" ? `${Math.abs(v).toFixed(1)} points` : `${Math.abs(v)}%`;
    const sec = Uv.sectors.map((q) => ({ n: q.name, v: q.val || 0 })).filter((q) => Math.abs(q.v) >= 0.0005).sort((a, b) => a.v - b.v);
    const th = ((Uv.news && Uv.news.themes) || []).find((t) => t.driver === Uv.driver), T = D && D.track;
    return { ask: "What if", head: v ? `If ${K.noun} ${verb} ${much}` : `Move the slider to shock ${K.noun}`,
      text: !v ? "" : `${up.length} companies have tended to gain and ${dn.length} to lose${Uv.driver === "market" ? "" : ", beyond what the market does"}.${sec.length && sec[0].v < 0 ? ` Hardest hit: ${sec[0].n} (typically ${tdSigned(sec[0].v)}).` : ""}${sec.length && sec[sec.length - 1].v > 0 ? ` Most helped: ${sec[sec.length - 1].n} (${tdSigned(sec[sec.length - 1].v)}).` : ""}`,
      proof: T ? `How far to trust it: measured on one year and checked on the next, these links pointed the right way <b>${Math.round(T.right * 100)}%</b> of the time on the ${T.days} days ${K.noun} moved most.` : "From each stock's past year of daily moves with the index.",
      news: th };
  }
  const Z = UV_ZONES[Uv.world];
  if (Z) {
    const all = S.filter((x) => x[Uv.world]);
    if (all.length < 50) return { ask: UV_WORLDS[Uv.world], head: "Waiting for the numbers", text: "This arrives with the next scheduled update." };
    const z = Z.find((q) => q.id === Uv.zone[Uv.world]), l = z ? all.filter(z.is) : all;
    const med = (g) => median(l.map((x) => g(x.r)).filter((v) => v != null));
    return z ? { ask: Uv.world === "value" ? "What are you paying for growth?" : "Were you paid for the risk?", head: z.name,
      text: Uv.world === "value" ? `${l.length} companies. The typical one costs ${med((r) => r.f && r.f.fpe).toFixed(0)}× next year's earnings with sales ${tdSigned(med((r) => r.f && r.f.rev_growth))}. Largest: ${big(l)}.` : `${l.length} companies. The typical one returned ${tdSigned(med((r) => r.returns["1Y"]))} in a year. Largest: ${big(l)}.`, next: z.ask }
      : { ask: UV_WORLDS[Uv.world], head: "Pick a corner", text: "Each corner is a different kind of company, and a different question to ask about it." };
  }
  const w = Uv.over, br = (State.base.meta.benchmark_returns || {})[w], odd = S.filter((x) => Math.abs(uvOdd(x.r) || 0) >= 2).length;
  return { ask: "What's going on", head: w === "1D" ? tdHeadline(br, tdBreadth(w)) : `SPY ${br >= 0 ? "rose" : "fell"} ${tdSize(br)} over ${uvSpan(w)}`,
    text: odd ? `${odd} ${odd === 1 ? "company" : "companies"} made an unusual move for ${odd === 1 ? "itself" : "them"}. Brighter means more unusual.` : "No company moved far outside its normal range.", themes: true };
}
function uvStory(s) { return `<a href="${safeUrl(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a> <span>${esc(s.publisher)}</span>`; }
function uvSay(quiet) {
  const f = uvFinding(), el = uvEl("uvSay"), N = Uv.news;
  const themes = f.themes ? `<div class="uv-themes"><p class="uv-k">In the news${N && N.at ? `, across ${N.outlets} outlets` : ""}</p>${!N ? '<p class="uv-how">Reading the headlines…</p>' : N.error || !N.themes.length ? `<p class="uv-how">${esc(N.error || "Nothing stands out right now.")}</p>` :
    N.themes.slice(0, 3).map((t) => { const D = t.driver && uvDriver(t.driver);
      return `<div class="uv-theme"><b>${esc(t.title)}</b><p>${uvStory(t.top[0])}</p>${D ? `<button class="uv-go" data-shock="${t.driver}">${esc(D.name)} ${uvMove(D)}<span>. See who it hits</span></button>` : ""}</div>`; }).join("")}</div>` : "";
  el.innerHTML = `<p class="uv-ask">${f.ask}</p><h2>${esc(f.head)}</h2>${f.text ? `<p>${esc(f.text)}</p>` : ""}${f.next ? `<p class="uv-next"><b>Ask:</b> ${esc(f.next)}</p>` : ""}${f.proof ? `<p class="uv-how">${f.proof}</p>` : ""}` +
    (f.news ? `<div class="uv-themes"><p class="uv-k">In the news</p>${f.news.top.slice(0, 2).map((s) => `<div class="uv-theme"><p>${uvStory(s)}</p></div>`).join("")}</div>` : "") + themes +
    (f.sector ? `<button class="uv-pill" id="uvList">List these stocks</button><button class="uv-pill" id="uvAll">Back to all</button>` : "") + `<button class="uv-pill uv-openlist" id="uvOpenList">Short list</button>`;
  if (!quiet && !fxCalm()) { el.classList.remove("in"); void el.offsetWidth; el.classList.add("in"); }
  el.querySelectorAll("[data-shock]").forEach((b) => { b.onclick = () => { const d = uvDriver(b.dataset.shock), S = UV_SHOCKS[b.dataset.shock]; uvShockTo(b.dataset.shock, Math.abs(S.start) * (d.change["1D"] >= 0 ? 1 : -1)); }; });
  uvEl("uvOpenList").onclick = () => { uvEl("uvPicks").classList.add("open"); uvEl("uvPicks").querySelector(".uv-x").focus(); };
  if (uvEl("uvAll")) { uvEl("uvAll").onclick = () => uvSector(Uv.sector); uvEl("uvList").onclick = () => openSector(Uv.sectors[Uv.sector].name); }
  uvPicks(quiet); uvKey();
}
function uvPicks(quiet) {
  const el = uvEl("uvPicks"), gs = uvShort();
  el.innerHTML = `<button class="uv-x" aria-label="Close the list">✕</button>` + (gs.length ? gs.map((g) => `<h3>${esc(g.title)}</h3>${g.note ? `<p class="uv-how">${esc(g.note)}</p>` : ""}<ol>${g.items.map((x) => { const n = Uv.world === "today" && uvNamed(x.r.ticker);
    return `<li><button data-pick="${esc(x.r.ticker)}"><span>${esc(companyName(x.r))}</span><b>${uvBits(x)[0]}</b><em>${esc(x.r.ticker)} · ${uvBits(x)[1]}</em></button>${n ? `<p>${uvStory(n)}</p>` : ""}</li>`; }).join("")}</ol>`).join("") : `<p class="uv-how">${Uv.world === "whatif" ? "Nothing to list. Move the slider." : "Nothing moved outside its normal range."}</p>`);
  if (!quiet && !fxCalm()) { el.classList.remove("in"); void el.offsetWidth; el.classList.add("in"); }
  el.querySelector(".uv-x").onclick = () => el.classList.remove("open");
  el.querySelectorAll("[data-pick]").forEach((b) => {
    const x = Uv.stars.find((q) => q.r.ticker === b.dataset.pick);
    b.onclick = () => { el.classList.remove("open"); uvSelect(x); uvEl("uvCard").querySelector(".uv-x").focus({ preventScroll: true }); };
    b.onmouseenter = b.onfocus = () => { Uv.point = x; }; b.onmouseleave = b.onblur = () => { Uv.point = null; };
  });
}
// What size, colour and place mean right now. Always on screen.
function uvKey() {
  const [lo, hi, place] = { today: ["Fell", "Rose", "Panes show each sector's typical move"], whatif: ["Tends to lose", "Tends to gain", "Dim means no clear link"], value: ["Less profitable", "More profitable", "Place shows price and growth"], risk: ["Behind SPY", "Ahead of SPY", "Place shows swings and the past year"] }[Uv.world];
  uvEl("uvKey").innerHTML = `<span><i class="d1"></i><i class="d2"></i><i class="d3"></i> Bigger company</span><span>${lo} <i class="bar"></i> ${hi}</span><span class="uv-place">${place}</span>`;
}
async function uvNews() {
  try { const r = await fetch("/api/now"); if (!r.ok) throw 0; Uv.news = await r.json(); } catch (e) { Uv.news = { error: "The headlines couldn't be loaded.", themes: [], named: [] }; }
  if (Uv.stars.length && !Uv.sel && uvRound()) uvSay();
}
function uvCard() {
  const el = uvEl("uvCard"), x = Uv.sel;
  el.classList.toggle("on", !!x); el.inert = !x; uvEl("uvPicks").classList.toggle("away", !!x); uvEl("view-universe").classList.toggle("picked", !!x);
  if (!x) return;
  const r = x.r, ls = brLenses(r, false).slice(0, 6), n = uvNamed(r.ticker), links = uvDrivers().filter((d) => (r.s || {})[d.id] != null);
  const size = (d) => (d.unit === "pts" ? 0.5 : 10), rows = links.map((d) => ({ d, v: uvEffect(r, d.id, size(d)) })).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  el.innerHTML = `<button class="uv-x" aria-label="Close">✕</button><p class="uv-tk">${esc(r.ticker)} · ${esc(r.sector)}</p><h2>${esc(companyName(r))}</h2>
    <p class="uv-px">$${num(r.price)} <span>${pct(r.returns["1D"])}</span></p><p class="uv-here">${uvWhy(x)}</p>
    ${n ? `<p class="uv-theme">${uvStory(n)}</p>` : ""}
    ${ls.length ? `<div class="uv-lens">${ls.map((l) => `<div><span>${l.name}</span><i><b style="width:${Math.max(3, l.rank).toFixed(0)}%"></b></i><em>${Math.round(l.rank)}</em></div>`).join("")}<p>Rank among all ${Uv.stars.length} listings. 100 is best.</p></div>` : ""}
    ${rows.length ? `<div class="uv-moves"><p class="uv-k">What tends to move it</p>${rows.map(({ d, v }) => `<div class="kv"><span class="k">${esc(d.name)} ${d.unit === "pts" ? "+0.5 pts" : "+10%"}</span><b>${uvCol(v)}</b></div>`).join("")}</div>` : ""}
    <div class="uv-acts"><button id="uvOpen">Open full page</button><button class="uv-pill" id="uvStar">${isWatched(r.ticker) ? "★ Watching" : "☆ Watch"}</button></div>`;
  el.querySelector(".uv-x").onclick = () => uvSelect(null);
  uvEl("uvOpen").onclick = () => uvDive(r.ticker);
  uvEl("uvStar").onclick = () => { toggleWatch(r.ticker); uvEl("uvStar").textContent = isWatched(r.ticker) ? "★ Watching" : "☆ Watch"; };
}
// Fly into the company, then land on its page.
function uvDive(t) {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (fxCalm() || !Uv.sel) { openDetail(t); return; }
  uvEl("view-universe").classList.add("dive"); Uv.to.dist = uvRound() ? 1.32 : 0.6;
  setTimeout(() => { openDetail(t); uvEl("view-universe").classList.remove("dive"); uvHome(Uv.sector); Uv.sel = null; uvCard(); }, 420);
}
function uvDock() {
  const ds = [...uvDrivers().map((d) => d.id), "market"], S = UV_SHOCKS[Uv.driver];
  wtSegs("uvWorlds", Uv.world, Object.entries(UV_WORLDS).filter(([k]) => k !== "whatif" || uvDrivers().length));
  wtSegs("uvOver", Uv.over, Object.entries(UV_WINDOWS).map(([k, w]) => [k, w[0]]));
  wtSegs("uvDrivers", Uv.driver, ds.map((k) => [k, UV_SHOCKS[k].name]));
  uvEl("uvOver").classList.toggle("off", Uv.world !== "today"); uvEl("uvShock").classList.toggle("off", Uv.world !== "whatif");
  const sl = uvEl("uvAmount"); sl.min = -S.max; sl.max = S.max; sl.step = S.step; sl.value = Uv.shock; uvEl("uvAmountSay").textContent = uvAmount();
  sl.setAttribute("aria-label", `How far ${S.noun} moves`); sl.setAttribute("aria-valuetext", uvAmount());
  sl.oninput = () => { const v = +sl.value; uvShockTo(Uv.driver, v, true); uvEl("uvAmountSay").textContent = uvAmount(); sl.setAttribute("aria-valuetext", uvAmount()); };
  sl.onchange = () => fxSound("star3d", Uv.shock / S.max / 25);
  [["uvWorlds", uvWorld], ["uvOver", uvOver], ["uvDrivers", (d) => uvShockTo(d)]].forEach(([id, fn]) => { uvEl(id).querySelectorAll("button").forEach((b) => { b.setAttribute("aria-pressed", b.classList.contains("on")); b.onclick = () => { fn(b.dataset.v); const c = uvEl(id).querySelector(".on"); if (c) c.focus({ preventScroll: true }); }; }); fxThumb(uvEl(id)); });
}

// ---------------- Input ----------------
function uvWire() {
  const cv = uvEl("uvCanvas"), view = uvEl("view-universe"), fingers = new Map();
  let moved = 0, pinch = 0, lastT = 0;
  const local = (e) => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  view.addEventListener("pointermove", (e) => { Uv.px = (e.clientX / innerWidth) * 2 - 1; Uv.py = (e.clientY / innerHeight) * 2 - 1; });
  cv.addEventListener("pointerdown", (e) => { try { cv.setPointerCapture(e.pointerId); } catch (x) {} fingers.set(e.pointerId, local(e)); Uv.drag = true; moved = 0; Uv.vx = Uv.vy = 0; Uv.idle = 0; lastT = e.timeStamp; if (fingers.size === 2) pinch = 0; });
  cv.addEventListener("pointermove", (e) => {
    const p = local(e), o = fingers.get(e.pointerId);
    Uv.at = e.pointerType === "touch" ? null : p;
    if (!o) return;
    fingers.set(e.pointerId, p); Uv.idle = 0;
    if (fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) uvZoom(pinch / d); pinch = d; moved = 99; return; }
    const dx = p[0] - o[0], dy = p[1] - o[1], k = 0.0021 * Math.min(1.4, Uv.dist - 0.75), dt = Math.max(4, e.timeStamp - lastT) / 1000; lastT = e.timeStamp;
    moved += Math.abs(dx) + Math.abs(dy);
    Uv.to.yaw -= dx * k * 1.5; Uv.to.pitch += dy * k * 1.5;
    Uv.vx = Uv.vx * 0.6 - ((dx * k * 1.5) / dt) * 0.4; Uv.vy = Uv.vy * 0.6 + ((dy * k * 1.5) / dt) * 0.4;
  });
  const up = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size) return;
    Uv.drag = false;
    if (e.timeStamp - lastT > 90) Uv.vx = Uv.vy = 0;          // held still before letting go
    if (e.type === "pointerup" && moved < 7) { Uv.vx = Uv.vy = 0; const x = uvPick(...local(e), e.pointerType === "touch" ? 12 : 5); 
      const s = x || Uv.sel ? null : uvGround(...local(e));
      if (!x && !Uv.sel && (s != null || Uv.sector != null)) uvSector(s == null || s === Uv.sector ? Uv.sector : s); else uvSelect(x === Uv.sel ? null : x); }
  };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("pointerleave", () => { Uv.at = null; });
  cv.addEventListener("wheel", (e) => { e.preventDefault(); uvZoom(Math.exp(uvClamp(e.deltaY * (e.deltaMode ? 30 : 1), -120, 120) * 0.0016)); }, { passive: false });
  cv.addEventListener("keydown", (e) => {
    const s = { ArrowLeft: ["yaw", -0.25], ArrowRight: ["yaw", 0.25], ArrowUp: ["pitch", 0.2], ArrowDown: ["pitch", -0.2] }[e.key];
    if (s) { e.preventDefault(); Uv.to[s[0]] += s[1]; Uv.idle = 0; }
    if (e.key === "+" || e.key === "=") uvZoom(0.82); if (e.key === "-") uvZoom(1.22);
  });
  uvEl("uvIn").onclick = () => uvZoom(0.75); uvEl("uvOut").onclick = () => uvZoom(1.33);
  uvEl("uvReset").onclick = () => { Uv.sector = null; Uv.sel = null; uvDim(); uvHome(); uvCard(); uvSay(); fxSound("home"); };
  const full = uvEl("uvFull"), stage = document.documentElement;
  if (!stage.requestFullscreen) full.classList.add("hidden");
  full.onclick = () => (document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen()).catch(() => {});
  document.addEventListener("fullscreenchange", () => { const on = !!document.fullscreenElement; document.body.classList.toggle("full", on); full.setAttribute("aria-pressed", on); full.title = on ? "Leave full screen" : "Full screen"; });
  document.addEventListener("keydown", (e) => {
    if (State.active !== "universe" || Cmd.open || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.key === "f" || e.key === "F") full.click();
    if (e.key === "Escape") { if (Uv.sel) uvSelect(null); else if (Uv.sector != null) uvSector(Uv.sector); else uvEl("uvPicks").classList.remove("open"); }
    const n = Object.keys(UV_WORLDS)[+e.key - 1]; if (n && (n !== "whatif" || uvDrivers().length)) uvWorld(n);
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) uvStop(); else if (State.active === "universe") uvStart(); });
}
function uvSize() {
  const cv = uvEl("uvCanvas");
  Uv.ratio = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(cv.clientWidth * Uv.ratio), h = Math.round(cv.clientHeight * Uv.ratio);
  if (w && h && (cv.width !== w || cv.height !== h)) { cv.width = w; cv.height = h; }
}
function uvStart() {
  if (Uv.running || !Uv.g || document.hidden) return;
  if (window.ssIntroUp) { window.ssIntroNext = uvStart; return; }     // fly together once the opening clears
  uvSize(); Uv.running = true; Uv.last = performance.now(); requestAnimationFrame(uvFrame);
}
function uvStop() { Uv.running = false; }
function renderUniverse() {
  if (!State.base) return;
  if (!Uv.ready) {
    Uv.ready = true;
    try { const w = localStorage.getItem("ss-world"); if (UV_WORLDS[w]) Uv.world = w; } catch (e) {}
    let ok = false;
    try { ok = uvSetup(); } catch (e) { console.warn("3D view unavailable:", e.message); }
    if (!ok) { Uv.g = null; uvEl("view-universe").classList.add("no3d"); return; }
    if (Uv.world === "whatif" && !uvDrivers().length) Uv.world = "today";
    uvWire(); uvHome(); uvNews(); Uv.dist = fxCalm() ? Uv.to.dist : 6;
    new ResizeObserver(uvSize).observe(uvEl("uvCanvas"));
  }
  if (!Uv.g) return;
  Uv.ground = uvRgb(getComputedStyle(document.documentElement).getPropertyValue("--bg"));
  if (Uv.gen !== State.base.meta.generated_at || !Uv.stars.length) { Uv.sel = null; uvBuild(); } else { uvPaint(); uvDim(); }
  uvDock(); uvSay(); uvCard(); uvStart();
}

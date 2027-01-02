// Sound and motion. Every sound is made on the spot with Web Audio, so there are no
// files to download. Names start with `fx`/`Fx`: the scripts share one global scope.

const Fx = { on: true, ctx: null, hush: 0 };
try { Fx.on = localStorage.getItem("ss-sound") !== "off"; } catch (e) {}

const fxCalm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// One soft note: a sine with a quiet octave above it, quick to start, slow to fade.
function fxNote(freq, at, len, vol) {
  const c = Fx.ctx, t = c.currentTime + at;
  [[1, 1], [2, 0.18]].forEach(([mult, share]) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = "sine"; o.frequency.value = freq * mult;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * share, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(c.destination);
    o.start(t); o.stop(t + len + 0.05);
  });
}
// Each tab has its own note from one scale, so moving around never clashes.
const FX_TAB = { universe: 329.63, today: 392, stocks: 440, watchlist: 523.25, sectors: 587.33, weights: 659.25 };
const FX_SOUNDS = {
  welcome: () => [[261.63, 0], [392, 0.09], [523.25, 0.18], [783.99, 0.3]].forEach(([f, t]) => fxNote(f, t, 1.3, 0.05)),
  home: () => [[523.25, 0], [392, 0.07], [523.25, 0.14]].forEach(([f, t]) => fxNote(f, t, 0.5, 0.045)),
  tab: (name) => fxNote(FX_TAB[name] || 440, 0, 0.22, 0.035),
  open: () => { fxNote(440, 0, 0.3, 0.035); fxNote(659.25, 0.07, 0.45, 0.035); },
  // A world re-forming: a breath of filtered noise under a slow chord.
  world: () => {
    const c = Fx.ctx, t = c.currentTime, n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    const b = c.createBuffer(1, c.sampleRate * 1.4, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    n.buffer = b; f.type = "bandpass"; f.Q.value = 1.1;
    f.frequency.setValueAtTime(220, t); f.frequency.exponentialRampToValueAtTime(1500, t + 0.5); f.frequency.exponentialRampToValueAtTime(260, t + 1.3);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.035, t + 0.4); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);
    n.connect(f); f.connect(g); g.connect(c.destination); n.start(t); n.stop(t + 1.4);
    [[196, 0.1], [293.66, 0.2], [440, 0.32]].forEach(([q, at]) => fxNote(q, at, 1.2, 0.028));
  },
  // A company: the better its return, the higher it rings.
  star3d: (v) => { const s = [329.63, 392, 440, 523.25, 587.33, 659.25, 783.99], i = Math.round((Math.tanh((v || 0) * 25) + 1) * 3); fxNote(s[i], 0, 0.5, 0.04); fxNote(s[i] * 1.5, 0.06, 0.9, 0.022); },
  star: () => { fxNote(783.99, 0, 0.2, 0.035); fxNote(1046.5, 0.06, 0.4, 0.035); },
  unstar: () => { fxNote(659.25, 0, 0.18, 0.03); fxNote(493.88, 0.06, 0.3, 0.03); },
  done: () => { fxNote(587.33, 0, 0.25, 0.04); fxNote(880, 0.1, 0.5, 0.04); },
};
function fxSound(name, arg) {
  if (!Fx.on || Date.now() < Fx.hush) return;
  // Browsers keep a page silent until the visitor has clicked or pressed something.
  const ua = typeof navigator !== "undefined" && navigator.userActivation;
  if (!ua || !ua.hasBeenActive) return;
  try {
    Fx.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (Fx.ctx.state === "suspended") Fx.ctx.resume();
    FX_SOUNDS[name](arg);
  } catch (e) {}                        // no audio device: stay silent
}

function fxPaintSound() {
  const b = document.getElementById("sound");
  if (!b) return;
  b.setAttribute("aria-pressed", Fx.on);
  b.title = Fx.on ? "Sound is on. Click to mute" : "Sound is off. Click to turn on";
  b.classList.toggle("off", !Fx.on);
}
function fxToggleSound() {
  Fx.on = !Fx.on;
  try { localStorage.setItem("ss-sound", Fx.on ? "on" : "off"); } catch (e) {}
  fxPaintSound();
  fxSound("done");
}

// The opening chord plays on the first click or key press of a visit, since that is
// the earliest a browser allows. Not when that click is the mute button itself.
function fxWelcome() {
  let heard = false;
  try { heard = !!sessionStorage.getItem("ss-welcomed"); } catch (e) {}
  if (heard) return;
  const first = (e) => {
    if (e.type === "keydown" && ["Shift", "Control", "Alt", "Meta", "Escape", "Tab"].includes(e.key)) return;
    ["pointerup", "keydown"].forEach((t) => document.removeEventListener(t, first, true));
    try { sessionStorage.setItem("ss-welcomed", "1"); } catch (x) {}
    if (e.target && e.target.closest && e.target.closest("#sound")) return;
    fxSound("welcome");
    Fx.hush = Date.now() + 500;         // and let it ring out before the next one
  };
  ["pointerup", "keydown"].forEach((t) => document.addEventListener(t, first, true));
}

// A view arriving: its blocks rise into place one after another. The class is only
// there while it plays, so redraws inside a view (a filter, a toggle) stay still.
const fxTimers = {};
function fxEnter(el) {
  if (!el || fxCalm()) return;
  clearTimeout(fxTimers[el.id]);
  el.classList.remove("enter");
  void el.offsetWidth;                  // restart the animation if it's mid-way
  el.classList.add("enter");
  fxTimers[el.id] = setTimeout(() => el.classList.remove("enter"), 1500);
}

// Charts below the fold draw themselves as they come into view, once each.
function fxDrawCharts(root) {
  if (!root || fxCalm() || typeof IntersectionObserver !== "function") return;
  const io = new IntersectionObserver((list) => list.forEach((x) => {
    if (!x.isIntersecting) return;
    io.unobserve(x.target);
    x.target.classList.add("draw");
    setTimeout(() => x.target.classList.remove("draw"), 1600);
  }), { threshold: 0.15 });
  root.querySelectorAll(".chart, .meterlist").forEach((c) => io.observe(c));
}

// The logo turns once when it's clicked.
function fxSpinLogo() {
  const l = document.querySelector(".brand .logo");
  if (!l || fxCalm()) return;
  l.classList.remove("spin"); void l.getBoundingClientRect(); l.classList.add("spin");
  setTimeout(() => l.classList.remove("spin"), 900);
}

// The highlight behind the chosen tab or option slides to its new place.
function fxThumb(box) {
  if (!box || !box.querySelector) return;
  const on = box.querySelector(".on, .tab.active:not(.hidden)");
  if (!on || !on.offsetWidth) { box.classList.remove("thumb"); return; }
  box.style.setProperty("--tx", on.offsetLeft + "px"); box.style.setProperty("--tw", on.offsetWidth + "px");
  if (!box.classList.contains("thumb")) { box.classList.add("thumb", "still"); void box.offsetWidth; box.classList.remove("still"); }
}
const fxThumbs = () => document.querySelectorAll(".seg, .tabs, .pagenav").forEach(fxThumb);

// How frosted the glass is, 0 (clear) to 100.
function fxFrost(v, save) {
  document.documentElement.style.setProperty("--frost", v);
  if (save) try { localStorage.setItem("ss-frost", v); } catch (e) {}
}

// ---------------- Install and share ----------------
let fxInstall = null;
if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); fxInstall = e; });
  window.addEventListener("appinstalled", () => { fxInstall = null; fxSound("welcome"); });
}
const fxIsApp = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
async function fxDoInstall() {
  const say = document.getElementById("installNote"), ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (fxInstall) { const e = fxInstall; fxInstall = null; e.prompt(); return; }
  say.textContent = ios ? "Tap the Share button in Safari, then “Add to Home Screen”."
    : "Open your browser's menu and choose “Install” or “Add to Home screen”.";
}
async function fxShare() {
  const url = location.origin + "/" + (location.hash.startsWith("#/company/") ? location.hash : ""), say = document.getElementById("installNote");
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) { await navigator.share({ title: document.title, text: "The S&P 500 as a universe you can fly through", url }); return; }
    await navigator.clipboard.writeText(url); say.textContent = "Link copied.";
  } catch (e) { if (e.name !== "AbortError") say.textContent = url; }
}

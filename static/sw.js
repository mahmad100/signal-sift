// Lets the installed app open without a connection, showing the last prices it saw.
// Pages and data always try the network first, so nobody is stuck on an old version.
const CACHE = "ss-__VERSION__";
const KEEP = ["/", "/api/screen", "/api/history", "/api/now"];      // by path; company pages stay online-only

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("ss-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const save = (key, res) => { if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy))); } return res; };
  if (url.pathname.startsWith("/static/")) {            // names carry ?v=<deploy>, so a hit is never stale
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => save(e.request, res))));
  } else if (KEEP.includes(url.pathname)) {
    e.respondWith(fetch(e.request).then((res) => save(url.pathname, res)).catch(() => caches.match(url.pathname).then((hit) => hit || Response.error())));
  }
});

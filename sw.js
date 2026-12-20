// Gunnadoo Command Centre – offline app shell.
// Pages and code come from the network when there's signal (so updates arrive straight away)
// and from this phone's copy when there isn't. Data is handled separately by Firebase's own offline storage.
const CACHE = "gunnadoo-shell-v4";
const SHELL = ["./", "./index.html", "./styles.css", "./manifest.json", "./wide.css", "./grain.html", "./workshop.html",
  "./chemicals.html", "./spray.html", "./ask.html", "./paddocks.html", "./rain.html", "./icons/icon-192.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET") return;
  const ours = url.origin === location.origin;
  const sdk = url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/");
  const lib = url.hostname === "cdn.jsdelivr.net";
  if (!ours && !sdk && !lib) return;               // Firebase data, Google sign-in etc. go straight through
  if (ours && url.pathname.endsWith("/version.json")) return;
  if (sdk || lib) {                                  // versioned libraries never change: cache first
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  // our own pages and code: network first, phone copy when offline (ignoring ?v= / ?r= stamps)
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then((hit) => hit || caches.match(req, { ignoreSearch: true }))
    .then((hit) => hit || (req.mode === "navigate" ? caches.match("./index.html") : Response.error()))));
});

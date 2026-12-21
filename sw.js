// Driver Log offline support.
// Every app file is saved on the device so the app opens with no signal.
// Logs themselves are in IndexedDB on the device, never here and never online.
//
// RELEASES: change VERSION below whenever any file changes. Phones then download
// the new files and show "Update ready — tap to reload".
const VERSION = "1.1.0";
const CACHE = "driverlog-" + VERSION;
const FILES = [
  "./", "index.html", "app.css", "app.js", "manifest.webmanifest",
  "icon-180.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "favicon-32.png",
  "fonts/inter-400.woff2", "fonts/inter-600.woff2", "fonts/inter-700.woff2",
  "lib/jspdf.umd.min.js",
];

self.addEventListener("install", e => {
  // Fetch fresh copies (skip the browser's HTTP cache) so a release is complete.
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))));
  // No skipWaiting here: the page shows an "Update ready" banner and the user decides.
});

self.addEventListener("message", e => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith("driverlog-") && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Offline first: answer from the saved copy; only go to the network for anything not saved.
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === "navigate") { const page = await c.match("index.html"); if (page) return page; }
    try { return await fetch(req); }
    catch (_) { return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } }); }
  })());
});

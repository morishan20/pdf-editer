/* Offline support: pages update from the network when online and fall back to the saved copy; libraries are saved the first time they're used. */
const CACHE = "my-tools-v22";
const SHELL = [
  "./", "index.html", "pdf.html", "video.html", "audio-editor.html", "audio-converter.html", "image.html", "pdf-to-word.html", "privacy.html", "support.html",
  "assets/kit.css", "assets/kit.js", "assets/word2pdf.js", "assets/pdf2word.js", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png",
  "vendor/fonts/ui/fonts.css", "vendor/fonts/ui/inter-latin-wght-normal.woff2", "vendor/fonts/ui/anton-latin-400-normal.woff2",
  "vendor/fonts/ui/jetbrains-mono-latin-400-normal.woff2", "vendor/fonts/ui/jetbrains-mono-latin-500-normal.woff2",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function networkFirst(req) {
  const c = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch (e) {
    return (await c.match(req, { ignoreSearch: true })) || (req.mode === "navigate" && (await c.match("index.html"))) || Response.error();
  }
}
async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") c.put(req, res.clone()).catch(() => {});
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    const page = req.mode === "navigate" || /\.(html|css|webmanifest)$/.test(url.pathname) || url.pathname.endsWith("/") || url.pathname.endsWith("/kit.js");
    e.respondWith(page ? networkFirst(req) : cacheFirst(req));
  }
});

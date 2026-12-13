const scope = new URL(self.registration.scope);
const prefix = `lamplight-shell-${scope.pathname}-`;
const CACHE = prefix + "v17";
const paths = [
  "./", "app.js", "layout.js", "profiles.js", "slider-stream.js", "sunrise.js", "pretext.js",
  "biofeedback.js", "excitement.js", "polar-ecg.js", "pulse-trend.js", "shelly-bluetooth.js",
  "h10-brightness.svg", "h10-color.svg", "h10-both.svg", "h10-faster.svg", "h10-slower.svg", "h10-stop.svg",
  "sunrise.svg", "sunset.svg", "styles.css", "manifest.webmanifest",
  "favicon.png", "icon-192.png", "icon-512.png", "icon-maskable.png",
].map((path) => new URL(path, scope).pathname);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(paths)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => (name.startsWith(prefix) && name !== CACHE)
      || (scope.pathname === "/" && name === "lamplight-shell-v1"))
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || !paths.includes(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(url.pathname, response.clone());
      return response;
    } catch {
      return (await cache.match(url.pathname)) || Response.error();
    }
  })());
});

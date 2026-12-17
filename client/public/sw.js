/* FogRescue offline shell.
 * Privacy rule: cache only the public app shell/static assets. Never cache
 * actions, auth, account data, metrics, family links, or any URL with a
 * query/fragment that could carry private state.
 */
const CACHE = "fogrescue-shell-v1";
const SHELL = ["/", "/offline.html", "/manifest.webmanifest", "/icon.svg"];
const NEVER_CACHE = ["/actions", "/auth/", "/account/", "/metrics", "/healthz", "/readyz", "/family"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.search || NEVER_CACHE.some((prefix) => url.pathname === prefix || url.pathname.startsWith(prefix))) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put("/", copy));
          return response;
        })
        .catch(async () => (await caches.match("/")) || caches.match("/offline.html")),
    );
    return;
  }

  const cacheableAsset = url.pathname.startsWith("/assets/") || SHELL.includes(url.pathname);
  if (!cacheableAsset) return;
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    })),
  );
});

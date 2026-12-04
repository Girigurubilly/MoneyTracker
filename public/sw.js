/* HK Life Money — keep the last opened copy so the app starts with no signal. */
const CACHE = "hk-life-money-runtime";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(saveShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const dest = await caches.open(CACHE);
      const keys = await caches.keys();
      for (const key of keys) {
        if (key === CACHE) continue;
        const old = await caches.open(key);
        for (const req of await old.keys()) {
          if (await dest.match(req)) continue;
          const res = await old.match(req);
          if (res) await dest.put(req, res);
        }
        await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("accounts.google") || url.hostname.includes("googleapis")) return;

  if (req.mode === "navigate") {
    event.respondWith(page(req));
    return;
  }
  event.respondWith(asset(req));
});

async function saveShell() {
  const cache = await caches.open(CACHE);
  const scope = self.registration.scope;
  await Promise.all([cache.add(new URL("index.html", scope)).catch(() => undefined), cache.add(scope).catch(() => undefined)]);
}

async function page(req) {
  const cache = await caches.open(CACHE);
  const index = new URL("index.html", self.registration.scope);
  try {
    const res = await fetch(req);
    if (res && res.ok) {
      await put(cache, req, res.clone());
      await put(cache, index, res.clone());
      await put(cache, self.registration.scope, res.clone());
    }
    return res;
  } catch {
    return (
      (await cache.match(req)) ||
      (await cache.match(index)) ||
      (await cache.match(self.registration.scope)) ||
      Response.error()
    );
  }
}

async function asset(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  const pull = fetch(req)
    .then(async (res) => {
      if (res && res.ok && res.type === "basic") await put(cache, req, res.clone());
      return res;
    })
    .catch(() => null);
  if (hit) {
    void pull;
    return hit;
  }
  const res = await pull;
  return res || Response.error();
}

async function put(cache, key, res) {
  if (!res || !res.ok) return;
  if (!res.redirected) {
    await cache.put(key, res);
    return;
  }
  const headers = new Headers(res.headers);
  headers.delete("content-encoding");
  await cache.put(key, new Response(await res.blob(), { status: 200, statusText: "OK", headers }));
}

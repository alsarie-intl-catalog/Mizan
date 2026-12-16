/* MIZAN service worker — v11
   Navigations and index.html are NETWORK-FIRST (fresh app shell whenever
   online, cached shell only as an offline fallback) so updates apply on
   the next open instead of serving a stale cached page. Static assets
   stay cache-first with a background refresh. sw.js itself is never
   cached or intercepted, so worker updates can never get stuck. */
const CACHE = "mizan-v13";
const ASSETS = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg", "./icon-192.png", "./icon-512.png"];
const NAV_TIMEOUT_MS = 4000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.allSettled(
        ASSETS.map((u) => c.add(new Request(u, { cache: "reload" })))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => {
        if (self.registration.navigationPreload) {
          return self.registration.navigationPreload.enable().catch(() => {});
        }
      })
      .then(() => self.clients.claim())
  );
});

function isShellRequest(request, url) {
  return request.mode === "navigate" ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith("/index.html");
}

async function networkFirstShell(event) {
  const cache = await caches.open(CACHE);
  try {
    let response = null;
    if (event.preloadResponse) {
      response = await Promise.race([
        event.preloadResponse,
        new Promise((resolve) => setTimeout(() => resolve(null), NAV_TIMEOUT_MS))
      ]);
    }
    if (!response) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), NAV_TIMEOUT_MS);
      try {
        response = await fetch(event.request, { signal: controller.signal, cache: "no-cache" });
      } finally {
        clearTimeout(timer);
      }
    }
    if (response && response.ok) {
      const copy = response.clone();
      cache.put("./index.html", copy).catch(() => {});
      return response;
    }
    throw new Error("network response not ok: " + (response && response.status));
  } catch (err) {
    const cached = (await cache.match(event.request, { ignoreSearch: true })) ||
      (await cache.match("./index.html")) ||
      (await cache.match("./"));
    if (cached) return cached;
    return new Response(
      "<!DOCTYPE html><html lang=\"ar\" dir=\"rtl\"><meta charset=\"utf-8\">" +
      "<title>MIZAN | ميزان</title>" +
      "<body style=\"font-family:Tahoma,Arial,sans-serif;text-align:center;padding:48px 20px;line-height:2\">" +
      "<div style=\"font-size:52px\">⚖</div><h2>MIZAN | ميزان</h2>" +
      "<p>لا يوجد اتصال بالإنترنت الآن، ولم تُحفظ نسخة من التطبيق على هذا الجهاز بعد.<br>" +
      "بياناتك المالية محفوظة على جهازك ولم تُمسّ. اتصل بالإنترنت ثم أعد فتح التطبيق.</p>" +
      "<button onclick=\"location.reload()\" style=\"background:#0b6e4f;color:#fff;border:0;border-radius:12px;padding:13px 34px;font-size:17px;font-weight:700;cursor:pointer\">إعادة المحاولة</button>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}

async function cacheFirstAsset(event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(event.request, { ignoreSearch: true });
  const network = fetch(event.request)
    .then((res) => {
      if (res && res.ok) cache.put(event.request, res.clone()).catch(() => {});
      return res;
    })
    .catch(() => null);
  if (cached) {
    event.waitUntil(network.catch(() => {}));
    return cached;
  }
  const res = await network;
  if (res) return res;
  return new Response("", { status: 504, statusText: "Offline and not cached" });
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith("/sw.js")) return; /* never cache/intercept the worker itself */
  if (isShellRequest(event.request, url)) {
    event.respondWith(networkFirstShell(event));
  } else {
    event.respondWith(cacheFirstAsset(event));
  }
});

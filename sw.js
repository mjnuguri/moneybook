// 오프라인에서도 앱이 열리도록 앱 파일을 캐시해요. 파일을 바꿔 배포할 때 VERSION을 올리세요.
const VERSION = "mb-v22";
const ASSETS = ["./","./index.html","./style.css","./app.js","./calc.js","./importer.js","./work.js","./config.js","./vendor/supabase.js","./manifest.webmanifest","./icons/icon-180.png","./icons/icon-192.png","./icons/icon-512.png","./icons/favicon-32.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // Supabase 요청은 건드리지 않음
  // 네트워크 우선, 실패하면 캐시 (새 버전이 바로 반영되도록)
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("./index.html"))));
});

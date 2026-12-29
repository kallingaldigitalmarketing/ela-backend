// The admin app's service worker. It stores nothing from the app itself: staff
// pages always come from the server, and without a connection it says so.
const OFFLINE = "/offline.html";
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open("ela-admin-v1").then((c) => c.add(OFFLINE)));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate" || !/^\/(admin|kitchen|staff)(\/|$)/.test(new URL(e.request.url).pathname)) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});

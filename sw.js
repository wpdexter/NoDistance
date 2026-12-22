// Closer service worker: shows notifications and keeps a copy of the app for flaky signal.
// Files are always fetched fresh first, so updates show up the next time the app opens.
const CACHE = "closer-v13";
const SHELL = [
  "./", "index.html", "config.js", "css/app.css", "vendor/supabase.js",
  "js/app.js", "js/api.js", "js/ui.js", "js/push.js", "js/inbox.js",
  "js/views/onboarding.js", "js/views/home.js", "js/views/lockit.js", "js/views/camera.js", "js/views/settings.js", "js/views/games.js",
  "js/games/daily-word.js", "js/games/word-lists.js", "js/games/quiz.js", "js/games/quiz-bank.js",
  "js/games/doodle.js", "js/games/doodle-words.js", "js/games/pool.js", "js/games/pool-physics.js", "js/games/words.js", "js/games/know.js", "js/games/know-bank.js",
  "icons/icon-192.png", "icons/logo.jpg",
];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // Supabase etc. go straight to network
  e.respondWith((async () => {
    try {
      const res = await fetch(e.request, { cache: "no-cache" });
      if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, res.clone())).catch(() => {});
      return res;
    } catch {
      return (await caches.match(e.request, { ignoreSearch: true })) || (await caches.match("index.html")) || Response.error();
    }
  })());
});

self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { title: e.data?.text() }; }
  e.waitUntil(Promise.all([
    self.registration.showNotification(data.title || "Closer", {
      body: data.body || "",
      tag: data.tag,
      icon: "icons/icon-192.png",
      badge: "icons/icon-192.png",
      data: { url: data.url || "./" },
    }),
    // The red number on the app icon: how many things are waiting for you.
    typeof data.badge === "number" && self.navigator.setAppBadge
      ? (data.badge ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge()).catch(() => {})
      : null,
    // If the app is open, let it refresh what's waiting.
    self.clients.matchAll({ type: "window", includeUncontrolled: true })
      .then((wins) => wins.forEach((w) => w.postMessage({ type: "push" }))),
  ]));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) {
        await w.focus();
        w.postMessage({ type: "open", url: target });
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});

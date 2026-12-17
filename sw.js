// NoDistance service worker: shows notifications and keeps a copy of the app for flaky signal.
// Files are always fetched fresh first, so updates show up the next time the app opens.
const CACHE = "nodistance-v6";
const SHELL = [
  "./", "index.html", "config.js", "css/app.css", "vendor/supabase.js",
  "js/app.js", "js/api.js", "js/ui.js", "js/push.js",
  "js/views/onboarding.js", "js/views/lockit.js", "js/views/camera.js", "js/views/settings.js", "js/views/games.js",
  "js/games/daily-word.js", "js/games/word-lists.js", "js/games/quiz.js", "js/games/quiz-bank.js",
  "js/games/doodle.js", "js/games/doodle-words.js", "js/games/pool.js", "js/games/pool-physics.js", "js/games/snaps.js", "js/games/snap-themes.js",
  "icons/icon-192.png",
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
  e.waitUntil(self.registration.showNotification(data.title || "NoDistance", {
    body: data.body || "",
    tag: data.tag,
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    data: { url: data.url || "./" },
  }));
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

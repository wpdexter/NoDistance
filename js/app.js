import { sb, configured, state, loadAll, cfg, live } from "./api.js";
import { h, mount, toast, clock } from "./ui.js";
import { syncSubscription } from "./push.js";
import { renderSetupNeeded, renderAuth, renderPair } from "./views/onboarding.js";
import { renderLockIt } from "./views/lockit.js";
import { renderSettings } from "./views/settings.js";
import { renderGames, openGame } from "./views/games.js";
import { openCamera } from "./views/camera.js";
import { renderHome } from "./views/home.js";
import { inbox, loadInbox, onInbox, badge } from "./inbox.js";

const app = document.getElementById("app");
const TABS = [
  { id: "home", label: "Home", ico: "🏡", render: renderHome },
  { id: "lockit", label: "LockIt", ico: "📸", render: renderLockIt, badge: "lockit" },
  { id: "games", label: "Games", ico: "🎲", render: renderGames, badge: "games" },
  { id: "us", label: "Us", ico: "💗", render: renderSettings },
];
let tab = "home";
let channel = null;

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW", e));
  // A notification was tapped while the app was already open.
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.type === "open") handleDeepLink(new URL(e.data.url));
    // A push arrived while the app is open: something changed, so refresh the badges.
    if (e.data?.type === "push" && state.me?.couple_id) loadInbox();
  });
}

boot();

async function boot() {
  document.title = cfg.appName || "Closer";
  if (!configured) return mount(app, renderSetupNeeded());
  const { data } = await sb.auth.getSession();
  state.session = data.session;
  sb.auth.onAuthStateChange((event, session) => {
    const changedUser = session?.user?.id !== state.session?.user?.id;
    state.session = session;
    if (event === "SIGNED_OUT" || changedUser) route();
  });
  await route();

  // Refresh whenever the app comes back to the foreground.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.me?.couple_id) refresh();
  });
  // …and keep the badges fresh while it's open.
  setInterval(() => {
    if (document.visibilityState === "visible" && state.me?.couple_id) loadInbox();
  }, 60_000);

  // New LockIts count as seen once you're looking at the LockIt tab.
  onInbox(() => {
    if (tab === "lockit" && inbox.me.some((i) => i.kind === "lockit_photo")) markLockItSeen();
  });
}

let marking = false;
function markLockItSeen() {
  if (marking) return;
  marking = true;
  sb.rpc("mark_seen", { k: "lockit" }).then(() => loadInbox()).finally(() => { marking = false; });
}

/** Decide which screen to show: sign in → pair → main app. */
export async function route() {
  if (!state.session) { unsubscribeLive(); return mount(app, renderAuth()); }
  try {
    await loadAll();
  } catch (e) {
    console.error(e);
    return mount(app, h("div", { class: "onb" },
      h("div", { class: "hero" }, "😵"),
      h("h1", {}, "Couldn't load"),
      h("p", { class: "muted" }, String(e.message || e)),
      h("button", { class: "btn", onclick: () => route() }, "Try again"),
      h("button", { class: "btn ghost", onclick: () => sb.auth.signOut() }, "Sign out"),
    ));
  }
  if (!state.me?.couple_id) { unsubscribeLive(); return mount(app, renderPair()); }
  subscribeLive();
  syncSubscription();
  renderShell();
  loadInbox();
  handleDeepLink(new URL(location.href));
}

let refreshing = null;
export function refresh() {
  if (refreshing) return refreshing;
  refreshing = loadAll()
    .then(() => { renderShell(); loadInbox(); })
    .catch((e) => console.warn("refresh", e))
    .finally(() => { refreshing = null; });
  return refreshing;
}

let screenEl = null;
export function renderShell() {
  const p = state.partner;
  const partnerChip = p
    ? h("div", { class: "chip" }, h("span", { class: "dot" }), `${p.display_name} · ${clock(Date.now(), p.tz)}`)
    : h("div", { class: "chip" }, state.couple?.closed_at ? `${state.couple.left_name || "Your person"} left` : "Waiting for your person…");
  const scrollTop = screenEl?.scrollTop || 0;
  screenEl = h("main", { class: "screen" });
  const current = TABS.find((t) => t.id === tab);
  mount(screenEl, current.render({ rerender: renderShell, refresh, route, go, openCamera: startCamera }));

  mount(app, h("div", { class: "shell" },
    h("header", { class: "topbar" },
      h("div", { class: "brand" }, h("img", { class: "brand-logo", src: "icons/logo.jpg", alt: "" }), h("span", {}, cfg.appName || "Closer")),
      partnerChip,
    ),
    screenEl,
    h("nav", { class: "tabbar" }, TABS.map((t) =>
      h("button", { class: "tab" + (t.id === tab ? " on" : ""), onclick: () => switchTab(t.id) },
        h("span", { class: "ico" }, t.ico, t.badge ? badge(t.badge, "on-tab") : null), t.label),
    )),
  ));
  if (screenEl && current.id === tab) screenEl.scrollTop = scrollTop;
}

function switchTab(id) {
  tab = id;
  screenEl = null;
  renderShell();
  if (id === "lockit" && inbox.me.some((i) => i.kind === "lockit_photo")) markLockItSeen();
}

/** Go somewhere inside the app, using the same links as notifications. */
export function go(url) {
  handleDeepLink(new URL(url, location.href));
}

function startCamera() {
  openCamera({ onSent: () => { tab = "lockit"; renderShell(); toast("Sent 💌"); } });
}

function handleDeepLink(url) {
  const toTab = url.searchParams.get("tab");
  if (toTab && TABS.some((t) => t.id === toTab)) {
    history.replaceState(null, "", location.pathname);
    if (state.me?.couple_id) switchTab(toTab);
    return;
  }
  let game = url.searchParams.get("game");
  // Daily Snap is part of LockIt now: old notification links go there.
  if (game === "snap") { history.replaceState(null, "", location.pathname); if (state.me?.couple_id) switchTab("lockit"); return; }
  if (game) {
    history.replaceState(null, "", location.pathname);
    if (state.me?.couple_id) {
      tab = "games";
      renderShell();
      openGame(game, { rerender: renderShell }, { round: url.searchParams.get("round") || undefined });
    }
    return;
  }
  if (url.searchParams.get("lockit") === "now") {
    history.replaceState(null, "", location.pathname);
    if (state.me?.couple_id) {
      tab = "lockit";
      refresh().then(() => startCamera());
    }
  }
}

function subscribeLive() {
  if (channel || !state.me?.couple_id) return;
  const cid = state.me.couple_id;
  channel = sb.channel("couple-" + cid)
    .on("postgres_changes", { event: "*", schema: "public", table: "lockit_photos", filter: `couple_id=eq.${cid}` }, () => refresh())
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: `couple_id=eq.${cid}` }, () => refresh())
    // Your person did something (took a turn, posted, left…): refresh what's waiting.
    .on("broadcast", { event: "ping" }, () => refresh())
    .subscribe();
  live.ping = () => channel?.send({ type: "broadcast", event: "ping", payload: {} }).catch?.(() => {});
}
function unsubscribeLive() {
  if (channel) { sb.removeChannel(channel); channel = null; }
  live.ping = () => {};
}

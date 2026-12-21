// What's waiting for you (and for them): drives the red badges, the app icon count and the Home tab.
import { sb, state } from "./api.js";
import { h } from "./ui.js";

export const inbox = { me: [], them: [], loaded: false, unavailable: false };

/** Which game (or LockIt) each kind of item belongs to. */
export const AREA = {
  lockit_live: "lockit", lockit_photo: "lockit",
  words: "words", know: "know", know_judge: "know",
  word: "word", quiz: "quiz", quiz_about: "quiz", doodle: "doodle", pool: "pool",
};
export const EMOJI = { lockit_live: "⏱️", lockit_photo: "📸", words: "✍️", know: "💞", know_judge: "💞", word: "🟪", quiz: "⚡", quiz_about: "💭", doodle: "🎨", pool: "🎱" };

const listeners = new Set();
/** Call fn whenever the inbox changes. Returns an unsubscribe function. */
export function onInbox(fn) { listeners.add(fn); return () => listeners.delete(fn); }

let loading = null;
export function loadInbox() {
  if (loading) return loading;
  if (!state.me?.couple_id) {
    Object.assign(inbox, { me: [], them: [], loaded: true });
    changed();
    return Promise.resolve(inbox);
  }
  loading = (async () => {
    const { data, error } = await sb.rpc("my_inbox");
    if (error) {
      // together.sql hasn't been run yet: keep the app working without badges.
      console.warn("inbox", error.message);
      inbox.unavailable = true;
      return inbox;
    }
    inbox.unavailable = false;
    inbox.me = data.filter((r) => r.who === "me");
    inbox.them = data.filter((r) => r.who === "them");
    inbox.loaded = true;
    changed();
    return inbox;
  })().catch((e) => { console.warn("inbox", e); return inbox; }).finally(() => { loading = null; });
  return loading;
}

function changed() {
  paintBadges();
  setIconBadge(inbox.me.length);
  for (const fn of listeners) { try { fn(inbox); } catch (e) { console.warn(e); } }
}

/** How many things are waiting for me in an area: "all", "games", "lockit" or a game's name. */
export function countFor(area) {
  return inbox.me.filter((i) => area === "all" || (area === "games" ? AREA[i.kind] !== "lockit" : AREA[i.kind] === area)).length;
}

/** A red count bubble that keeps itself up to date. */
export function badge(area, extra = "") {
  const el = h("span", { class: "redcount " + extra, "data-badge": area, "aria-label": "waiting" });
  paintOne(el);
  return el;
}
function paintOne(el) {
  const n = countFor(el.dataset.badge);
  el.textContent = n > 9 ? "9+" : String(n);
  el.hidden = !n;
}
export function paintBadges() {
  document.querySelectorAll("[data-badge]").forEach(paintOne);
}

function setIconBadge(n) {
  try {
    if (n) navigator.setAppBadge?.(n)?.catch?.(() => {});
    else navigator.clearAppBadge?.()?.catch?.(() => {});
  } catch { /* not supported */ }
}

/** Where tapping an item takes you. */
export function linkFor(i) {
  switch (i.kind) {
    case "lockit_live": return "./?lockit=now";
    case "lockit_photo": return "./?tab=lockit";
    case "words": return "./?game=words";
    case "know": case "know_judge": return "./?game=know";
    case "word": return "./?game=word";
    case "quiz": case "quiz_about": return `./?game=quiz&round=${i.ref}`;
    case "doodle": return `./?game=doodle&round=${i.ref}`;
    case "pool": return `./?game=pool&round=${i.ref}`;
    default: return "./";
  }
}

/** One line about an item. who: "me" (waiting for me) or "them" (waiting for my person). */
export function labelFor(i, who, name = state.partner?.display_name || "Your person") {
  const q = i.info ? `“${i.info}”` : "";
  if (who === "me") {
    switch (i.kind) {
      case "lockit_live": return "LockIt is live! Show them what you're up to";
      case "lockit_photo": return `New LockIt from ${name}` + (i.info ? `: ${i.info}` : "");
      case "words": return `${name} wrote their words from the day. Write yours to read it`;
      case "know": return `${name} answered today's questions. Your turn to guess`;
      case "know_judge": return `${name} wrote in ${i.info === "1" ? "a guess" : "guesses"} about you. Mark ${i.info === "1" ? "it" : "them"}`;
      case "word": return `${name} finished today's word. Can you beat them?`;
      case "quiz": return `${name}'s quiz ${q} is waiting`.replace("  ", " ");
      case "quiz_about": return `How well do you know ${name}? Their answers are in`;
      case "doodle": return `${name} drew something. Guess it!`;
      case "pool": return `Your shot in pool`;
    }
  } else {
    switch (i.kind) {
      case "lockit_live": return `LockIt is live. Waiting for ${name}'s photo`;
      case "words": return `Your words are in. Waiting for ${name}'s`;
      case "know": return `${name} hasn't guessed your answers yet`;
      case "know_judge": return `${name} needs to mark your written guesses`;
      case "word": return `You've done today's word. ${name} hasn't`;
      case "quiz": return `${name} hasn't played your quiz ${q} yet`.replace("  ", " ");
      case "quiz_about": return `${name} hasn't guessed your answers yet`;
      case "doodle": return `Your drawing is waiting for ${name}'s guess`;
      case "pool": return `${name}'s shot in pool`;
    }
  }
  return "Something's waiting";
}

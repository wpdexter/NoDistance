// Turning on notifications for this phone.
import { sb, cfg, uid } from "./api.js";
import { isIOS, isStandalone } from "./ui.js";

export function pushSupport() {
  if (isIOS && !isStandalone()) return { ok: false, why: "Add NoDistance to your Home Screen first, then open it from there." };
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { ok: false, why: "This browser can't do notifications. On iPhone you need iOS 16.4 or newer." };
  }
  if (!cfg.vapidPublicKey || /YOUR-/.test(cfg.vapidPublicKey)) return { ok: false, why: "The VAPID public key is missing from config.js." };
  return { ok: true };
}

export async function pushStatus() {
  const s = pushSupport();
  if (!s.ok) return { on: false, ...s };
  if (Notification.permission === "denied") {
    return { on: false, ok: false, why: "Notifications are blocked. Turn them on in iPhone Settings → Notifications → NoDistance." };
  }
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return { on: Boolean(sub) && Notification.permission === "granted", ok: true };
}

/** Must be called from a tap (iOS only shows the permission prompt after a user gesture). */
export async function enablePush() {
  const s = pushSupport();
  if (!s.ok) throw new Error(s.why);
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications weren't allowed");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.vapidPublicKey) });
  }
  await saveSubscription(sub);
}

/** Re-save on every launch: subscriptions can change and this keeps the server's copy fresh. */
export async function syncSubscription() {
  try {
    if (!pushSupport().ok || Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) await saveSubscription(sub);
  } catch (e) { console.warn(e); }
}

async function saveSubscription(sub) {
  const j = sub.toJSON();
  const { error } = await sb.from("push_subscriptions").upsert(
    { user_id: uid(), endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth },
    { onConflict: "endpoint" },
  );
  if (error) throw error;
}

export async function forgetThisDevice() {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
      await sub.unsubscribe();
    }
  } catch (e) { console.warn(e); }
}

function b64ToBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

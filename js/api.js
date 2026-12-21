// Everything that talks to Supabase lives here.
import { myTz } from "./ui.js";

export const cfg = window.LOCKIT_CONFIG || {};
export const configured = Boolean(
  cfg.supabaseUrl && cfg.supabaseKey && !/YOUR-/.test(cfg.supabaseUrl + cfg.supabaseKey) && window.supabase,
);

export const sb = configured
  ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    })
  : null;

/** The whole app state. Views read from this; loadAll() refreshes it. */
export const state = {
  session: null,
  me: null,
  partner: null,
  couple: null,
  photos: [],
  prompts: [],
};

export const uid = () => state.session?.user?.id;

export async function loadAll() {
  const { data: profiles, error } = await sb.from("profiles").select("*");
  if (error) throw error;
  state.me = profiles.find((p) => p.id === uid()) || null;
  state.partner = profiles.find((p) => p.id !== uid()) || null;

  // Keep my timezone current (handy when one of you travels).
  const tz = myTz();
  if (state.me && state.me.tz !== tz) {
    await sb.from("profiles").update({ tz }).eq("id", uid());
    state.me.tz = tz;
  }

  if (!state.me?.couple_id) {
    Object.assign(state, { couple: null, photos: [], prompts: [], partner: null });
    return;
  }
  const [couple, photos, prompts] = await Promise.all([
    sb.from("couples").select("*").eq("id", state.me.couple_id).single(),
    sb.from("lockit_photos").select("*").order("taken_at", { ascending: false }).limit(150),
    sb.from("lockit_prompts").select("*").order("fires_at", { ascending: false }).limit(30),
  ]);
  for (const r of [couple, photos, prompts]) if (r.error) throw r.error;
  state.couple = couple.data;
  state.photos = photos.data;
  state.prompts = prompts.data;
  await signUrls(state.photos.map((p) => p.storage_path));
}

// ---------- photo URLs (private bucket → short-lived signed links) ----------
const urlCache = new Map();
export async function signUrls(paths) {
  const missing = [...new Set(paths)].filter((p) => !(urlCache.get(p)?.exp > Date.now()));
  if (!missing.length) return;
  const { data } = await sb.storage.from("lockit").createSignedUrls(missing, 3600);
  for (const d of data || []) {
    if (d.signedUrl) urlCache.set(d.path, { url: d.signedUrl, exp: Date.now() + 50 * 60_000 });
  }
}
export const photoUrl = (path) => urlCache.get(path)?.url || "";

// ---------- actions ----------
export async function postPhoto(blob, caption) {
  const path = `${state.me.couple_id}/${uid()}/${crypto.randomUUID()}.jpg`;
  const up = await sb.storage.from("lockit").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" });
  if (up.error) throw up.error;
  const { data, error } = await sb.from("lockit_photos")
    .insert({ couple_id: state.me.couple_id, user_id: uid(), storage_path: path, caption: caption || null })
    .select().single();
  if (error) throw error;
  urlCache.set(path, { url: URL.createObjectURL(blob), exp: Date.now() + 50 * 60_000 });
  state.photos.unshift(data);
  notify({ type: "photo", photo_id: data.id });
  return data;
}

export async function deletePhoto(photo) {
  const { error } = await sb.from("lockit_photos").delete().eq("id", photo.id);
  if (error) throw error;
  await sb.storage.from("lockit").remove([photo.storage_path]);
  state.photos = state.photos.filter((p) => p.id !== photo.id);
}

export async function react(photo, emoji) {
  const next = photo.reaction === emoji ? "" : emoji;
  const { error } = await sb.rpc("react_to_photo", { photo: photo.id, emoji: next });
  if (error) throw error;
  photo.reaction = next || null;
  if (next) notify({ type: "reaction", photo_id: photo.id });
}

/** Set by the app once it's listening: tells my person's open app that something changed. */
export const live = { ping: () => {} };

/** Ask the server to push something to my partner (or me, for "test"). Never throws. */
export async function notify(body) {
  if (body?.type !== "test") { try { live.ping(); } catch { /* ignore */ } }
  try {
    const { data, error } = await sb.functions.invoke("api/notify", { body });
    if (error) throw error;
    return data;
  } catch (e) {
    console.warn("notify failed", e);
    return { ok: false, error: String(e?.message || e) };
  }
}

// ---------- LockIt timing ----------
/** Today's (already-fired) LockIt for the couple, if any, plus whether it's still live. */
export function todaysPrompt() {
  if (!state.couple) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: state.couple.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.now());
  const p = state.prompts.find((x) => x.prompt_date === today);
  if (!p) return null;
  const firesAt = Date.parse(p.fires_at);
  const endsAt = firesAt + state.couple.response_minutes * 60_000;
  return { ...p, firesAt, endsAt, live: Date.now() < endsAt };
}

/** The most recent prompt that is still live (even if it was technically "yesterday" in the home timezone). */
export function livePrompt() {
  if (!state.couple) return null;
  const p = state.prompts[0];
  if (!p) return null;
  const firesAt = Date.parse(p.fires_at);
  const endsAt = firesAt + state.couple.response_minutes * 60_000;
  return Date.now() < endsAt ? { ...p, firesAt, endsAt, live: true } : null;
}

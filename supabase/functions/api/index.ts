// ============================================================
//  Closer — server function (Supabase Edge Function named "api")
//
//  Routes:
//    POST /api/tick     – run every 5 min by a cron job: schedules each day's random
//                         LockIt time and sends the notifications when it arrives,
//                         plus turn reminders and the evening "still waiting" summary.
//    POST /api/notify   – called by the app (signed in): tell your partner about a new
//                         photo / reaction, send a nudge, or send yourself a test push.
//    GET  /api/widget   – used by the Scriptable home-screen widget: returns your
//                         partner's latest photo for a secret widget token.
//
//  Secrets to set (Edge Functions → Secrets):
//    VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (your app's https address), CRON_SECRET
//  SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
// ============================================================

import { createClient } from "jsr:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "tick") {
      if (!env("CRON_SECRET") || req.headers.get("x-cron-secret") !== env("CRON_SECRET")) {
        return json({ error: "bad cron secret" }, 401);
      }
      return json(await tick(Date.now()));
    }
    if (route === "notify") return json(await notify(req));
    if (route === "widget") return json(await widget(new URL(req.url).searchParams.get("token") ?? ""));
    return json({ ok: true, hello: "Closer server is running" });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message ?? e) }, 400);
  }
});

// ------------------------------------------------------------
//  Daily random LockIt
// ------------------------------------------------------------

type Couple = { id: string; tz: string; window_start: number; window_end: number; response_minutes: number };
type Profile = { id: string; couple_id: string; tz: string; display_name: string; remind_turns?: boolean; evening_summary?: boolean };

async function tick(now: number) {
  const { data: couples, error: e1 } = await db.from("couples").select("id,tz,window_start,window_end,response_minutes");
  if (e1) throw e1;
  // "*" so this keeps working if together.sql hasn't been run yet (no reminder settings then).
  const { data: profiles, error: e2 } = await db.from("profiles").select("*").not("couple_id", "is", null);
  if (e2) throw e2;

  let scheduled = 0, fired = 0, reminded = 0;
  for (const c of (couples ?? []) as Couple[]) {
    const members = ((profiles ?? []) as Profile[]).filter((p) => p.couple_id === c.id);
    if (members.length < 2) continue;

    // 1) Make sure today (in the couple's home timezone) has a secret random time.
    const today = localDate(now, c.tz);
    const { data: existing } = await db.from("lockit_prompts").select("id").eq("couple_id", c.id).eq("prompt_date", today).maybeSingle();
    if (!existing) {
      const at = pickRandomTime(today, c, members, now);
      if (at !== null) {
        const { error } = await db.from("lockit_prompts").insert({ couple_id: c.id, prompt_date: today, fires_at: new Date(at).toISOString() });
        if (!error) scheduled++;
      }
    }

    // 2) Fire anything that is due. Claim it first so two overlapping ticks can't double-send.
    const { data: due } = await db.from("lockit_prompts").update({ sent: true })
      .eq("couple_id", c.id).eq("sent", false).lte("fires_at", new Date(now).toISOString())
      .select("*"); // "*" so this works before daily.sql adds the prompt column
    for (const p of due ?? []) {
      const lateBy = now - Date.parse(p.fires_at);
      if (lateBy > c.response_minutes * 60_000) continue; // server was asleep — don't send a stale alert
      for (const m of members) {
        const partner = members.find((x) => x.id !== m.id)!;
        await sendToUser(m.id, {
          title: p.theme ? `📸 LockIt: ${p.theme}` : "📸 Time to LockIt!",
          body: p.theme
            ? `You've got ${c.response_minutes} minutes. Show ${partner.display_name}!`
            : `You've got ${c.response_minutes} minutes. Show ${partner.display_name} what you're up to.`,
          url: "./?lockit=now",
          tag: "lockit-" + p.id,
        });
      }
      fired++;
    }

    // 3) Turn reminders and the evening summary.
    for (const m of members) {
      const partner = members.find((x) => x.id !== m.id)!;
      try { if (await remind(m, partner, c, now)) reminded++; }
      catch (e) { console.error("remind", m.id, e); }
    }
  }
  await db.from("push_log").delete().lt("sent_at", new Date(now - 14 * 86_400_000).toISOString());
  return { ok: true, scheduled, fired, reminded };
}

async function remind(m: Profile, partner: Profile, c: Couple, now: number) {
  if (m.remind_turns === false && m.evening_summary === false) return false;
  const hour = localHour(now, m.tz);
  if (hour < c.window_start || hour >= c.window_end) return false;
  const { data: items, error } = await db.rpc("inbox_for", { u: m.id });
  if (error || !items?.length) return false;
  const { data: log } = await db.from("push_log").select("key").eq("user_id", m.id)
    .gte("sent_at", new Date(now - 3 * 86_400_000).toISOString());
  const p = plan({
    items: items as InboxItem[], partner: partner.display_name, now, hour, today: localDate(now, m.tz),
    window: [c.window_start, c.window_end], remindTurns: m.remind_turns !== false, eveningSummary: m.evening_summary !== false,
    sent: new Set((log ?? []).map((r: { key: string }) => r.key)),
  });
  if (!p) return false;
  // Claim the keys first, so two overlapping ticks can't both send.
  const { data: claimed } = await db.from("push_log")
    .upsert(p.keys.map((key) => ({ user_id: m.id, key })), { onConflict: "user_id,key", ignoreDuplicates: true })
    .select("key");
  if (!claimed?.length) return false;
  await sendToUser(m.id, p.push, items.length);
  return true;
}

/** A random 5-minute slot inside the couple's window, preferring times when you're BOTH awake. */
export function pickRandomTime(dateStr: string, c: Couple, members: { tz: string }[], now: number): number | null {
  const all: number[] = [];
  for (let h = c.window_start; h < c.window_end; h++) {
    for (let m = 0; m < 60; m += 5) {
      const t = zonedToUtc(dateStr, h, m, c.tz);
      if (t > now + 60_000) all.push(t);
    }
  }
  const bothAwake = all.filter((t) => members.every((p) => {
    const h = localHour(t, p.tz);
    return h >= c.window_start && h < c.window_end;
  }));
  const pool = bothAwake.length ? bothAwake : all;
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    const opts = { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" } as const;
    try { f = new Intl.DateTimeFormat("en-US", { ...opts, timeZone: tz }); }
    catch { f = new Intl.DateTimeFormat("en-US", { ...opts, timeZone: "UTC" }); }
    formatters.set(tz, f);
  }
  return f;
}
function parts(ms: number, tz: string) {
  const p = formatter(tz).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return { y: g("year"), mo: g("month"), d: g("day"), h: g("hour") % 24, mi: g("minute"), s: g("second") };
}
export function localDate(ms: number, tz: string) {
  const { y, mo, d } = parts(ms, tz);
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export function localHour(ms: number, tz: string) { return parts(ms, tz).h; }
function offset(ms: number, tz: string) {
  const { y, mo, d, h, mi, s } = parts(ms, tz);
  return Date.UTC(y, mo - 1, d, h, mi, s) - Math.floor(ms / 1000) * 1000;
}
export function zonedToUtc(dateStr: string, h: number, m: number, tz: string) {
  const [Y, M, D] = dateStr.split("-").map(Number);
  const guess = Date.UTC(Y, M - 1, D, h, m);
  const first = guess - offset(guess, tz);
  return guess - offset(first, tz);
}

// ------------------------------------------------------------
//  Turn reminders and the evening summary: what (if anything) to push to one person.
//  (Plain functions with no database access, so they can be tested on their own.)
// ------------------------------------------------------------
// reminders:start
export type InboxItem = { kind: string; ref: string; since: string; info: string | null };
export type Push = { title: string; body: string; url: string; tag: string };
export type Plan = { push: Push; keys: string[] } | null;

export const REMIND_AFTER_MS = 3 * 3600_000;   // a turn has waited this long → one reminder
export const REMIND_WITHIN_MS = 36 * 3600_000; // …but don't dig up anything older than this
export const EVENING_HOUR = 20;

// Things that are a turn to take. (A live LockIt already has its own alert, and an unseen photo isn't a turn.)
const TURNS = new Set(["words", "know", "know_judge", "word", "quiz", "quiz_about", "doodle", "pool"]);

export const reminderKey = (i: InboxItem) => `r:${i.kind}:${i.ref}`;

/** One item, written as a push of its own. */
export function single(i: InboxItem, partner: string): Push {
  switch (i.kind) {
    case "words": return { title: `✍️ ${partner} wrote their words from the day`, body: "Write yours to see what they wrote.", url: "./?game=words", tag: "words" };
    case "know": return { title: `💞 ${partner} answered today's questions`, body: "Answer yours, then guess theirs.", url: "./?game=know", tag: "know" };
    case "know_judge": return { title: `💞 ${partner} guessed your answers`, body: "Some are written in. Mark them right or wrong.", url: "./?game=know", tag: "know" };
    case "word": return { title: `🟪 ${partner} finished today's word`, body: "Your turn. Can you beat them?", url: "./?game=word", tag: "remind-word" };
    case "quiz": return { title: `⚡ ${partner}'s quiz is waiting`, body: i.info ? `“${i.info}”, your turn to play.` : "Your turn to play.", url: `./?game=quiz&round=${i.ref}`, tag: "quiz-" + i.ref };
    case "quiz_about": return { title: `💭 How well do you know ${partner}?`, body: "Their answers are in. Your turn to guess.", url: `./?game=quiz&round=${i.ref}`, tag: "quiz-" + i.ref };
    case "doodle": return { title: `🎨 ${partner}'s drawing is waiting`, body: "Can you guess what it is?", url: `./?game=doodle&round=${i.ref}`, tag: "doodle-" + i.ref };
    case "pool": return { title: "🎱 Your shot", body: `${partner} is waiting on you at the pool table.`, url: `./?game=pool&round=${i.ref}`, tag: "pool-" + i.ref };
    default: return { title: `💗 ${partner} is waiting on you`, body: "", url: "./", tag: "reminder" };
  }
}

/** A short phrase for a list: "your shot in pool", "2 drawings to guess". */
export function phrase(kind: string, n: number) {
  switch (kind) {
    case "words": return "today's words from the day";
    case "know": return "today's questions";
    case "know_judge": return "guesses to mark";
    case "word": return "today's word";
    case "quiz": return n > 1 ? `${n} quizzes` : "a quiz";
    case "quiz_about": return n > 1 ? `${n} “how well do you know me?” quizzes` : "a “how well do you know me?”";
    case "doodle": return n > 1 ? `${n} drawings to guess` : "a drawing to guess";
    case "pool": return n > 1 ? `your shot in ${n} pool games` : "your shot in pool";
    default: return "something";
  }
}

export function listOf(items: InboxItem[]) {
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.kind, (counts.get(i.kind) ?? 0) + 1);
  const parts = [...counts].map(([k, n]) => phrase(k, n));
  const text = parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0] ?? "";
  return text.charAt(0).toUpperCase() + text.slice(1) + ".";
}

/**
 * What to send this person now, if anything.
 *   hour:      their local hour
 *   today:     their local date (YYYY-MM-DD), for the evening summary's key
 *   window:    the couple's LockIt hours; nothing is sent outside them
 *   sent:      keys already in push_log for this person
 */
export function plan(opts: {
  items: InboxItem[]; partner: string; now: number; hour: number; today: string;
  window: [number, number]; remindTurns: boolean; eveningSummary: boolean; sent: Set<string>;
}): Plan {
  const { items, partner, now, hour, today, window, sent } = opts;
  if (hour < window[0] || hour >= window[1]) return null;
  const turns = items.filter((i) => TURNS.has(i.kind) && now - Date.parse(i.since) < REMIND_WITHIN_MS);

  const evening = Math.min(EVENING_HOUR, window[1] - 1);
  const eveningKey = `e:${today}`;
  if (opts.eveningSummary && hour === evening && turns.length && !sent.has(eveningKey)) {
    return {
      push: turns.length === 1
        ? { ...single(turns[0], partner), title: "🌙 " + single(turns[0], partner).title.replace(/^\S+\s/, "") }
        : { title: `🌙 Still waiting for you`, body: listOf(turns), url: "./", tag: "evening" },
      keys: [eveningKey, ...turns.map(reminderKey)],
    };
  }

  if (!opts.remindTurns) return null;
  const due = turns.filter((i) => now - Date.parse(i.since) >= REMIND_AFTER_MS && !sent.has(reminderKey(i)));
  if (!due.length) return null;
  return {
    push: due.length === 1 ? single(due[0], partner) : { title: `💗 ${partner} is waiting on you`, body: listOf(due), url: "./", tag: "reminder" },
    keys: due.map(reminderKey),
  };
}
// reminders:end

// ------------------------------------------------------------
//  App → partner notifications
// ------------------------------------------------------------

async function notify(req: Request) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth, error } = await db.auth.getUser(jwt);
  if (error || !auth?.user) throw new Error("Not signed in");
  const meId = auth.user.id;
  const body = await req.json().catch(() => ({}));

  const { data: me } = await db.from("profiles").select("id,couple_id,display_name").eq("id", meId).single();
  if (body.type === "test") {
    const n = await sendToUser(meId, { title: "It works! 🎉", body: "Notifications are set up on this phone.", url: "./" });
    return { ok: true, sent: n };
  }
  if (!me?.couple_id) throw new Error("Not paired yet");
  const { data: partner } = await db.from("profiles").select("id,display_name").eq("couple_id", me.couple_id).neq("id", meId).maybeSingle();
  if (!partner) return { ok: true, sent: 0 };

  let msg: Record<string, string> | null = null;
  if (body.type === "photo" || body.type === "reaction") {
    const { data: photo } = await db.from("lockit_photos").select("id,user_id,couple_id,caption,on_time,reaction").eq("id", body.photo_id).single();
    if (!photo || photo.couple_id !== me.couple_id) throw new Error("Photo not found");
    if (body.type === "photo" && photo.user_id === meId) {
      msg = {
        title: `📸 ${me.display_name} sent a LockIt`,
        body: photo.caption || (photo.on_time ? "Right on time ⚡" : "Tap to see it"),
        url: "./", tag: "photo-" + photo.id,
      };
    }
    if (body.type === "reaction" && photo.user_id === partner.id && photo.reaction) {
      msg = { title: `${photo.reaction} ${me.display_name} reacted to your LockIt`, body: "", url: "./", tag: "react-" + photo.id };
    }
  }
  if (body.type === "nudge") {
    msg = { title: `💗 ${me.display_name} is thinking of you`, body: "", url: "./", tag: "nudge" };
  }
  // Games compose their own text ("your turn", "got it in 3"…). Only ever sent to your partner,
  // and links can only point inside the app.
  if (body.type === "game") {
    const title = String(body.title ?? "").slice(0, 80).trim();
    if (!title) throw new Error("Missing title");
    const url = typeof body.url === "string" && /^\.\/(\?[\w=&-]*)?$/.test(body.url) ? body.url : "./";
    msg = {
      title,
      body: String(body.body ?? "").slice(0, 160),
      url,
      tag: String(body.tag ?? "game").replace(/[^\w-]/g, "").slice(0, 40) || "game",
    };
  }
  if (!msg) throw new Error("Nothing to send");
  return { ok: true, sent: await sendToUser(partner.id, msg) };
}

// ------------------------------------------------------------
//  Home-screen widget (Scriptable)
// ------------------------------------------------------------

async function widget(token: string) {
  if (token.length < 32) throw new Error("Missing widget token");
  const { data: t } = await db.from("widget_tokens").select("user_id").eq("token", token).maybeSingle();
  if (!t) throw new Error("Unknown widget token");
  const { data: me } = await db.from("profiles").select("couple_id").eq("id", t.user_id).single();
  if (!me?.couple_id) return { name: null, url: null };
  const { data: partner } = await db.from("profiles").select("id,display_name").eq("couple_id", me.couple_id).neq("id", t.user_id).maybeSingle();
  if (!partner) return { name: null, url: null };
  const { data: photo } = await db.from("lockit_photos").select("storage_path,caption,taken_at,on_time")
    .eq("user_id", partner.id).order("taken_at", { ascending: false }).limit(1).maybeSingle();
  if (!photo) return { name: partner.display_name, url: null };
  const { data: signed } = await db.storage.from("lockit").createSignedUrl(photo.storage_path, 3600);
  return { name: partner.display_name, url: signed?.signedUrl ?? null, caption: photo.caption, taken_at: photo.taken_at, on_time: photo.on_time };
}

// ------------------------------------------------------------
//  Web Push (RFC 8030 / 8291 / 8292) using only Web Crypto
// ------------------------------------------------------------

/** How many things are waiting for someone: shown as the red number on the app icon. */
async function badgeFor(userId: string) {
  const { data, error } = await db.rpc("inbox_for", { u: userId });
  return error ? undefined : (data ?? []).length;
}

async function sendToUser(userId: string, msg: Record<string, string>, badge?: number) {
  const { data: subs } = await db.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id", userId);
  if (!subs?.length) return 0;
  const payload: Record<string, unknown> = { ...msg };
  const n = badge ?? await badgeFor(userId);
  if (n !== undefined) payload.badge = n;
  let ok = 0;
  for (const s of subs ?? []) {
    try {
      const res = await sendWebPush(s, JSON.stringify(payload), {
        publicKey: env("VAPID_PUBLIC_KEY"), privateKey: env("VAPID_PRIVATE_KEY"), subject: env("VAPID_SUBJECT") || "https://example.com",
      });
      if (res.status === 404 || res.status === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
      else if (res.ok) ok++;
      else console.error("push failed", res.status, await res.text());
    } catch (e) { console.error("push error", e); }
  }
  return ok;
}

type Sub = { endpoint: string; p256dh: string; auth: string };
type Vapid = { publicKey: string; privateKey: string; subject: string };

export async function sendWebPush(sub: Sub, payload: string, vapid: Vapid, fetchImpl: typeof fetch = fetch) {
  const jwt = await vapidJwt(new URL(sub.endpoint).origin, vapid);
  const body = await encryptPayload(new TextEncoder().encode(payload), b64uDecode(sub.p256dh), b64uDecode(sub.auth));
  return fetchImpl(sub.endpoint, {
    method: "POST",
    headers: {
      TTL: "3600",
      Urgency: "high",
      "Content-Type": "application/octet-stream",
      "Content-Encoding": "aes128gcm",
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
    },
    body,
  });
}

export async function vapidJwt(audience: string, vapid: Vapid) {
  const pub = b64uDecode(vapid.publicKey);
  const key = await crypto.subtle.importKey("jwk", {
    kty: "EC", crv: "P-256", d: vapid.privateKey,
    x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)), ext: true,
  }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o: unknown) => b64uEncode(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: vapid.subject })}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned)));
  return `${unsigned}.${b64uEncode(sig)}`;
}

export async function encryptPayload(plain: Uint8Array, uaPublic: Uint8Array, authSecret: Uint8Array) {
  const te = new TextEncoder();
  const local = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));

  const prkKey = await hmac(authSecret, ecdh);
  const ikm = await hmac(prkKey, concat(te.encode("WebPush: info\0"), uaPublic, asPublic, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(te.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(te.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);

  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(plain, new Uint8Array([2]))));
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data as BufferSource));
}
function concat(...arrs: Uint8Array[]) {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let i = 0;
  for (const a of arrs) { out.set(a, i); i += a.length; }
  return out;
}
export function b64uDecode(s: string) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
export function b64uEncode(a: Uint8Array) {
  let s = "";
  for (const x of a) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Daily Snap: one theme a day for both of you. Snap yours; theirs unlocks once you've both posted.
import { sb, state, uid, notify, signUrls, photoUrl } from "../api.js";
import { h, mount, toast, busy, localDate } from "../ui.js";
import { THEMES } from "./snap-themes.js";

const EPOCH = Date.UTC(2026, 0, 1);
const EMOJI = ["❤️", "😍", "😂", "🥹", "🔥", "😮"];

// ---------- pure helpers (exported for tests) ----------

export function dayNumber(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - EPOCH) / 864e5);
}
export function shiftDay(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function seedFrom(s) { let x = 2166136261; for (const ch of s) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; }
function shuffled(arr, seed) {
  const a = arr.slice();
  let t = seed;
  const rnd = () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Today's theme for this couple: their own order through the list, so no repeats for months. */
export function themeFor(coupleId, dateStr) {
  const order = shuffled(THEMES, seedFrom("snap:" + coupleId));
  const n = dayNumber(dateStr);
  return order[((n % order.length) + order.length) % order.length];
}

/** Days in a row you've both posted, counting back from today (or from yesterday if today isn't done yet). */
export function streak(bothDates, today) {
  const both = new Set(bothDates);
  let d = both.has(today) ? today : shiftDay(today, -1), n = 0;
  while (both.has(d)) { n++; d = shiftDay(d, -1); }
  return n;
}

export const todayStr = () => localDate(Date.now(), state.couple?.tz || "UTC");

// ---------- data ----------

export async function loadSnaps(days = 120) {
  const today = todayStr();
  const [rows, done] = await Promise.all([
    sb.from("snaps").select("*").gte("snap_date", shiftDay(today, -days)).order("snap_date", { ascending: false }),
    sb.rpc("snap_partner_done", { d: today }),
  ]);
  if (rows.error) throw rows.error;
  const byDate = new Map();
  for (const s of rows.data) {
    if (!byDate.has(s.snap_date)) byDate.set(s.snap_date, {});
    byDate.get(s.snap_date)[s.user_id === uid() ? "me" : "them"] = s;
  }
  const bothDates = [...byDate].filter(([, v]) => v.me && v.them).map(([d]) => d);
  return { today, byDate, theyDidToday: Boolean(done.data), streak: streak(bothDates, today), rows: rows.data };
}

async function postSnap(blob, caption, theme) {
  const path = `snaps/${state.me.couple_id}/${uid()}/${crypto.randomUUID()}.jpg`;
  const up = await sb.storage.from("lockit").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" });
  if (up.error) throw up.error;
  const { data, error } = await sb.from("snaps")
    .insert({ couple_id: state.me.couple_id, user_id: uid(), snap_date: todayStr(), theme, storage_path: path, caption: caption || null })
    .select().single();
  if (error) {
    await sb.storage.from("lockit").remove([path]);
    if (error.code === "23505") throw new Error("You've already posted today's snap");
    throw error;
  }
  return data;
}

// ---------- screen ----------

export async function openSnaps({ onClose } = {}) {
  const root = h("div", { class: "overlay-full game snaps" });
  const body = h("div", { class: "sbody" });
  const close = () => { document.removeEventListener("visibilitychange", onVis); root.remove(); onClose?.(); };
  mount(root, h("div", { class: "bar" },
    h("button", { class: "round", onclick: close, "aria-label": "Close" }, "✕"),
    h("div", { class: "dtitle" }, "Daily Snap"),
    h("span", { style: { width: "44px" } })), body);
  document.body.append(root);
  const pName = state.partner?.display_name || "your person";
  const onVis = () => { if (document.visibilityState === "visible") show(); };
  document.addEventListener("visibilitychange", onVis);

  async function show(reveal = false) {
    let data;
    try { data = await loadSnaps(); } catch (e) { console.error(e); return mount(body, h("div", { class: "muted center", style: { marginTop: "40px" } }, "Couldn't load your snaps. Check your connection.")); }
    await signUrls(data.rows.map((s) => s.storage_path));
    const { today, byDate } = data;
    const theme = themeFor(state.me.couple_id, today);
    const t = byDate.get(today) || {};
    const mine = t.me, theirs = t.them, theyDid = data.theyDidToday;

    const take = () => {
      import("../views/camera.js").then(({ openCamera }) => openCamera({
        banner: `📷 ${theme}`,
        send: async (blob, caption) => {
          await postSnap(blob, caption, theme);
          notify(theyDid
            ? { type: "game", title: `📷 ${state.me.display_name} posted today's snap`, body: `“${theme}”: you can both see each other's now 💞`, url: "./?game=snap", tag: "snap-" + today }
            : { type: "game", title: `📷 ${state.me.display_name} did today's snap`, body: `“${theme}”. Post yours to see theirs!`, url: "./?game=snap", tag: "snap-" + today });
        },
        onSent: () => { toast(theyDid ? "Posted! Here's theirs 💞" : "Posted 💌"); show(theyDid); },
      }));
    };

    const myTile = mine
      ? photoTile(mine, "You", { retake: !theyDid && !theirs ? async () => {
          if (!confirm("Delete this one and take another?")) return;
          await sb.storage.from("lockit").remove([mine.storage_path]);
          const { error } = await sb.from("snaps").delete().eq("id", mine.id);
          if (error) return toast(error.message);
          take();
        } : null })
      : h("button", { class: "stile empty mine", onclick: take }, h("div", { class: "scam" }, "📷"), h("b", {}, "Take yours"));
    const theirTile = theirs
      ? photoTile(theirs, pName, { react: true, reveal })
      : h("div", { class: "stile empty" + (theyDid ? " locked" : "") },
          h("div", { class: "scam" }, theyDid ? "🔒" : "⏳"),
          h("b", {}, theyDid ? `${pName} has posted!` : `${pName} hasn't posted yet`),
          h("span", {}, theyDid ? "Post yours to unlock it" : mine ? "You'll see it as soon as they do" : ""));

    const nudge = mine && !theyDid ? h("button", { class: "btn ghost", onclick: (e) => busy(e.currentTarget, async () => {
      const key = "snap-nudge-" + today;
      if (Date.now() - Number(localStorage.getItem(key) || 0) < 3 * 3600e3) return toast("You nudged them already, give them a bit 😉");
      localStorage.setItem(key, String(Date.now()));
      notify({ type: "game", title: `📷 ${state.me.display_name} is waiting for your snap`, body: `Today's theme: “${theme}”`, url: "./?game=snap", tag: "snap-" + today });
      toast("Nudged 👋");
    }) }, `👋 Nudge ${pName}`) : null;

    const past = [...byDate.keys()].filter((d) => d !== today).sort().reverse();
    mount(body,
      h("div", { class: "stheme" },
        h("span", { class: "muted small" }, "Today's theme"),
        h("h2", {}, theme),
        data.streak ? h("div", { class: "sstreak" }, `🔥 ${data.streak}-day streak`) : h("div", { class: "muted small" }, "Post on the same day to start a streak"),
      ),
      h("div", { class: "spair" }, myTile, theirTile),
      !mine ? h("button", { class: "btn", onclick: take }, "📷 Take today's snap") : null,
      nudge,
      past.length ? [
        h("div", { class: "section-title" }, "Your snaps"),
        past.map((d) => {
          const v = byDate.get(d);
          const th = v.me?.theme || v.them?.theme || themeFor(state.me.couple_id, d);
          return h("button", { class: "card sday", onclick: () => openDay(d, v, th) },
            h("div", { class: "sday-top" }, h("b", {}, th), h("span", { class: "muted small" }, label(d, today))),
            h("div", { class: "sday-pics" },
              v.me ? h("img", { src: photoUrl(v.me.storage_path), alt: "" }) : h("div", { class: "smiss" }, "–"),
              v.them ? h("img", { src: photoUrl(v.them.storage_path), alt: "" }) : h("div", { class: "smiss" }, "–")),
          );
        }),
      ] : null,
    );
  }

  function photoTile(s, who, { react = false, retake = null, reveal = false } = {}) {
    const reactBtn = react ? h("div", { class: "sreacts" }, EMOJI.map((e) => h("button", { class: s.reaction === e ? "on" : "", onclick: async (ev) => {
      ev.stopPropagation();
      const next = s.reaction === e ? "" : e;
      const { error } = await sb.rpc("snap_react", { s: s.id, e: next });
      if (error) return toast(error.message);
      s.reaction = next || null;
      if (next) notify({ type: "game", title: `${next} ${state.me.display_name} reacted to your snap`, body: `“${s.theme}”`, url: "./?game=snap", tag: "snap-react-" + s.id });
      ev.currentTarget.parentElement.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.textContent === s.reaction));
    } }, e))) : null;
    return h("div", { class: "stile" + (reveal ? " reveal" : "") },
      h("button", { class: "simg", onclick: () => openPhoto(s, who) }, h("img", { src: photoUrl(s.storage_path), alt: "" }),
        !react && s.reaction ? h("span", { class: "sreaction" }, s.reaction) : null),
      h("div", { class: "scap" }, h("b", {}, who), s.caption ? h("span", {}, s.caption) : null),
      reactBtn,
      retake ? h("button", { class: "link small", onclick: retake }, "Retake") : null,
    );
  }

  function openDay(d, v, th) {
    const ov = h("div", { class: "overlay-full sviewer" });
    const pane = (s, who) => s
      ? h("div", { class: "sv-pane" }, h("img", { src: photoUrl(s.storage_path), alt: "" }), h("div", { class: "sv-cap" }, h("b", {}, who), s.caption ? ` ${s.caption}` : "", s.reaction && s.user_id === uid() ? ` · ${pName} ${s.reaction}` : ""))
      : h("div", { class: "sv-pane missing" }, `${who} skipped this one`);
    mount(ov,
      h("div", { class: "bar" }, h("button", { class: "round", onclick: () => ov.remove() }, "✕"), h("div", { class: "dtitle" }, th), h("span", { style: { width: "44px" } })),
      h("div", { class: "sv-body" }, pane(v.me, "You"), pane(v.them, pName)),
    );
    document.body.append(ov);
  }

  function openPhoto(s, who) {
    const ov = h("div", { class: "overlay-full sviewer", onclick: () => ov.remove() });
    mount(ov,
      h("div", { class: "bar" }, h("button", { class: "round" }, "✕"), h("div", { class: "dtitle" }, s.theme), h("span", { style: { width: "44px" } })),
      h("div", { class: "sv-body one" }, h("div", { class: "sv-pane" }, h("img", { src: photoUrl(s.storage_path), alt: "" }), h("div", { class: "sv-cap" }, h("b", {}, who), s.caption ? ` ${s.caption}` : ""))),
    );
    document.body.append(ov);
  }

  mount(body, h("div", { class: "muted center", style: { marginTop: "40px" } }, "Loading…"));
  show();
}

function label(d, today) {
  if (d === shiftDay(today, -1)) return "Yesterday";
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

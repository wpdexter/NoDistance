// Words from the day: something you thought, heard or saw today. Theirs unlocks once you've written yours.
import { sb, state, uid, notify } from "../api.js";
import { h, mount, toast, busy, localDate, dayLabel } from "../ui.js";

export const KINDS = [
  { id: "thought", emoji: "💭", label: "Thought" },
  { id: "heard", emoji: "👂", label: "Heard" },
  { id: "saw", emoji: "👀", label: "Saw" },
];
const KIND = Object.fromEntries(KINDS.map((k) => [k.id, k]));
const EMOJI = ["❤️", "😂", "🤯", "🥺", "💯", "🤔"];
const PLACEHOLDER = {
  thought: "Something you thought about today…",
  heard: "Something you heard: a line, a fact, an overheard conversation…",
  saw: "Something you saw that stuck with you…",
};

export const todayStr = () => localDate(Date.now(), state.couple?.tz || "UTC");
export function shiftDay(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export async function loadWords(days = 60) {
  const today = todayStr();
  const [rows, done] = await Promise.all([
    sb.from("day_words").select("*").gte("word_date", shiftDay(today, -days)).order("word_date", { ascending: false }),
    sb.rpc("words_partner_done", { d: today }),
  ]);
  if (rows.error) throw rows.error;
  const byDate = new Map();
  for (const w of rows.data) {
    if (!byDate.has(w.word_date)) byDate.set(w.word_date, {});
    byDate.get(w.word_date)[w.user_id === uid() ? "me" : "them"] = w;
  }
  return { today, byDate, theyDidToday: Boolean(done.data) };
}

export async function openWords({ onClose } = {}) {
  const root = h("div", { class: "overlay-full game words" });
  const body = h("div", { class: "wbody" });
  const onVis = () => { if (document.visibilityState === "visible") show(); };
  const close = () => { document.removeEventListener("visibilitychange", onVis); root.remove(); onClose?.(); };
  mount(root, h("div", { class: "bar" },
    h("button", { class: "round", onclick: close, "aria-label": "Close" }, "✕"),
    h("div", { class: "dtitle" }, "Words from the day"),
    h("span", { style: { width: "44px" } })), body);
  document.body.append(root);
  document.addEventListener("visibilitychange", onVis);
  const pName = state.partner?.display_name || "your person";
  const me = () => state.me.display_name;
  let editing = false;

  async function show(reveal = false) {
    let data;
    try { data = await loadWords(); } catch (e) { console.error(e); return mount(body, h("div", { class: "muted center", style: { marginTop: "40px" } }, "Couldn't load. Check your connection.")); }
    const { today, byDate } = data;
    const t = byDate.get(today) || {};
    const mine = t.me, theirs = t.them, theyDid = data.theyDidToday || Boolean(theirs);

    const mineCard = !mine || editing ? composer(mine, theyDid) : entryCard(mine, "You", { edit: !theyDid ? () => { editing = true; show(); } : null });
    const theirCard = theirs
      ? entryCard(theirs, pName, { react: true, reveal })
      : h("div", { class: "wcard waiting" + (theyDid ? " locked" : "") },
          h("div", { class: "wlock" }, theyDid ? "🔒" : "⏳"),
          h("b", {}, theyDid ? `${pName} has written theirs` : `${pName} hasn't written yet`),
          h("span", { class: "muted small" }, theyDid ? "Write yours to read it" : mine ? "You'll see it as soon as they do" : "Whoever writes second gets to read straight away"));

    const nudge = mine && !theyDid ? h("button", { class: "btn ghost", onclick: (e) => busy(e.currentTarget, async () => {
      const key = "words-nudge-" + today;
      if (Date.now() - Number(localStorage.getItem(key) || 0) < 3 * 3600e3) return toast("You nudged them already, give them a bit 😉");
      localStorage.setItem(key, String(Date.now()));
      notify({ type: "game", title: `✍️ ${me()} is waiting for your words from the day`, body: "What did you think, hear or see today?", url: "./?game=words", tag: "words-" + today });
      toast("Nudged 👋");
    }) }, `👋 Nudge ${pName}`) : null;

    const past = [...byDate.keys()].filter((d) => d !== today).sort().reverse();
    mount(body,
      h("div", { class: "wintro" },
        h("h2", {}, "What stuck with you today?"),
        h("div", { class: "muted small" }, "Something you thought, heard or saw. Theirs stays hidden until you've written yours."),
      ),
      mineCard,
      theirCard,
      nudge,
      past.length ? [
        h("div", { class: "section-title" }, "Before"),
        past.map((d) => {
          const v = byDate.get(d);
          return h("div", { class: "card wday" },
            h("div", { class: "wday-top" }, h("b", {}, dayLabel(d))),
            line(v.me, "You"), line(v.them, pName));
        }),
      ] : null,
    );

    function composer(existing, partnerDone) {
      let kind = existing?.kind || "thought";
      const text = h("textarea", { class: "input wtext", maxlength: 600, rows: 4, placeholder: PLACEHOLDER[kind] });
      text.value = existing?.body || "";
      const left = h("span", { class: "muted small" });
      const post = h("button", { class: "btn" }, existing ? "Save" : partnerDone ? "Post and read theirs" : "Post");
      const sync = () => { left.textContent = `${600 - text.value.length}`; post.disabled = !text.value.trim(); };
      text.oninput = sync; sync();
      const chips = h("div", { class: "wkinds" }, KINDS.map((k) => h("button", {
        class: "wkind" + (k.id === kind ? " on" : ""),
        onclick: (e) => { kind = k.id; text.placeholder = PLACEHOLDER[kind]; chips.querySelectorAll(".wkind").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); },
      }, `${k.emoji} ${k.label}`)));
      post.onclick = () => busy(post, async () => {
        const { error } = await sb.rpc("words_post", { k: kind, b: text.value });
        if (error) throw error;
        editing = false;
        if (!existing) {
          const { data: nowDone } = await sb.rpc("words_partner_done", { d: today });
          notify(nowDone
            ? { type: "game", title: `✍️ ${me()} wrote theirs too`, body: "See what you both wrote today 💞", url: "./?game=words", tag: "words-" + today }
            : { type: "game", title: `✍️ ${me()} wrote their words from the day`, body: "Write yours to read it.", url: "./?game=words", tag: "words-" + today });
          toast(nowDone ? "Posted! Here's theirs 💞" : "Posted 💌");
          return show(Boolean(nowDone));
        }
        toast("Saved");
        show();
      });
      return h("div", { class: "wcard compose" },
        h("div", { class: "wwho" }, h("b", {}, "You")),
        chips, text,
        h("div", { class: "row between" }, left, h("div", { class: "row" },
          existing ? h("button", { class: "link small", onclick: () => { editing = false; show(); } }, "Cancel") : null, post)),
      );
    }
  }

  function entryCard(w, who, { react = false, edit = null, reveal = false } = {}) {
    const k = KIND[w.kind] || KIND.thought;
    const reacts = react ? h("div", { class: "wreacts" }, EMOJI.map((e) => h("button", { class: w.reaction === e ? "on" : "", onclick: async (ev) => {
      const next = w.reaction === e ? "" : e;
      const { error } = await sb.rpc("words_react", { w: w.id, e: next });
      if (error) return toast(error.message);
      w.reaction = next || null;
      if (next) notify({ type: "game", title: `${next} ${state.me.display_name} reacted to your words`, body: `“${w.body.slice(0, 80)}”`, url: "./?game=words", tag: "words-react-" + w.id });
      ev.currentTarget.parentElement.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.textContent === w.reaction));
    } }, e))) : null;
    return h("div", { class: "wcard" + (reveal ? " reveal" : "") + (react ? " theirs" : "") },
      h("div", { class: "wwho row between" }, h("b", {}, who), h("span", { class: "wtag" }, `${k.emoji} ${k.label}`)),
      h("div", { class: "wquote" }, w.body),
      !react && w.reaction ? h("div", { class: "muted small" }, `${pName} reacted ${w.reaction}`) : null,
      reacts,
      edit ? h("button", { class: "link small", onclick: edit }, "Edit (until they've written theirs)") : null,
    );
  }

  function line(w, who) {
    if (!w) return h("div", { class: "wline missing" }, h("b", {}, who), h("span", { class: "muted small" }, " skipped this one"));
    const k = KIND[w.kind] || KIND.thought;
    return h("div", { class: "wline" }, h("div", {}, h("b", {}, who), h("span", { class: "muted small" }, ` ${k.emoji} ${k.label}${w.reaction ? " · " + w.reaction : ""}`)), h("div", {}, w.body));
  }

  show();
}

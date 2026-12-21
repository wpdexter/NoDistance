// Getting to know you: 3 questions a day. Answer for yourself, then guess their answers.
// Picked answers are marked automatically; anything written in is marked by the person it's about.
import { sb, state, notify } from "../api.js";
import { h, mount, toast, busy, localDate, dayLabel } from "../ui.js";
import { KNOW, KNOW_BY_ID } from "./know-bank.js";

export const PER_DAY = 3;
export const todayStr = () => localDate(Date.now(), state.couple?.tz || "UTC");
const dayNumber = (dateStr) => Math.round(Date.parse(dateStr + "T00:00:00Z") / 864e5);
export function shiftDay(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function seeded(str) {
  let a = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { a = Math.imul(a ^ str.charCodeAt(i), 3432918353); a = (a << 13) | (a >>> 19); }
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The day's questions: each couple goes through the whole bank in their own order before any repeat. */
export function questionsFor(coupleId, dateStr, n = PER_DAY) {
  const perCycle = Math.floor(KNOW.length / n);
  const day = dayNumber(dateStr);
  const cycle = Math.floor(day / perCycle);
  const rnd = seeded(`know:${coupleId}:${cycle}`);
  const ids = KNOW.map((q) => q.id);
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  const start = (day % perCycle) * n;
  return ids.slice(start, start + n);
}

/** The words of an answer or a guess. */
export function textOf(qid, a) {
  if (!a) return "";
  const own = a.custom ?? a.text;
  if (own != null) return own;
  return KNOW_BY_ID.get(qid)?.options[a.choice] ?? "?";
}
const SWAP = { your: "their", you: "they", yourself: "themselves", me: "you", my: "your" };
/** "What's your go-to snack?" → "What's their go-to snack?", for guessing. */
export function aboutThem(text) {
  return text.replace(/\b(yourself|your|you|me|my)\b/gi, (m) => {
    const r = SWAP[m.toLowerCase()];
    return m[0] === m[0].toUpperCase() ? r[0].toUpperCase() + r.slice(1) : r;
  });
}
export const MARK = { right: "✅", close: "🤏", wrong: "❌" };
export function score(guesses) {
  const right = guesses.filter((g) => g.verdict === "right").length;
  const close = guesses.filter((g) => g.verdict === "close").length;
  const pending = guesses.filter((g) => !g.verdict).length;
  return { right, close, pending, points: right + close / 2 };
}
const fmtPts = (p) => (p % 1 ? `${Math.floor(p)}½` : String(p));

export async function loadKnow(days = 30) {
  const today = todayStr();
  const { data: qids, error: e1 } = await sb.rpc("know_start", { proposed: questionsFor(state.me.couple_id, today) });
  if (e1) throw e1;
  const { data, error } = await sb.rpc("know_view", { since: shiftDay(today, -days) });
  if (error) throw error;
  const days_ = (data || []).map((d) => (typeof d === "string" ? JSON.parse(d) : d));
  let t = days_.find((d) => d.day === today);
  if (!t) { t = { day: today, qids, mine: [], my_guesses: [], their_guesses: [], they_answered: false, they_guessed: false, theirs: null }; days_.unshift(t); }
  return { today, t, past: days_.filter((d) => d.day !== today) };
}

export async function openKnow({ onClose } = {}) {
  const root = h("div", { class: "overlay-full game know" });
  const body = h("div", { class: "kbody" });
  const onVis = () => { if (document.visibilityState === "visible") show(); };
  const close = () => { document.removeEventListener("visibilitychange", onVis); root.remove(); onClose?.(); };
  mount(root, h("div", { class: "bar" },
    h("button", { class: "round", onclick: close, "aria-label": "Close" }, "✕"),
    h("div", { class: "dtitle" }, "Getting to know you"),
    h("span", { style: { width: "44px" } })), body);
  document.body.append(root);
  document.addEventListener("visibilitychange", onVis);
  const pName = state.partner?.display_name || "your person";
  const me = () => state.me.display_name;

  async function show() {
    let data;
    try { data = await loadKnow(); } catch (e) { console.error(e); return mount(body, h("div", { class: "muted center", style: { marginTop: "40px" } }, "Couldn't load today's questions. Check your connection.")); }
    const { t, past } = data;
    const answered = t.mine.length >= t.qids.length;
    const guessed = t.my_guesses.length >= t.qids.length;

    let top;
    if (!answered) top = picker(t, "answer");
    else if (!guessed) top = picker(t, "guess");
    else top = results(t, true);

    mount(body,
      h("div", { class: "kintro" },
        h("span", { class: "muted small" }, dayLabel(t.day)),
        h("h2", {}, !answered ? "First, about you" : !guessed ? `Now guess ${pName}'s` : "How you both did"),
        h("div", { class: "muted small" }, !answered
          ? `Answer ${t.qids.length} questions for yourself. Pick one, or write your own.`
          : !guessed
            ? (t.they_answered ? `${pName} has answered. What do you think they said?` : `${pName} hasn't answered yet. Guess anyway, and you'll find out when they do.`)
            : ""),
      ),
      steps(answered, guessed, t),
      top,
      past.length ? [
        h("div", { class: "section-title" }, "Before"),
        past.map((d) => pastCard(d)),
      ] : null,
    );
  }

  function steps(answered, guessed, t) {
    const dot = (on, label) => h("div", { class: "kstep" + (on ? " on" : "") }, h("span", {}, on ? "✓" : "•"), label);
    return h("div", { class: "ksteps" },
      dot(answered, "Answer yours"), dot(guessed, `Guess ${pName}'s`), dot(t.they_answered && t.they_guessed, `${pName} plays`));
  }

  /** The question cards, for answering about yourself or guessing about them. */
  function picker(t, mode) {
    const picks = t.qids.map(() => null);
    const submit = h("button", { class: "btn", disabled: true }, mode === "answer" ? "Lock in my answers" : "Lock in my guesses");
    const sync = () => { submit.disabled = picks.some((p) => !p || (p.custom != null && !p.custom.trim()) || (p.text != null && !p.text.trim())); };
    const cards = t.qids.map((qid, i) => {
      const q = KNOW_BY_ID.get(qid) || { q: "Question missing", options: ["-", "-", "-", "-"] };
      const own = h("input", { class: "input kown", maxlength: 120, placeholder: mode === "answer" ? "Your own answer" : "Your guess, in your words" });
      own.hidden = true;
      const opts = h("div", { class: "kopts" });
      const paint = () => {
        opts.querySelectorAll(".kopt").forEach((b, j) => b.classList.toggle("on", picks[i]?.choice === j));
        ownBtn.classList.toggle("on", picks[i] && picks[i].choice == null);
        own.hidden = !(picks[i] && picks[i].choice == null);
      };
      q.options.forEach((o, j) => opts.append(h("button", { class: "kopt", onclick: () => { picks[i] = { choice: j }; paint(); sync(); } }, o)));
      const ownBtn = h("button", { class: "kopt own", onclick: () => {
        picks[i] = mode === "answer" ? { custom: own.value } : { text: own.value };
        paint(); sync(); own.focus();
      } }, mode === "answer" ? "✏️ Something else…" : "✏️ Write a guess…");
      own.oninput = () => { picks[i] = mode === "answer" ? { custom: own.value } : { text: own.value }; sync(); };
      opts.append(ownBtn);
      return h("div", { class: "card kq" },
        h("div", { class: "knum" }, `${i + 1} of ${t.qids.length}`),
        h("h3", {}, mode === "guess" ? aboutThem(q.q) : q.q),
        opts, own);
    });
    submit.onclick = () => busy(submit, async () => {
      const payload = picks.map((p) => (p.choice != null ? { choice: p.choice } : mode === "answer" ? { custom: p.custom.trim() } : { text: p.text.trim() }));
      const { error } = await sb.rpc(mode === "answer" ? "know_answer" : "know_guess", mode === "answer" ? { a: payload } : { g: payload });
      if (error) throw error;
      if (mode === "answer") {
        notify(t.they_guessed
          ? { type: "game", title: `💞 ${me()} answered today's questions`, body: "Come and see how your guesses did 👀", url: "./?game=know", tag: "know-" + t.day }
          : { type: "game", title: `💞 ${me()} answered today's questions`, body: "Answer yours, then guess theirs.", url: "./?game=know", tag: "know-" + t.day });
        toast("Locked in. Now guess theirs!");
      } else {
        const fresh = await loadKnow();
        const s = score(fresh.t.my_guesses);
        const n = fresh.t.qids.length;
        notify({ type: "game", title: `💞 ${me()} guessed your answers`,
          body: !fresh.t.mine.length ? "" : s.pending && !t.they_answered ? "Answer yours to see how they did." : s.pending ? `${fmtPts(s.points)}/${n} so far. Some are written in: mark them right or wrong.` : `They got ${fmtPts(s.points)}/${n}.`,
          url: "./?game=know", tag: "know-" + t.day });
        toast("Guesses in 💞");
      }
      show();
    });
    return [cards, submit];
  }

  /** One day's results. Their answers only arrive once you've guessed (or the day's over). */
  function results(d, isToday) {
    const mineS = score(d.my_guesses), theirS = score(d.their_guesses);
    const n = d.qids.length;
    const rows = d.qids.map((qid, i) => {
      const q = KNOW_BY_ID.get(qid);
      const myA = d.mine.find((a) => a.q === i);
      const theirA = d.theirs?.find((a) => a.q === i);
      const myG = d.my_guesses.find((g) => g.q === i);
      const theirG = d.their_guesses.find((g) => g.q === i);
      // Their guess at my answer, waiting for me to mark it.
      const needsMe = theirG && !theirG.verdict && myA && (myA.custom != null || theirG.text != null);
      const judge = needsMe ? h("div", { class: "kjudge" },
        h("span", { class: "small" }, "Is that right?"),
        ["right", "close", "wrong"].map((v) => h("button", { class: "kjb " + v, onclick: (e) => busy(e.currentTarget, async () => {
          const { error } = await sb.rpc("know_judge", { d: d.day, qn: i, v });
          if (error) throw error;
          const left = d.their_guesses.filter((g) => !g.verdict && g.q !== i).length;
          if (!left) notify({ type: "game", title: `💞 ${me()} marked your guesses`, body: "See how well you know them.", url: "./?game=know", tag: "know-" + d.day });
          show();
        }) }, `${MARK[v]} ${v[0].toUpperCase() + v.slice(1)}`))) : null;
      return h("div", { class: "card kres" },
        h("div", { class: "knum" }, `${i + 1}`), h("h3", {}, q?.q || "Question"),
        h("div", { class: "kgrid" },
          h("div", { class: "kside" },
            h("div", { class: "klabel" }, "You said"),
            h("div", { class: "kans" }, myA ? textOf(qid, myA) : "–"),
            h("div", { class: "kguess" }, theirG
              ? [`${pName} guessed `, h("b", {}, textOf(qid, theirG)), " ", theirG.verdict ? MARK[theirG.verdict] : "⏳"]
              : h("span", { class: "muted" }, `${pName} hasn't guessed yet`)),
            judge),
          h("div", { class: "kside them" },
            h("div", { class: "klabel" }, `${pName} said`),
            h("div", { class: "kans" }, theirA ? textOf(qid, theirA) : d.they_answered ? "🔒" : "Not yet"),
            h("div", { class: "kguess" }, myG
              ? ["You guessed ", h("b", {}, textOf(qid, myG)), " ", myG.verdict ? MARK[myG.verdict] : "⏳"]
              : h("span", { class: "muted" }, "You didn't guess"))),
        ));
    });
    const waiting = isToday && !d.they_answered ? h("div", { class: "card muted small center" }, `Waiting for ${pName} to answer. Your guesses get marked as soon as they do.`) : null;
    return [
      h("div", { class: "kscore" },
        h("div", { class: mineS.points > theirS.points ? "win" : "" }, h("span", {}, "You knew"), h("b", {}, d.my_guesses.length ? `${fmtPts(mineS.points)}/${n}` : "–"), mineS.pending ? h("span", {}, `${mineS.pending} to mark`) : null),
        h("div", { class: theirS.points > mineS.points ? "win" : "" }, h("span", {}, `${pName} knew`), h("b", {}, d.their_guesses.length ? `${fmtPts(theirS.points)}/${n}` : "–"), theirS.pending ? h("span", {}, `${theirS.pending} to mark`) : null),
      ),
      waiting,
      rows,
    ];
  }

  function pastCard(d) {
    const s1 = score(d.my_guesses), s2 = score(d.their_guesses), n = d.qids.length;
    const holder = h("div", {});
    const needs = d.their_guesses.some((g) => !g.verdict);
    const btn = h("button", { class: "card kday", onclick: () => {
      if (holder.childNodes.length) mount(holder); else mount(holder, results(d, false));
    } },
      h("div", { class: "row between" }, h("b", {}, dayLabel(d.day)), needs ? h("span", { class: "redcount inline" }, "!") : null),
      h("div", { class: "muted small" }, `You ${d.my_guesses.length ? fmtPts(s1.points) + "/" + n : "–"} · ${pName} ${d.their_guesses.length ? fmtPts(s2.points) + "/" + n : "–"}`),
    );
    return [btn, holder];
  }

  show();
}

// Daily Word: the same 5-letter word for both of you each day. Six tries.
import { sb, state, uid, notify } from "../api.js";
import { h, mount, toast, localDate } from "../ui.js";
import { ANSWERS, GUESSES } from "./word-lists.js";

const ROWS = 6, LEN = 5;
const EPOCH = Date.UTC(2026, 0, 1);

// ---------- pure helpers (exported for tests) ----------

/** Score a guess: "c" = right spot, "p" = in the word elsewhere, "a" = not in the word. Handles repeated letters. */
export function score(guess, answer) {
  const res = Array(LEN).fill("a");
  const left = {};
  for (let i = 0; i < LEN; i++) {
    if (guess[i] === answer[i]) res[i] = "c";
    else left[answer[i]] = (left[answer[i]] || 0) + 1;
  }
  for (let i = 0; i < LEN; i++) {
    if (res[i] !== "c" && left[guess[i]] > 0) { res[i] = "p"; left[guess[i]]--; }
  }
  return res;
}

/** Day number since launch, used as the puzzle number. */
export function dayNumber(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - EPOCH) / 864e5);
}

/** The answer for a couple on a day: their own shuffled order, so it's not a list anyone else follows. */
export function answerFor(coupleId, dateStr) {
  const order = shuffled(ANSWERS, seedFrom(coupleId));
  const n = dayNumber(dateStr);
  return order[((n % order.length) + order.length) % order.length];
}

function seedFrom(s) {
  let x = 2166136261;
  for (const ch of s) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619); }
  return x >>> 0;
}
function shuffled(arr, seed) {
  const a = arr.slice();
  let t = seed;
  const rnd = () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Stats from my games and theirs (only finished days count). */
export function stats(mine, theirs, today) {
  const done = mine.filter((g) => g.finished);
  const wins = done.filter((g) => g.solved);
  const dist = Array(ROWS).fill(0);
  for (const g of wins) dist[g.guesses.length - 1]++;
  // streak of solved days ending today (or yesterday if today isn't played yet)
  const solvedDays = new Set(wins.map((g) => g.game_date));
  let streak = 0;
  let d = today;
  if (!solvedDays.has(d)) d = shiftDay(d, -1);
  while (solvedDays.has(d)) { streak++; d = shiftDay(d, -1); }
  // head to head: fewer guesses wins; not solving counts as 7
  const theirByDay = new Map(theirs.filter((g) => g.finished).map((g) => [g.game_date, g]));
  let me = 0, them = 0, ties = 0;
  for (const g of done) {
    const t = theirByDay.get(g.game_date);
    if (!t) continue;
    const a = g.solved ? g.guesses.length : 7, b = t.solved ? t.n_guesses : 7;
    if (a < b) me++; else if (b < a) them++; else ties++;
  }
  return { played: done.length, winPct: done.length ? Math.round((wins.length / done.length) * 100) : 0, streak, dist, h2h: { me, them, ties } };
}
function shiftDay(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// ---------- data ----------

export function todayStr() { return localDate(Date.now(), state.couple.tz); }

export async function loadWordGames() {
  const since = shiftDay(todayStr(), -400);
  const [mine, theirs] = await Promise.all([
    sb.from("word_games").select("game_date,guesses,solved,finished").eq("user_id", uid()).eq("couple_id", state.me.couple_id).gte("game_date", since).order("game_date", { ascending: false }),
    sb.rpc("word_partner_games", { since }),
  ]);
  if (mine.error) throw mine.error;
  if (theirs.error) throw theirs.error;
  return { mine: mine.data, theirs: theirs.data };
}

async function save(date, guesses, solved, finished) {
  const { error } = await sb.from("word_games").upsert(
    { couple_id: state.me.couple_id, user_id: uid(), game_date: date, guesses, solved, finished },
    { onConflict: "couple_id,user_id,game_date" },
  );
  if (error) throw error;
}

// ---------- screen ----------

const KEYS = ["qwertyuiop", "asdfghjkl", "⏎zxcvbnm⌫"];

export async function openDailyWord({ onClose } = {}) {
  const date = todayStr();
  const answer = answerFor(state.couple.id, date);
  const partner = state.partner;
  let data = { mine: [], theirs: [] };
  try { data = await loadWordGames(); } catch (e) { toast("Couldn't load — check your connection"); console.error(e); }
  const today = data.mine.find((g) => g.game_date === date);
  let guesses = today?.guesses?.slice() || [];
  let current = "";
  let finished = Boolean(today?.finished);
  let busy = false;

  const root = h("div", { class: "overlay-full game" });
  const board = h("div", { class: "wboard" });
  const kb = h("div", { class: "wkeys" });
  const partnerLine = h("div", { class: "wpartner" });
  const resultBox = h("div");

  const close = () => { document.removeEventListener("keydown", onKey); root.remove(); onClose?.(); };

  function paintPartner() {
    if (!partner) { partnerLine.textContent = "Invite your person to play together"; return; }
    const t = data.theirs.find((g) => g.game_date === date);
    partnerLine.textContent = !t || !t.n_guesses
      ? `${partner.display_name} hasn't played yet`
      : t.finished
        ? (t.solved ? `${partner.display_name} solved it in ${t.n_guesses} ✓` : `${partner.display_name} didn't get it today`)
        : `${partner.display_name} is on guess ${t.n_guesses + 1}…`;
  }

  function paintBoard(revealRow = -1) {
    const rows = [];
    for (let r = 0; r < ROWS; r++) {
      const word = r < guesses.length ? guesses[r] : r === guesses.length ? current : "";
      const res = r < guesses.length ? score(guesses[r], answer) : null;
      rows.push(h("div", { class: "wrow" + (r === guesses.length && !finished ? " active" : "") },
        Array.from({ length: LEN }, (_, i) => h("div", {
          class: "wtile" + (word[i] ? " filled" : "") + (res ? " " + res[i] : "") + (r === revealRow ? " reveal" : ""),
          style: r === revealRow ? { animationDelay: `${i * 0.18}s` } : null,
        }, (word[i] || "").toUpperCase())),
      ));
    }
    mount(board, rows);
  }

  function paintKeys() {
    const best = {};
    const rank = { a: 1, p: 2, c: 3 };
    for (const g of guesses) score(g, answer).forEach((s, i) => { if (!best[g[i]] || rank[s] > rank[best[g[i]]]) best[g[i]] = s; });
    mount(kb, KEYS.map((row) => h("div", { class: "wkrow" }, [...row].map((k) => {
      const label = k === "⏎" ? "Enter" : k === "⌫" ? "⌫" : k.toUpperCase();
      return h("button", { class: "wkey" + (k === "⏎" || k === "⌫" ? " wide" : "") + (best[k] ? " " + best[k] : ""), onclick: () => press(k) }, label);
    }))));
  }

  function shake() {
    const row = board.children[guesses.length];
    row?.classList.remove("shake"); void row?.offsetWidth; row?.classList.add("shake");
  }

  async function press(k) {
    if (finished || busy) return;
    if (k === "⌫") { current = current.slice(0, -1); paintBoard(); return; }
    if (k === "⏎") return submit();
    if (/^[a-z]$/.test(k) && current.length < LEN) { current += k; paintBoard(); }
  }

  async function submit() {
    if (current.length < LEN) { shake(); toast("Five letters, please"); return; }
    if (!GUESSES.has(current)) { shake(); toast("Not in our word list"); return; }
    guesses.push(current);
    current = "";
    const solved = guesses[guesses.length - 1] === answer;
    finished = solved || guesses.length === ROWS;
    paintBoard(guesses.length - 1);
    paintKeys();
    busy = true;
    try {
      await save(date, guesses, solved, finished);
    } catch (e) {
      // Keep playing offline; the next successful save includes everything.
      console.warn(e); toast("Saved on this phone — will sync when you're back online");
    } finally { busy = false; }
    if (finished) {
      setTimeout(async () => {
        try { data = await loadWordGames(); } catch { /* keep what we have */ }
        paintPartner();
        paintResult(true);
        tellPartner(solved);
      }, LEN * 180 + 400);
    }
  }

  function tellPartner(solved) {
    if (!partner) return;
    const t = data.theirs.find((g) => g.game_date === date);
    const n = guesses.length;
    notify({
      type: "game",
      title: solved ? `🟪 ${state.me.display_name} got today's word in ${n}` : `🟪 ${state.me.display_name} didn't get today's word`,
      body: t?.finished ? "Open the app to compare." : solved ? "Can you beat that?" : "Your turn. Can you get it?",
      url: "./?game=word",
      tag: "word-" + date,
    });
  }

  function miniGrid(words, n, hidden) {
    if (!words) {
      return h("div", { class: "mini hiddenmini" }, Array.from({ length: n || 0 }, () => h("div", { class: "minirow" }, Array.from({ length: LEN }, () => h("i", { class: "q" })))));
    }
    return h("div", { class: "mini" }, words.map((w) => h("div", { class: "minirow" }, score(w, answer).map((s) => h("i", { class: s })))));
  }

  function paintResult(fresh) {
    if (!finished) { mount(resultBox); return; }
    const solved = guesses[guesses.length - 1] === answer;
    const t = data.theirs.find((g) => g.game_date === date);
    const st = stats(data.mine.some((g) => g.game_date === date) ? data.mine : [{ game_date: date, guesses, solved, finished: true }, ...data.mine], data.theirs, date);
    const maxDist = Math.max(1, ...st.dist);
    let verdict = "";
    if (t?.finished) {
      const a = solved ? guesses.length : 7, b = t.solved ? t.n_guesses : 7;
      verdict = a < b ? "You win today 🏆" : b < a ? `${partner.display_name} wins today 👑` : "It's a tie 🤝";
    }
    const sheet = h("div", { class: "wresult" + (fresh ? " up" : "") },
      h("div", { class: "grab" }),
      h("h2", {}, solved ? ["Genius!", "Magnificent!", "Impressive!", "Splendid!", "Great!", "Phew!"][guesses.length - 1] : "So close"),
      h("div", { class: "muted" }, solved ? `You got ${answer.toUpperCase()} in ${guesses.length}.` : `The word was ${answer.toUpperCase()}.`),
      partner ? h("div", { class: "vs" },
        h("div", {}, h("div", { class: "small muted" }, "You"), miniGrid(guesses)),
        h("div", { class: "vsmid" }, verdict ? h("b", {}, verdict) : h("span", { class: "muted small" }, "vs")),
        h("div", {}, h("div", { class: "small muted" }, partner.display_name),
          t?.finished ? miniGrid(t.guesses) : h("div", { class: "small muted", style: { paddingTop: "18px" } }, t?.n_guesses ? "Still playing…" : "Not played yet")),
      ) : null,
      h("div", { class: "wstats" },
        stat(st.played, "Played"), stat(st.winPct + "%", "Won"), stat(st.streak, "Streak"),
        partner ? stat(`${st.h2h.me}–${st.h2h.them}`, `You v ${partner.display_name}`) : null,
      ),
      h("div", { class: "dist" }, st.dist.map((c, i) => h("div", { class: "drow" },
        h("span", {}, i + 1),
        h("div", { class: "dbar" + (solved && guesses.length === i + 1 ? " me" : ""), style: { width: `${Math.max(8, (c / maxDist) * 100)}%` } }, c),
      ))),
      h("div", { class: "muted small center", style: { marginTop: "10px" } }, `Next word in ${untilMidnight(state.couple.tz)}`),
      h("button", { class: "btn", style: { marginTop: "12px" }, onclick: close }, "Done"),
    );
    mount(resultBox, sheet);
  }

  function onKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Enter") press("⏎");
    else if (e.key === "Backspace") press("⌫");
    else if (/^[a-zA-Z]$/.test(e.key)) press(e.key.toLowerCase());
  }
  document.addEventListener("keydown", onKey);

  mount(root,
    h("div", { class: "bar" },
      h("button", { class: "round", onclick: close, "aria-label": "Close" }, "✕"),
      h("div", { class: "center" }, h("div", { style: { fontWeight: 800 } }, "Daily Word"), h("div", { class: "small muted" }, `#${dayNumber(date) + 1}`)),
      h("button", { class: "round", onclick: showHelp, "aria-label": "How to play" }, "?"),
    ),
    partnerLine,
    h("div", { class: "wboard-wrap" }, board),
    kb,
    resultBox,
  );
  paintPartner();
  paintBoard();
  paintKeys();
  paintResult(false);
  document.body.append(root);
  if (!guesses.length && !localStorage.getItem("dw-help-seen")) { localStorage.setItem("dw-help-seen", "1"); showHelp(); }

  function showHelp() {
    const ex = (word, marks) => h("div", { class: "wrow" }, [...word].map((c, i) => h("div", { class: "wtile filled " + (marks[i] || "") }, c.toUpperCase())));
    const sheet = h("div", { class: "wresult up" },
      h("div", { class: "grab" }),
      h("h2", {}, "How to play"),
      h("p", {}, "Guess the 5-letter word in 6 tries. You both get the same word each day."),
      ex("heart", ["c"]), h("p", { class: "small" }, h("b", {}, "H"), " is in the word, in the right spot."),
      ex("smile", ["", "", "p"]), h("p", { class: "small" }, h("b", {}, "I"), " is in the word, but in another spot."),
      ex("cloud", ["", "", "", "a"]), h("p", { class: "small" }, h("b", {}, "U"), " isn't in the word."),
      h("p", { class: "small muted" }, "You can't see their guesses until you've finished yours."),
      h("button", { class: "btn", onclick: () => { sheet.remove(); paintResult(false); } }, "Let's play"),
    );
    mount(resultBox, sheet);
  }
}

function stat(v, label) {
  return h("div", { class: "wstat" }, h("b", {}, v), h("span", {}, label));
}

function untilMidnight(tz) {
  const now = Date.now();
  const today = localDate(now, tz);
  let lo = now, hi = now + 26 * 3600e3;
  while (hi - lo > 60e3) { const mid = (lo + hi) / 2; if (localDate(mid, tz) === today) lo = mid; else hi = mid; }
  const mins = Math.round((hi - now) / 60e3);
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
}

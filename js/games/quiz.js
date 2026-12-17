// Quiz Battle: timed trivia (live together or one now, one later) and "How well do you know me?".
import { sb, state, uid, notify } from "../api.js";
import { h, mount, toast, busy, timeAgo } from "../ui.js";
import { CATEGORIES, TRIVIA, ABOUT } from "./quiz-bank.js";

const LIMIT = 15000;      // ms per question
const PER_ROUND = 10;
const LETTERS = ["A", "B", "C", "D"];

// ---------- pure helpers (exported for tests) ----------

/** Same formula the server uses, so the screen matches the stored score. */
export function pointsFor(correct, ms) {
  return correct ? 500 + Math.round(500 * (1 - Math.min(Math.max(ms, 0), LIMIT) / LIMIT)) : 0;
}

export function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Pick questions for a round, avoiding recently used ones when possible. Trivia answers are shuffled. */
export function buildQuestions(kind, category, recentIds, rnd = Math.random) {
  const recent = new Set(recentIds);
  const pool = kind === "about" ? ABOUT : TRIVIA.filter((q) => category === "mix" || q.cat === category);
  const fresh = pool.filter((q) => !recent.has(q.id));
  const pick = shuffle(fresh.length >= PER_ROUND ? fresh : pool, rnd).slice(0, PER_ROUND);
  if (kind === "about") return pick.map(({ id, q, options }) => ({ id, q, options }));
  return pick.map(({ id, q, options, cat }) => {
    const order = shuffle([0, 1, 2, 3], rnd);
    return { id, cat, q, options: order.map((i) => options[i]), answer: order.indexOf(0) };
  });
}

// ---------- data ----------

async function loadRounds() {
  const since = new Date(Date.now() - 120 * 864e5).toISOString();
  const [rounds, progress] = await Promise.all([
    sb.from("quiz_rounds").select("*").gte("created_at", since).order("created_at", { ascending: false }).limit(60),
    sb.rpc("quiz_progress", { since }),
  ]);
  if (rounds.error) throw rounds.error;
  if (progress.error) throw progress.error;
  const prog = new Map();
  for (const p of progress.data) {
    if (!prog.has(p.round_id)) prog.set(p.round_id, {});
    prog.get(p.round_id)[p.user_id === uid() ? "me" : "them"] = p;
  }
  return rounds.data.map((r) => {
    const p = prog.get(r.id) || {};
    const total = r.questions.length;
    return { ...r, total, me: p.me || null, them: p.them || null, myDone: (p.me?.answered || 0) >= total, theirDone: (p.them?.answered || 0) >= total };
  });
}

async function createRound(kind, category, rounds) {
  const recent = rounds.slice(0, 8).flatMap((r) => r.questions.map((q) => q.id));
  const cat = CATEGORIES.find((c) => c.id === category);
  const title = kind === "about" ? `About ${state.me.display_name}` : cat ? cat.name : "Mixed bag";
  const { data, error } = await sb.from("quiz_rounds").insert({
    couple_id: state.me.couple_id, created_by: uid(), kind, subject: kind === "about" ? uid() : null,
    title, questions: buildQuestions(kind, category, recent),
  }).select().single();
  if (error) throw error;
  return { ...data, total: data.questions.length, me: null, them: null, myDone: false, theirDone: false };
}

// ---------- screens ----------

export async function openQuiz({ roundId, onClose } = {}) {
  const root = h("div", { class: "overlay-full game quiz" });
  const body = h("div", { class: "qbody" });
  const titleEl = h("div", { style: { fontWeight: 800 } }, "Quiz Battle");
  let cleanup = null;
  const close = () => { cleanup?.(); root.remove(); onClose?.(); };
  mount(root,
    h("div", { class: "bar" },
      h("button", { class: "round", onclick: close, "aria-label": "Close" }, "✕"),
      titleEl,
      h("span", { style: { width: "44px" } }),
    ),
    body,
  );
  document.body.append(root);

  const partnerName = state.partner?.display_name || "them";
  let rounds = [];

  async function showHome() {
    cleanup?.(); cleanup = null;
    titleEl.textContent = "Quiz Battle";
    mount(body, h("div", { class: "muted center", style: { marginTop: "40px" } }, "Loading…"));
    try { rounds = await loadRounds(); } catch (e) { console.error(e); mount(body, h("div", { class: "muted center" }, "Couldn't load quizzes. Check your connection.")); return; }

    // A guessing round only becomes playable once its subject has answered everything.
    const playable = (r) => r.kind === "trivia" || r.subject === uid() || r.theirDone;
    const yourTurn = rounds.filter((r) => !r.myDone && playable(r));
    const finished = rounds.filter((r) => r.myDone);
    let w = 0, l = 0;
    for (const r of finished) if (r.kind === "trivia" && r.theirDone) { if (r.me.points > r.them.points) w++; else if (r.them.points > r.me.points) l++; }

    const startTrivia = (cat, btn) => busy(btn, async () => {
      const r = await createRound("trivia", cat, rounds);
      notify({ type: "game", title: `⚡ ${state.me.display_name} started a quiz: ${r.title}`, body: "Join now to play live, or play it later.", url: `./?game=quiz&round=${r.id}`, tag: "quiz-" + r.id });
      playRound(r);
    });
    const startAbout = (btn) => busy(btn, async () => playRound(await createRound("about", null, rounds)));

    mount(body,
      state.partner ? h("div", { class: "qrecord" },
        h("div", {}, h("b", {}, w), h("span", {}, "You")),
        h("div", { class: "muted small" }, "Trivia wins"),
        h("div", {}, h("b", {}, l), h("span", {}, partnerName)),
      ) : null,
      yourTurn.length ? [
        h("div", { class: "section-title" }, "Your turn"),
        yourTurn.map((r) => roundRow(r, () => playRound(r))),
      ] : null,
      h("div", { class: "section-title" }, "New trivia battle"),
      h("div", { class: "qcats" },
        [{ id: "mix", name: "Mixed bag", emoji: "🎲" }, ...CATEGORIES].map((c) =>
          h("button", { class: "qcat", onclick: (e) => startTrivia(c.id, e.currentTarget) }, h("span", { class: "e" }, c.emoji), c.name)),
      ),
      h("div", { class: "section-title" }, "How well do you know me?"),
      h("button", { class: "card qabout", onclick: (e) => startAbout(e.currentTarget) },
        h("div", { class: "emoji" }, "💭"),
        h("div", {},
          h("h3", {}, "Make one about you"),
          h("div", { class: "muted small" }, `Answer 10 quick questions about yourself, then ${partnerName} guesses your answers against the clock.`),
        ),
      ),
      finished.length ? [h("div", { class: "section-title" }, "Played"), finished.slice(0, 20).map((r) => roundRow(r, () => showResults(r)))] : null,
    );
  }

  function roundRow(r, onclick) {
    const isAbout = r.kind === "about";
    const mine = r.subject === uid();
    let status;
    if (isAbout && mine) status = !r.myDone ? `Finish answering (${r.me?.answered || 0}/${r.total})` : r.theirDone ? `${partnerName} has guessed. See how they did` : `Waiting for ${partnerName} to guess`;
    else if (isAbout) status = r.myDone ? "See how you did" : `Guess ${r.title.replace("About ", "")}'s answers`;
    else if (!r.myDone) status = r.them?.answered ? (r.theirDone ? `${partnerName} has played — your turn` : `${partnerName} is playing…`) : r.me?.answered ? `Carry on (${r.me.answered}/${r.total})` : "Not started";
    else status = r.theirDone ? (r.me.points > r.them.points ? `You won ${fmt(r.me.points)}–${fmt(r.them.points)} 🏆` : r.me.points < r.them.points ? `${partnerName} won ${fmt(r.them.points)}–${fmt(r.me.points)}` : "A tie!") : `You scored ${fmt(r.me.points)} · waiting for ${partnerName}`;
    return h("button", { class: "card qround", onclick },
      h("div", { class: "emoji" }, isAbout ? "💭" : (CATEGORIES.find((c) => c.name === r.title)?.emoji || "🎲")),
      h("div", { style: { flex: 1, minWidth: 0 } },
        h("div", { class: "row between" }, h("h3", {}, r.title), h("span", { class: "muted small" }, timeAgo(r.created_at))),
        h("div", { class: "muted small" }, status),
      ),
    );
  }

  // ---------- playing a round ----------

  async function playRound(round) {
    cleanup?.();
    titleEl.textContent = round.title;
    const isAbout = round.kind === "about";
    const amSubject = isAbout && round.subject === uid();
    const partnerId = state.partner?.id;
    const mine = new Map(), theirs = new Map();

    // What have I already answered (resume)?
    const { data: prior } = await sb.from("quiz_answers").select("*").eq("round_id", round.id);
    for (const a of prior || []) (a.user_id === uid() ? mine : theirs).set(a.q_index, a);
    let i = 0;
    while (mine.has(i)) i++;
    if (i >= round.total) return showResults(round);

    // Live link with my partner: who's here, and on which question.
    let partnerHere = null;              // { q, answered, phase }
    let onPresence = null, onStart = null;
    let timerRaf = 0, advanceTimer = 0;
    let phase = "lobby";
    const waiters = new Set();
    const wake = () => { for (const w of waiters) w(); };
    const channel = sb.channel("quiz-" + round.id, { config: { presence: { key: uid() }, broadcast: { self: false } } });
    channel
      .on("presence", { event: "sync" }, () => {
        const st = channel.presenceState();
        partnerHere = partnerId && st[partnerId]?.[0] ? st[partnerId][0] : null;
        onPresence?.(); wake();
      })
      .on("broadcast", { event: "answered" }, () => wake())
      .on("broadcast", { event: "start" }, () => onStart?.())
      .subscribe((status) => { if (status === "SUBSCRIBED") track("lobby"); });
    const track = (p, extra = {}) => { phase = p; channel.track({ q: i, phase: p, answered: mine.has(i), ...extra }).catch(() => {}); };
    cleanup = () => { cancelAnimationFrame(timerRaf); clearTimeout(advanceTimer); sb.removeChannel(channel); };

    const live = () => Boolean(partnerHere && partnerHere.phase !== "done");

    // ----- lobby -----
    if (amSubject) return question();        // answering about yourself: no lobby, no clock
    if (isAbout || (i > 0)) return countdown(); // guessing, or resuming: straight in
    showLobby();

    function showLobby() {
      const who = h("div", { class: "lobby-who" });
      const startBtn = h("button", { class: "btn" }, "Start together ⚡");
      const soloBtn = h("button", { class: "btn ghost" }, round.theirDone || !state.partner ? "Play" : `Play now, ${state.partner.display_name} can play later`);
      startBtn.onclick = () => { channel.send({ type: "broadcast", event: "start", payload: {} }); countdown(); };
      soloBtn.onclick = () => countdown();
      onStart = () => countdown();
      onPresence = () => {
        const here = partnerHere && partnerHere.phase === "lobby";
        mount(who,
          h("div", { class: "avatars" },
            h("div", { class: "av on" }, initial(state.me.display_name)),
            h("div", { class: "av" + (here ? " on" : "") }, initial(state.partner?.display_name || "?")),
          ),
          h("div", { class: "muted" }, here ? `${state.partner.display_name} is here!` : partnerHere ? `${state.partner.display_name} is in the app…` : `Waiting for ${state.partner?.display_name || "your person"} to join…`),
        );
        startBtn.style.display = here ? "" : "none";
      };
      onPresence();
      mount(body, h("div", { class: "lobby" },
        h("div", { class: "lobby-emoji" }, CATEGORIES.find((c) => c.name === round.title)?.emoji || "🎲"),
        h("h2", {}, round.title),
        h("div", { class: "muted" }, `${round.total} questions · 15 seconds each · faster answers score more`),
        who, startBtn, soloBtn,
      ));
    }

    function countdown() {
      onStart = null; onPresence = null;
      let n = 3;
      const num = h("div", { class: "count" }, n);
      mount(body, h("div", { class: "lobby" }, h("div", { class: "muted" }, isAbout ? `How well do you know ${round.title.replace("About ", "")}?` : "Get ready…"), num));
      track("play");
      const step = () => { n--; if (n === 0) question(); else { num.textContent = n; num.classList.remove("pulse"); void num.offsetWidth; num.classList.add("pulse"); advanceTimer = setTimeout(step, 800); } };
      advanceTimer = setTimeout(step, 800);
    }

    // ----- one question -----
    function question() {
      onPresence = null;
      const q = round.questions[i];
      let answered = false;
      track("play");
      const timerBar = h("div", { class: "qtimer-fill" });
      const opts = q.options.map((o, k) => h("button", { class: `qopt o${k}`, onclick: () => submit(k) }, h("span", { class: "l" }, LETTERS[k]), h("span", { class: "t" }, o)));
      const status = h("div", { class: "qstatus" });
      const next = h("div", { class: "qnext" });
      const about = isAbout ? (amSubject ? "About you" : round.title) : null;
      mount(body,
        h("div", { class: "qtop" },
          h("span", {}, `${i + 1} / ${round.total}`),
          amSubject ? h("span", { class: "muted" }, "No clock, no wrong answers") : h("span", {}, "⭐ ", h("b", { class: "myscore" }, fmt(total(mine)))),
        ),
        amSubject ? null : h("div", { class: "qtimer" }, timerBar),
        h("div", { class: "qcard" }, about ? h("div", { class: "qabout-label" }, about) : null, q.q),
        h("div", { class: "qopts" }, opts),
        status, next,
      );

      const shownAt = performance.now();
      if (!amSubject) {
        const tick = () => {
          const left = Math.max(0, 1 - (performance.now() - shownAt) / LIMIT);
          timerBar.style.transform = `scaleX(${left})`;
          timerBar.classList.toggle("low", left < 0.3);
          if (left <= 0) submit(-1); else timerRaf = requestAnimationFrame(tick);
        };
        timerRaf = requestAnimationFrame(tick);
      }

      async function submit(choice) {
        if (answered) return;
        answered = true;
        cancelAnimationFrame(timerRaf);
        const ms = Math.min(LIMIT, Math.round(performance.now() - shownAt));
        opts.forEach((b, k) => { b.disabled = true; b.classList.toggle("picked", k === choice); b.classList.toggle("dim", k !== choice); });
        if (choice < 0) status.textContent = "⏱ Time's up!";
        let row;
        try {
          const res = await sb.from("quiz_answers").insert({ round_id: round.id, user_id: uid(), q_index: i, choice, ms }).select().single();
          if (res.error && res.error.code === "23505") {
            row = (await sb.from("quiz_answers").select("*").eq("round_id", round.id).eq("user_id", uid()).eq("q_index", i).single()).data;
          } else if (res.error) throw res.error;
          else row = res.data;
        } catch (e) {
          console.error(e);
          answered = false;
          opts.forEach((b) => { b.disabled = false; b.classList.remove("dim", "picked"); });
          toast("Couldn't save that answer — tap again");
          return;
        }
        mine.set(i, row);
        track("play", { answered: true });
        channel.send({ type: "broadcast", event: "answered", payload: { q: i } });

        if (amSubject) return advance(true);

        // Wait for them if they're on this same question right now.
        let other = await fetchTheirs(i);
        if (!other && live() && partnerHere.q === i && !partnerHere.answered && partnerHere.phase === "play") {
          status.textContent = `Waiting for ${state.partner.display_name}…`;
          const deadline = Date.now() + LIMIT + 2500;
          while (!other && Date.now() < deadline && live() && partnerHere.q === i && !partnerHere.answered) {
            await new Promise((res) => { const t = setTimeout(res, Math.min(1500, deadline - Date.now())); waiters.add(() => { clearTimeout(t); res(); }); });
            waiters.clear();
            other = await fetchTheirs(i);
          }
        }
        reveal(q, row, other);
      }

      function reveal(q, me, other) {
        const truth = isAbout ? other?.choice : q.answer;
        opts.forEach((b, k) => {
          b.classList.remove("dim");
          b.classList.toggle("right", k === truth);
          b.classList.toggle("wrong", k === me.choice && k !== truth);
          b.classList.toggle("faded", k !== truth && k !== me.choice && !(other && !isAbout && k === other.choice));
          const tags = [];
          if (k === me.choice) tags.push(h("span", { class: "tag me" }, `You${me.correct ? " +" + me.points : ""}`));
          if (other && k === other.choice && !isAbout) tags.push(h("span", { class: "tag them" }, `${state.partner.display_name}${other.correct ? " +" + other.points : ""}`));
          if (isAbout && k === truth) tags.push(h("span", { class: "tag them" }, `${round.title.replace("About ", "")}'s answer`));
          b.append(...tags);
        });
        const myScoreEl = body.querySelector(".myscore");
        if (myScoreEl) myScoreEl.textContent = fmt(total(mine));
        status.textContent = me.correct ? ["Nice! ✨", "Yes! 🎉", "Correct! 💪", "Nailed it 🔥"][i % 4] : me.choice < 0 ? "⏱ Out of time" : isAbout ? "Not quite 😅" : "Not this time";
        if (!isAbout && !other && state.partner) {
          status.textContent += partnerHere?.phase === "play" ? ` · ${state.partner.display_name} is still playing` : round.them?.answered ? "" : ` · ${state.partner.display_name} hasn't played yet`;
        }
        advance(false);
      }

      function advance(quick) {
        const last = i + 1 >= round.total;
        const go = () => { clearTimeout(advanceTimer); i++; if (last) finish(); else question(); };
        if (quick) return go();
        mount(next, h("button", { class: "btn", onclick: go }, last ? "See results" : "Next"));
        if (live()) advanceTimer = setTimeout(go, 3500);
      }
    }

    async function fetchTheirs(q) {
      if (theirs.has(q)) return theirs.get(q);
      const other = isAbout ? round.subject : partnerId;
      if (!other) return null;
      const { data } = await sb.from("quiz_answers").select("*").eq("round_id", round.id).eq("user_id", other).eq("q_index", q).maybeSingle();
      if (data) theirs.set(q, data);
      return data;
    }

    async function finish() {
      track("done");
      const name = state.me.display_name;
      if (amSubject) {
        notify({ type: "game", title: `💭 ${name} answered 10 questions about themselves`, body: "How well do you know them? Tap to guess.", url: `./?game=quiz&round=${round.id}`, tag: "quiz-" + round.id });
        cleanup?.(); cleanup = null;
        mount(body, h("div", { class: "lobby" },
          h("div", { class: "lobby-emoji" }, "💌"),
          h("h2", {}, "Sent!"),
          h("div", { class: "muted" }, `${state.partner?.display_name || "They"}'ll get a notification to guess your answers. You'll see how they did here.`),
          h("button", { class: "btn", onclick: showHome }, "Back to quizzes"),
        ));
        return;
      }
      const pts = total(mine);
      if (isAbout) {
        const right = [...mine.values()].filter((a) => a.correct).length;
        notify({ type: "game", title: `💭 ${name} got ${right}/${round.total} questions about you right`, body: right >= 8 ? "They know you so well 🥹" : "Open the app to see what they guessed.", url: `./?game=quiz&round=${round.id}`, tag: "quiz-" + round.id });
      } else {
        const { data: p } = await sb.rpc("quiz_progress", { since: new Date(Date.parse(round.created_at) - 1000).toISOString() });
        const them = (p || []).find((x) => x.round_id === round.id && x.user_id !== uid());
        const theyDone = them && them.answered >= round.total;
        notify({
          type: "game",
          title: theyDone ? `⚡ ${round.title}: ${name} ${fmt(pts)} – ${fmt(them.points)} you` : `⚡ ${name} scored ${fmt(pts)} in ${round.title}`,
          body: theyDone ? (pts > them.points ? `${name} wins this one!` : pts < them.points ? "You win this one! 🏆" : "It's a tie!") : "Your turn, can you beat it?",
          url: `./?game=quiz&round=${round.id}`, tag: "quiz-" + round.id,
        });
      }
      cleanup?.(); cleanup = null;
      showResults(round);
    }
  }

  // ---------- results ----------

  async function showResults(round) {
    cleanup?.(); cleanup = null;
    titleEl.textContent = round.title;
    const { data } = await sb.from("quiz_answers").select("*").eq("round_id", round.id);
    const mine = new Map(), theirs = new Map();
    for (const a of data || []) (a.user_id === uid() ? mine : theirs).set(a.q_index, a);
    const isAbout = round.kind === "about";
    const amSubject = isAbout && round.subject === uid();
    const pName = state.partner?.display_name || "They";

    if (amSubject) {
      const right = [...theirs.values()].filter((a) => a.correct).length;
      const done = theirs.size >= round.total;
      return mount(body, h("div", { class: "qresults" },
        h("div", { class: "lobby-emoji" }, done ? (right >= 8 ? "🥹" : right >= 5 ? "😊" : "🙈") : "⏳"),
        h("h2", {}, done ? `${pName} got ${right}/${round.total}` : `${pName} hasn't finished guessing`),
        recap(round, mine, theirs, { mineLabel: "You", theirLabel: pName, truthFrom: mine }),
        h("button", { class: "btn", onclick: showHome }, "Back to quizzes"),
      ));
    }
    if (isAbout) {
      const right = [...mine.values()].filter((a) => a.correct).length;
      return mount(body, h("div", { class: "qresults" },
        h("div", { class: "lobby-emoji" }, right >= 8 ? "💯" : right >= 5 ? "😊" : "🙈"),
        h("h2", {}, `You got ${right}/${round.total}`),
        h("div", { class: "muted center" }, right >= 8 ? "You really know them." : right >= 5 ? "Not bad at all!" : "Plenty more to learn 😉"),
        h("div", { class: "big-score" }, fmt(total(mine)), h("span", {}, " points")),
        recap(round, mine, theirs, { mineLabel: "You", theirLabel: round.title.replace("About ", ""), truthFrom: theirs }),
        h("button", { class: "btn", onclick: showHome }, "Back to quizzes"),
      ));
    }
    const a = total(mine), b = total(theirs);
    const theyDone = theirs.size >= round.total;
    mount(body, h("div", { class: "qresults" },
      h("div", { class: "lobby-emoji" }, !theyDone ? "⏳" : a > b ? "🏆" : a < b ? "👑" : "🤝"),
      h("h2", {}, !theyDone ? "Nice round!" : a > b ? "You win!" : a < b ? `${pName} wins!` : "It's a tie!"),
      h("div", { class: "scoreline" },
        h("div", { class: a >= b ? "win" : "" }, h("span", {}, "You"), h("b", {}, fmt(a))),
        h("div", { class: (b > a && theyDone) ? "win" : "" }, h("span", {}, pName), h("b", {}, theyDone ? fmt(b) : "…")),
      ),
      theyDone ? null : h("div", { class: "muted center small" }, `${pName} hasn't finished yet. We've let them know it's their turn.`),
      recap(round, mine, theirs, { mineLabel: "You", theirLabel: pName }),
      h("button", { class: "btn", onclick: showHome }, "Back to quizzes"),
    ));
  }

  function recap(round, mine, theirs, { mineLabel, theirLabel, truthFrom }) {
    return h("div", { class: "recap" }, round.questions.map((q, k) => {
      const m = mine.get(k), t = theirs.get(k);
      const truth = truthFrom ? truthFrom.get(k)?.choice : q.answer;
      const mark = (a) => !a ? h("span", { class: "muted" }, "–") : a.correct == null ? h("span", {}, q.options[a.choice] ?? "–") : h("span", { class: a.correct ? "ok" : "no" }, a.correct ? `✓ ${a.points}` : "✗");
      return h("div", { class: "rq" },
        h("div", { class: "rqq" }, `${k + 1}. ${q.q}`),
        truth != null && truth >= 0 ? h("div", { class: "rqa" }, q.options[truth]) : null,
        h("div", { class: "rqs" }, h("span", { class: "muted" }, mineLabel), mark(m), h("span", { class: "muted" }, theirLabel), mark(t)),
      );
    }));
  }

  if (roundId) {
    const { data: r } = await sb.from("quiz_rounds").select("*").eq("id", roundId).maybeSingle();
    if (r) {
      rounds = await loadRounds().catch(() => []);
      const full = rounds.find((x) => x.id === r.id) || { ...r, total: r.questions.length };
      if (full.kind === "about" && full.subject !== uid() && !full.theirDone) {
        toast(`${state.partner?.display_name || "They"} haven't finished answering yet`);
        return showHome();
      }
      return (full.myDone ? showResults : playRound)(full);
    }
    toast("That quiz isn't here any more");
  }
  showHome();
}

function total(map) { let s = 0; for (const a of map.values()) s += a.points || 0; return s; }
function fmt(n) { return Number(n || 0).toLocaleString(); }
function initial(name) { return (name || "?").trim().charAt(0).toUpperCase(); }

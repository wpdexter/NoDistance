// Home: the two of you, what's waiting for each of you, who's winning, and what you've been up to.
import { sb, state, uid, notify, cfg } from "../api.js";
import { h, mount, timeAgo, clock, busy, toast, localDate } from "../ui.js";
import { inbox, onInbox, labelFor, linkFor, EMOJI } from "../inbox.js";
import { inviteCard, installHint } from "./onboarding.js";

// Kept between visits so the screen doesn't flicker while it refreshes.
const cache = { board: undefined, activity: undefined, streak: 0 };

export function renderHome(ctx) {
  const { partner, couple } = state;
  if (!partner) {
    return [installHint(), couple?.closed_at ? closedCard(ctx) : inviteCard(), welcomeAlone()];
  }

  const waiting = h("div", {});
  const theirs = h("div", {});
  const board = h("div", {});
  const feed = h("div", {});
  const streakEl = h("span", {});

  const paintInbox = () => {
    mount(waiting, waitingForMe(ctx));
    mount(theirs, waitingForThem(ctx));
  };
  paintInbox();
  // Keep these two lists live while Home is on screen.
  const off = onInbox(() => {
    if (!waiting.isConnected) { off(); return; }
    paintInbox();
  });

  const paintBoard = () => mount(board, scoreboard(cache.board));
  const paintFeed = () => mount(feed, activity(ctx, cache.activity));
  cache.streak = lockitStreak();
  const paintStreak = () => mount(streakEl, cache.streak ? `🔥 ${cache.streak}-day LockIt streak` : "");
  paintBoard(); paintFeed(); paintStreak();

  sb.rpc("my_scoreboard").then(({ data, error }) => { cache.board = error ? null : data; paintBoard(); });
  sb.rpc("my_activity", { lim: 25 }).then(({ data, error }) => { cache.activity = error ? null : data; paintFeed(); });

  return [
    installHint(),
    hero(couple, partner, streakEl),
    waiting,
    togetherRow(ctx),
    theirs,
    h("div", { class: "section-title" }, "Head to head"),
    board,
    h("div", { class: "section-title" }, "Lately"),
    feed,
  ];
}

// ---------- the two of you ----------

/** Days in a row you've both sent a LockIt (today counts once you both have). */
export function lockitStreak(photos = state.photos, tz = state.couple?.tz || "UTC", meId = uid(), now = Date.now()) {
  const day = (iso) => localDate(Date.parse(iso), tz);
  const mine = new Set(photos.filter((p) => p.user_id === meId).map((p) => day(p.taken_at)));
  const both = new Set(photos.filter((p) => p.user_id !== meId).map((p) => day(p.taken_at)).filter((d) => mine.has(d)));
  let d = localDate(now, tz), n = 0;
  const back = (s) => { const [y, m, dd] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd - 1)).toISOString().slice(0, 10); };
  if (!both.has(d)) d = back(d);
  while (both.has(d)) { n++; d = back(d); }
  return n;
}

const initial = (name) => (name || "?").trim().charAt(0).toUpperCase();

function hero(couple, partner, streakEl) {
  const days = Math.max(1, Math.floor((Date.now() - Date.parse(couple.created_at)) / 864e5) + 1);
  const theirHour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: partner.tz }).format(Date.now()));
  const sky = theirHour >= 7 && theirHour < 19 ? "☀️" : "🌙";
  return h("div", { class: "card hero-us" },
    h("div", { class: "pair" },
      h("div", { class: "person" }, h("div", { class: "avatar me" }, initial(state.me.display_name)), h("b", {}, "You")),
      h("div", { class: "beat" }, "💗"),
      h("div", { class: "person" }, h("div", { class: "avatar them" }, initial(partner.display_name)), h("b", {}, partner.display_name)),
    ),
    h("div", { class: "muted small center" }, `${sky} It's ${clock(Date.now(), partner.tz)} for ${partner.display_name}`),
    h("div", { class: "small center us-meta" }, `Day ${days} on ${cfg.appName || "Closer"}`, streakEl),
  );
}

function welcomeAlone() {
  return h("div", { class: "card stack center" },
    h("div", { style: { fontSize: "40px" } }, "💞"),
    h("b", {}, "Everything here is made for two"),
    h("div", { class: "muted small" }, "Once your person joins you'll see what's waiting for each of you, who's winning and what you've both been up to."),
  );
}

/** Shown to whoever stays when their person leaves. */
export function closedCard(ctx) {
  const c = state.couple;
  const fresh = h("button", { class: "btn" }, "Start fresh");
  fresh.onclick = () => busy(fresh, async () => {
    if (!confirm("Start fresh? You'll leave this space and can pair with someone new. Your old photos and games stay behind in it.")) return;
    const { error } = await sb.rpc("leave_couple");
    if (error) throw error;
    await ctx.route();
  });
  return h("div", { class: "card stack center" },
    h("div", { style: { fontSize: "40px" } }, "🕊️"),
    h("h2", {}, `${c.left_name || "Your person"} left`),
    h("p", { class: "muted small" }, "Your photos and games from before are still here for you to look back on. Nobody new can join this space."),
    h("p", { class: "muted small" }, "To pair with someone new, start fresh. You'll get a new code to send them."),
    fresh,
  );
}

// ---------- what's waiting ----------

function itemRow(ctx, i, who) {
  const go = () => ctx.go(linkFor(i));
  return h("button", { class: "wait-row" + (who === "me" ? " mine" : ""), onclick: who === "me" ? go : null, disabled: who !== "me" },
    h("span", { class: "wait-emoji" }, EMOJI[i.kind] || "💗"),
    h("span", { class: "wait-text" },
      h("span", {}, labelFor(i, who)),
      h("span", { class: "muted small" }, timeAgo(i.since)),
    ),
    who === "me" ? h("span", { class: "wait-go" }, i.kind === "pool" ? "Shoot" : i.kind === "doodle" ? "Guess" : i.kind.startsWith("lockit") ? "Open" : "Play") : null,
  );
}

function waitingForMe(ctx) {
  if (inbox.unavailable) return null;
  if (!inbox.loaded) return h("div", { class: "card muted small" }, "Checking what's waiting…");
  const live = inbox.me.find((i) => i.kind === "lockit_live");
  const rest = inbox.me.filter((i) => i !== live);
  return [
    live ? h("button", { class: "card live-now", onclick: () => ctx.go("./?lockit=now") },
      h("div", { class: "big" }, "📸 LockIt is live!"),
      h("div", {}, `Quick! Show ${state.partner.display_name} what you're up to`)) : null,
    h("div", { class: "section-title row between" },
      h("span", {}, "Waiting for you"),
      rest.length ? h("span", { class: "redcount inline" }, String(rest.length)) : null),
    rest.length
      ? h("div", { class: "card wait-list" }, rest.map((i) => itemRow(ctx, i, "me")))
      : h("div", { class: "card caught-up" }, h("span", {}, "✨"), h("span", {}, "You're all caught up. Start something below and it'll be their turn.")),
  ];
}

let lastNudge = 0;
function waitingForThem(ctx) {
  if (inbox.unavailable || !inbox.loaded) return null;
  const name = state.partner.display_name;
  const items = inbox.them;
  const nudge = h("button", { class: "btn ghost small" }, "💗 Nudge");
  nudge.onclick = () => busy(nudge, async () => {
    if (Date.now() - lastNudge < 60_000) { toast("You just nudged them. Give them a minute 💗"); return; }
    lastNudge = Date.now();
    const r = await notify({ type: "nudge" });
    toast(r?.sent ? `${name} got your nudge 💗` : `Sent. ${name} needs notifications on to see it`);
  });
  return [
    h("div", { class: "section-title" }, `Waiting on ${name}`),
    items.length
      ? h("div", { class: "card wait-list" }, items.map((i) => itemRow(ctx, i, "them")), h("div", { class: "row between nudge-row" }, h("span", { class: "muted small" }, "Give them a little push?"), nudge))
      : h("div", { class: "card caught-up muted" }, h("span", {}, "💤"), h("span", { class: "small" }, `Nothing's waiting on ${name} right now.`)),
  ];
}

function togetherRow(ctx) {
  const chip = (emoji, label, url) => h("button", { class: "do-chip", onclick: () => ctx.go(url) }, h("span", { class: "e" }, emoji), label);
  return [
    h("div", { class: "section-title" }, "Do something together"),
    h("div", { class: "do-row" },
      chip("✍️", "Words", "./?game=words"),
      chip("💞", "Questions", "./?game=know"),
      chip("🎨", "Draw", "./?game=doodle"),
      chip("🎱", "Pool", "./?game=pool"),
      chip("⚡", "Quiz", "./?game=quiz"),
      chip("🟪", "Word", "./?game=word"),
      chip("📸", "LockIt", "./?lockit=now"),
    ),
  ];
}

// ---------- head to head ----------

function scoreboard(b) {
  if (b === undefined) return h("div", { class: "card muted small" }, "Adding up the scores…");
  if (!b) return h("div", { class: "card muted small" }, "Scores will show here once you've played a few games.");
  const name = state.partner.display_name;
  const rows = [];
  let mine = 0, theirs = 0;
  const add = (emoji, label, a, c, sub, count = true) => {
    if (count) { if (a > c) mine++; else if (c > a) theirs++; }
    rows.push(h("div", { class: "vs-row" },
      h("span", { class: "vs-num" + (a > c ? " lead" : "") }, String(a)),
      h("span", { class: "vs-mid" }, h("span", {}, `${emoji} ${label}`), sub ? h("span", { class: "muted small" }, sub) : null),
      h("span", { class: "vs-num" + (c > a ? " lead" : "") }, String(c)),
    ));
  };
  const [pa, pb] = b.pool || [0, 0];
  if (pa + pb) add("🎱", "Pool wins", pa, pb);
  const [wa, wb, wt] = b.word || [0, 0, 0];
  if (wa + wb + wt) add("🟪", "Daily Word days won", wa, wb, wt ? `${wt} tied` : "");
  const [qa, qb, qt] = b.quiz || [0, 0, 0];
  if (qa + qb + qt) add("⚡", "Quiz wins", qa, qb, qt ? `${qt} tied` : "");
  const [da, db, solved, played] = b.doodle || [0, 0, 0, 0];
  if (played) add("🎨", "Doodle points", da, db, `${solved} of ${played} drawings guessed`);
  const [ar, at, br, bt] = b.knows || [0, 0, 0, 0];
  const pct = (r, t) => (t ? Math.round((100 * r) / t) : 0);
  if (at || bt) add("💞", "Knows the other best", pct(ar, at), pct(br, bt), "% right guessing each other's answers");

  if (!rows.length) return h("div", { class: "card muted small" }, "Play a game together and the scoreboard starts here.");
  const verdict = mine > theirs ? "You're ahead 👑" : theirs > mine ? `${name} is ahead 👑` : "Neck and neck 🤝";
  return h("div", { class: "card scoreboard" },
    h("div", { class: "vs-head" },
      h("div", { class: "who" + (mine > theirs ? " crown" : "") }, h("div", { class: "avatar me" }, initial(state.me.display_name)), "You"),
      h("div", { class: "vs-total" }, h("b", {}, `${mine} – ${theirs}`), h("span", { class: "muted small" }, verdict)),
      h("div", { class: "who" + (theirs > mine ? " crown" : "") }, h("div", { class: "avatar them" }, initial(name)), name),
    ),
    rows,
  );
}

// ---------- activity ----------

export function describe(ev, meId = uid(), name = state.partner?.display_name || "They") {
  const mine = ev.actor === meId;
  const X = mine ? "You" : name;
  const their = mine ? "your" : "their";
  const i = ev.info || {};
  const q = (s) => `“${s}”`;
  switch (ev.kind) {
    case "photo": return `${X} sent a LockIt${i.theme ? ` for ${q(i.theme)}` : ""}${i.on_time ? " ⚡ on time" : ""}${i.caption ? `: ${i.caption}` : ""}`;
    case "words": return `${X} wrote ${their} words from the day`;
    case "know_answered": return `${X} answered the day's questions`;
    case "know_guessed": return `${X} guessed ${mine ? `${name}'s` : "your"} answers` + (i.pending ? "" : `: ${i.right + i.close / 2}/${i.total}`.replace(".5", "½"));
    case "word": return i.solved ? `${X} got the daily word in ${i.n}` : `${X} didn't get the daily word`;
    case "quiz_start": return i.quiz === "about" ? `${X} answered questions about ${mine ? "yourself" : "themselves"}` : `${X} started a quiz: ${q(i.title)}`;
    case "quiz_done":
      if (i.quiz === "about") return mine ? `You guessed ${i.right}/${i.total} about ${name}` : `${name} guessed ${i.right}/${i.total} about you`;
      return `${X} finished ${q(i.title)}` + (i.points != null ? ` with ${i.points} points` : "");
    case "doodle_drawn": return `${X} drew something`;
    case "doodle_result": return i.result === "solved"
      ? `${X} guessed ${i.word ? q(i.word) : "the drawing"}${i.points ? ` (+${i.points})` : ""}`
      : `${X} couldn't guess ${i.word ? q(i.word) : "the drawing"}`;
    case "pool_new": return `${X} racked up a game of pool`;
    case "pool_win": return i.resigned ? `${X} won at pool (the other side conceded)` : `${X} won a game of pool`;
    default: return `${X} did something`;
  }
}

const ACT_EMOJI = { photo: "📸", words: "✍️", know_answered: "💞", know_guessed: "💞", word: "🟪", quiz_start: "⚡", quiz_done: "⚡", doodle_drawn: "🎨", doodle_result: "🎨", pool_new: "🎱", pool_win: "🏆" };
function actLink(ev) {
  switch (ev.kind) {
    case "photo": return "./?tab=lockit";
    case "words": return "./?game=words";
    case "know_answered": case "know_guessed": return "./?game=know";
    case "word": return "./?game=word";
    case "quiz_start": case "quiz_done": return `./?game=quiz&round=${ev.ref}`;
    case "doodle_drawn": case "doodle_result": return `./?game=doodle&round=${ev.ref}`;
    default: return `./?game=pool&round=${ev.ref}`;
  }
}

function activity(ctx, list) {
  if (list === undefined) return h("div", { class: "card muted small" }, "Loading…");
  if (!list?.length) return h("div", { class: "card muted small" }, "Nothing yet. Everything you both do shows up here.");
  return h("div", { class: "card feed" }, list.map((ev) =>
    h("button", { class: "feed-row", onclick: () => ctx.go(actLink(ev)) },
      h("div", { class: "avatar sm " + (ev.actor === uid() ? "me" : "them") }, initial(ev.actor === uid() ? state.me.display_name : state.partner.display_name)),
      h("div", { class: "feed-text" }, h("span", {}, `${ACT_EMOJI[ev.kind] || "💗"} ${describe(ev)}`), h("span", { class: "muted small" }, timeAgo(ev.at))),
    )));
}


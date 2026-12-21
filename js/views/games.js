import { state } from "../api.js";
import { h, mount } from "../ui.js";
import { badge, loadInbox } from "../inbox.js";

const SOON = [
  { emoji: "🔎", name: "Word Search", about: "Grids made from your own words: places, inside jokes, pet names." },
  { emoji: "🧩", name: "Mini Crossword", about: "A small daily crossword you can race each other on." },
];

export function openGame(name, outer, params = {}) {
  // Whatever happened in the game, the red badges may have changed.
  const ctx = { ...outer, rerender: () => { outer.rerender(); loadInbox(); } };
  if (name === "word") {
    import("../games/daily-word.js").then((m) => m.openDailyWord({ onClose: () => ctx.rerender() }));
  }
  if (name === "quiz") {
    import("../games/quiz.js").then((m) => m.openQuiz({ roundId: params.round, onClose: () => ctx.rerender() }));
  }
  if (name === "words") {
    import("../games/words.js").then((m) => m.openWords({ onClose: () => ctx.rerender() }));
  }
  if (name === "know") {
    import("../games/know.js").then((m) => m.openKnow({ onClose: () => ctx.rerender() }));
  }
  if (name === "pool") {
    import("../games/pool.js").then((m) => m.openPool({ gameId: params.round, onClose: () => ctx.rerender() }));
  }
  if (name === "doodle") {
    import("../games/doodle.js").then((m) => m.openDoodle({ doodleId: params.round, onClose: () => ctx.rerender() }));
  }
}

export function renderGames(ctx) {
  const wordStatus = h("div", { class: "muted small" }, "Same word for both of you, every day.");
  const wordTile = h("button", { class: "card game-tile playable", style: { width: "100%", textAlign: "left" }, onclick: () => openGame("word", ctx) },
    h("div", { class: "emoji" }, "🟪"),
    h("div", {},
      h("div", { class: "row between" }, h("h3", {}, "Daily Word", badge("word", "inline")), h("span", { class: "play" }, "PLAY")),
      wordStatus,
    ),
  );
  // Fill in today's status without holding up the screen.
  import("../games/daily-word.js").then(async (m) => {
    const date = m.todayStr();
    const { mine, theirs } = await m.loadWordGames();
    const me = mine.find((g) => g.game_date === date);
    const them = theirs.find((g) => g.game_date === date);
    const name = state.partner?.display_name;
    const mineText = !me?.guesses?.length ? "Today's word is waiting" : me.finished ? (me.solved ? `You got it in ${me.guesses.length} ✓` : "You didn't get it today") : `You're on guess ${me.guesses.length + 1}`;
    const theirText = !name ? "" : !them?.n_guesses ? ` · ${name} hasn't played` : them.finished ? (them.solved ? ` · ${name}: ${them.n_guesses} ✓` : ` · ${name}: ✗`) : ` · ${name} is playing`;
    mount(wordStatus, mineText + theirText);
  }).catch(() => {});

  const quizTile = h("button", { class: "card game-tile playable", style: { width: "100%", textAlign: "left" }, onclick: () => openGame("quiz", ctx) },
    h("div", { class: "emoji" }, "⚡"),
    h("div", {},
      h("div", { class: "row between" }, h("h3", {}, "Quiz Battle", badge("quiz", "inline")), h("span", { class: "play" }, "PLAY")),
      h("div", { class: "muted small" }, "Timed trivia, live together or one now, one later. Plus “how well do you know me?”"),
    ),
  );

  const doodleTile = h("button", { class: "card game-tile playable", style: { width: "100%", textAlign: "left" }, onclick: () => openGame("doodle", ctx) },
    h("div", { class: "emoji" }, "🎨"),
    h("div", {},
      h("div", { class: "row between" }, h("h3", {}, "Doodle Guess", badge("doodle", "inline")), h("span", { class: "play" }, "PLAY")),
      h("div", { class: "muted small" }, "One of you draws, the other guesses. Watch live or guess from a replay."),
    ),
  );

  const poolTile = h("button", { class: "card game-tile playable", style: { width: "100%", textAlign: "left" }, onclick: () => openGame("pool", ctx) },
    h("div", { class: "emoji" }, "🎱"),
    h("div", {},
      h("div", { class: "row between" }, h("h3", {}, "Pool", badge("pool", "inline")), h("span", { class: "play" }, "PLAY")),
      h("div", { class: "muted small" }, "8-ball, one shot at a time. Take yours, they watch it back and take theirs."),
    ),
  );

  const wordsStatus = h("div", { class: "muted small" }, "Something you thought, heard or saw today. Theirs unlocks once you've written yours.");
  const wordsTile = h("button", { class: "card game-tile playable", style: { width: "100%", textAlign: "left" }, onclick: () => openGame("words", ctx) },
    h("div", { class: "emoji" }, "✍️"),
    h("div", {},
      h("div", { class: "row between" }, h("h3", {}, "Words from the day", badge("words", "inline")), h("span", { class: "play" }, "PLAY")),
      wordsStatus,
    ),
  );
  import("../games/words.js").then(async (m) => {
    const d = await m.loadWords(1);
    const t = d.byDate.get(d.today) || {};
    const name = state.partner?.display_name;
    const theirs = !name ? "" : d.theyDidToday || t.them ? (t.me ? ` · ${name} too 💞` : ` · ${name} has written 🔒`) : ` · ${name} hasn't yet`;
    mount(wordsStatus, (t.me ? "You've written today's" : "Today's are waiting") + theirs);
  }).catch(() => {});

  const knowStatus = h("div", { class: "muted small" }, "3 questions a day. Answer for yourself, then guess their answers.");
  const knowTile = h("button", { class: "card game-tile playable", style: { width: "100%", textAlign: "left" }, onclick: () => openGame("know", ctx) },
    h("div", { class: "emoji" }, "💞"),
    h("div", {},
      h("div", { class: "row between" }, h("h3", {}, "Getting to know you", badge("know", "inline")), h("span", { class: "play" }, "PLAY")),
      knowStatus,
    ),
  );

  return [
    h("div", { class: "section-title" }, "Play now"),
    wordsTile,
    knowTile,
    wordTile,
    quizTile,
    doodleTile,
    poolTile,
    h("div", { class: "section-title" }, "Coming soon"),
    SOON.map((g) => h("div", { class: "card game-tile" },
      h("div", { class: "emoji" }, g.emoji),
      h("div", {},
        h("div", { class: "row between" }, h("h3", {}, g.name), h("span", { class: "soon" }, "SOON")),
        h("div", { class: "muted small" }, g.about),
      ),
    )),
  ];
}

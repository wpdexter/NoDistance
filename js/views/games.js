import { h } from "../ui.js";

const GAMES = [
  { emoji: "🟩", name: "Daily Word", about: "Same 5-letter word for both of you each day. Compare scores." },
  { emoji: "🔎", name: "Word Search", about: "Grids made from your own words: places, inside jokes, pet names." },
  { emoji: "🧩", name: "Mini Crossword", about: "A small daily crossword you can race each other on." },
  { emoji: "⚡", name: "Quiz Battle", about: "Live timed quizzes head-to-head, plus “how well do you know me?”" },
  { emoji: "🎱", name: "Pool", about: "Turn-based 8-ball. Take your shot, they get a notification." },
];

export function renderGames() {
  return [
    h("div", { class: "section-title" }, "Games"),
    GAMES.map((g) => h("div", { class: "card game-tile" },
      h("div", { class: "emoji" }, g.emoji),
      h("div", {},
        h("div", { class: "row between" }, h("h3", {}, g.name), h("span", { class: "soon" }, "SOON")),
        h("div", { class: "muted small" }, g.about),
      ),
    )),
  ];
}

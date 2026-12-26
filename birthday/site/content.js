// EVERYTHING JAMIMA READS IS IN THIS FILE.
// Replace each "TODO: ..." with your own words, keeping the quote marks.
// Need a " inside your text? Use ' instead, or type \"
// Anything still starting with TODO is hidden on the real site, so she never sees a gap.
// Add or delete as many moments, wins, reasons and questions as you like.
// Photos are added separately with ../photo-tool.html, and matched by the "id" of each item.

window.CONTENT = {
  her: "Jamima",
  me: "Dexter",

  // Optional. Leave "" and the present opens straight away. To keep it shut until midnight,
  // put her birthday here as "YEAR-MONTH-DAYT00:00", e.g. "2030-06-15T00:00" (uses the clock on her phone).
  opensAt: "",

  // Optional. Put an mp3 in this folder and write its name, e.g. "our-song.mp3". It starts when she opens the present.
  song: "",

  hero: {
    title: "Happy birthday, Jamima",
    line: "Our second one together. I made you something.",
  },

  // How many candles are on the cake (1 to 9).
  candles: 7,
  wish: "Wish made. Don't tell me what it was.",

  // THE BIRTHDAY MESSAGE: short and happy. One line per paragraph.
  birthdayMessage: [
    "TODO: Open with the birthday wish, the way you'd say it out loud to her.",
    "TODO: One thing you hope this next year brings her.",
  ],

  // OUR YEAR: in order. Photos go to the matching id.
  moments: [
    { id: "moment-1", when: "TODO: Month", title: "TODO: Your last birthday", text: "TODO: What you did for her first birthday together, and one small detail only you two would remember." },
    { id: "moment-2", when: "TODO: Month", title: "TODO: A trip or a day out", text: "TODO: Where you went and the bit that made you laugh." },
    { id: "moment-3", when: "TODO: Month", title: "TODO: An ordinary day", text: "TODO: A normal day you still think about, and why." },
    { id: "moment-4", when: "TODO: Month", title: "TODO: A day she looked amazing", text: "TODO: What the occasion was and what you thought when you saw her." },
    { id: "moment-5", when: "TODO: Month", title: "TODO: A first", text: "TODO: Something you two did for the first time this year." },
    { id: "moment-6", when: "TODO: Month", title: "TODO: The most recent one", text: "TODO: What you've been up to lately." },
  ],

  // HER ACHIEVEMENTS: "ribbon" is the one or two words on the rosette.
  wins: [
    { id: "win-1", ribbon: "Proud", title: "TODO: Her biggest achievement this year", text: "TODO: What it took to get there, and what you saw her do that nobody else did." },
    { id: "win-2", ribbon: "Brave", title: "TODO: Something she was nervous about and did anyway", text: "TODO: How it went." },
    { id: "win-3", ribbon: "Best", title: "TODO: Something she got really good at", text: "TODO: How you noticed." },
    { id: "win-4", ribbon: "Kind", title: "TODO: Something she did for someone else", text: "TODO: What it meant to them, or to you." },
  ],

  // QUIZ: answer is the position of the right option: 0 is the first, 1 the second, and so on.
  quiz: [
    { q: "TODO: Where was our first date?", options: ["Option one", "Option two", "Option three"], answer: 0, after: "TODO: What you remember about it." },
    { q: "TODO: Who said 'I love you' first?", options: ["You", "Me", "Same time"], answer: 0, after: "TODO: Tell the story in a line." },
    { q: "TODO: What do I always order?", options: ["Option one", "Option two", "Option three"], answer: 0, after: "TODO: A cheeky line." },
  ],

  // REASONS JAR: she pulls these out one at a time. Aim for 15 or more. Short and specific is best.
  reasons: [
    "TODO: The way she does something in particular",
    "TODO: Something she always says",
    "TODO: How she treats people",
    "TODO: Something she does without noticing",
    "TODO: How she makes you feel on a bad day",
  ],

  // SCRATCH CARD: a real present, a plan or a promise.
  scratch: "TODO: What she's won, like dinner on Saturday, a trip, or a promise",

  // Optional: an infinity-and-heart piece of jewellery that lights up around a message. TODO in the title hides it.
  motif: { title: "TODO: What the symbol means to you both", inside: "Always", message: ["TODO: The story behind it."] },

  // THE LETTER: the heartfelt one, saved for the end. One line per paragraph, as many as you like.
  letter: [
    "TODO: Say how it felt when you first met her, or the moment you knew.",
    "TODO: What this year with her has changed in you.",
    "TODO: Something hard you got through together, or something she did that you never properly thanked her for.",
    "TODO: What you're looking forward to with her.",
  ],
  signOff: "All my love,",

  ending: "Happy birthday, my love.",
};

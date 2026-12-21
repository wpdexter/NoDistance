# Closer 💗📸

A private app for two people in a long-distance relationship, starting with **LockIt** (a daily random photo moment), plus games to play together. It runs as a web app that you add to your iPhone's Home Screen, so it's free: no App Store and no developer account.

**First-time setup: see [SETUP.md](SETUP.md).**

## What's in it (stage 1)

- **LockIt**: once a day, at a random secret time, you both get a notification. Each of you has a few minutes to snap the day's prompt ("something you ate today", "a cool outfit", "something blue"), which stays a surprise until it goes off. Photos taken in time get the ⚡ on-time badge. You can also send one any time.
- **Memories**: every LockIt from both of you, day by day.
- **Reactions and nudges**: react to their photo, or send a "💗 thinking of you" notification.
- **Time zones**: shows their local time, and picks LockIt times when you're both awake.
- **Home Screen widget**: their latest photo, through the free Scriptable app.

## Together

- **Home tab**: the two of you side by side, with what's waiting for you (your shot, their drawing to guess, today's questions…), what's waiting on them (with a nudge), a head-to-head scoreboard across every game, and a feed of everything you've both done lately.
- **Red counts**: on each game, on the LockIt and Games tabs, and on the app icon on your Home Screen, whenever your person has played and it's your turn.
- **Reminders**: if a turn has waited 3 hours you get one gentle push, and at 8pm one summary of anything still waiting. Both can be switched off in the Us tab, and nothing is sent outside your LockIt hours.
- **Leaving a pair**: Us tab → Leave. What you made together stays with the other person, and that space closes so nobody new can join it and see it.

## Games

- **Daily Word**: the same 5-letter word for both of you each day, in six tries. You can't see their guesses until you've finished, then you compare: head-to-head record, streaks and the spread of your scores.
- **Quiz Battle**: 10 timed questions, with more points for faster right answers. Play live (you go in lockstep and see each other's picks after every question), or one of you plays now and the other plays later. There are 140 trivia questions across 7 categories.
- **How well do you know me?**: answer 10 this-or-that questions about yourself, then your person guesses your answers against the clock.
- **Doodle Guess**: pick something to draw (or your own idea) and you get 90 seconds. Your person watches live and types guesses, or guesses later from a replay. Faster guesses score more, letters are revealed as hints, and every drawing ends up in your gallery.
- **Words from the day**: each of you writes something you thought, heard or saw that day. Theirs stays locked until you've written yours, then you can react. You can edit yours until they've written theirs.
- **Getting to know you**: 3 questions a day, the same for both of you. Answer for yourself (pick one of four, or write your own), then guess their answers. Picked answers are marked automatically; anything written in is marked right, close or wrong by the person it's about.
- **Pool**: 8-ball, one shot at a time. Drag to aim, pull the cue to set the power, add follow or draw. Your person gets a notification, watches your shot played back, then takes theirs. If you're both in the game you see each other aim live. Usual rules: claim solids or stripes, fouls give ball in hand, and you call the pocket for the 8.
- **Coming next:** Word Search, Mini Crossword.

## How it's built

| Part | What |
|---|---|
| `index.html`, `js/`, `css/` | The app: plain JavaScript modules, no build step |
| `sw.js`, `manifest.webmanifest` | Lets it install like an app and receive notifications |
| `config.js` | Your Supabase address and public keys (safe to publish) |
| `supabase/schema.sql` | Database tables and privacy rules |
| `supabase/functions/api/index.ts` | Server: daily random timer, notifications, widget feed |
| `supabase/cron.sql` | Runs the timer every 5 minutes |
| `tools/keys.html` | Makes your notification keys in your browser |
| `js/games/` | The games. Word lists are from SCOWL by Kevin Atkinson (license in `vendor/scowl.LICENSE`) |
| `supabase/daily-word.sql` | Daily Word's table and its no-spoilers rule |
| `supabase/quiz.sql` | Quiz Battle: rounds, server-side scoring, and answers you can only see after giving yours |
| `supabase/daily.sql` | LockIt's daily prompts, Words from the day (hidden until you've written yours) and Getting to know you (their answers hidden until you've guessed). Also moves any old Daily Snap photos into LockIt |
| `supabase/pool.sql` | Pool: games and every shot, so the other person can watch it back; only whoever's turn it is can shoot |
| `supabase/together.sql` | What's waiting for each of you, scores, the activity feed, reminders and leaving a pair. Run it after the files above |
| `supabase/doodle.sql` | Doodle Guess: drawings, a word the guesser can't read until it's over, server-checked guesses and hints |
| `vendor/supabase.js` | Supabase JS client v2.120.1 (MIT) |

Hosted free on GitHub Pages, with a free Supabase project behind it.

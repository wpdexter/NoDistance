// Doodle Guess: one of you draws, the other guesses. Watch live while they draw,
// or guess later from a replay. Every finished drawing goes in your gallery.
import { sb, state, uid, notify } from "../api.js";
import { h, mount, toast, busy, timeAgo } from "../ui.js";
import { EASY, MEDIUM, HARD, US } from "./doodle-words.js";

export const DRAW_LIMIT = 90000;  // ms to draw
const COLORS = ["#1d1a22", "#e8384f", "#fd8a2e", "#f7c51e", "#3cb55a", "#2f86eb", "#8b5cf6", "#ff7eb6", "#8b5a2b", "#9aa0a6"];
const SIZES = [7, 16, 34];        // brush widths, in thousandths of the board
const PAPER = "#ffffff";
const HINTS_AT = [45000, 75000, 105000];

// ---------- pure helpers (exported for tests) ----------
// A drawing is a list of steps: a stroke {c, w, p: [x, y, t, x, y, t, ...]}, an undo {u: t} or a clear {x: t}.
// x and y run 0–1000 across the board; t is ms since they started drawing.

export const opTime = (op) => (op.p ? op.p[2] : op.u ?? op.x ?? 0);
export const endTime = (ops) => ops.reduce((m, op) => Math.max(m, op.p ? op.p[op.p.length - 1] : opTime(op)), 0);

/** The strokes showing at time T (undo and clear applied). */
export function strokesAt(ops, T = Infinity) {
  const out = [];
  for (const op of ops) {
    if (opTime(op) > T) break;
    if (op.p) {
      let n = op.p.length;
      if (op.p[n - 1] > T) { n = 3; while (n + 3 <= op.p.length && op.p[n + 2] <= T) n += 3; }
      out.push(n === op.p.length ? op : { c: op.c, w: op.w, p: op.p.slice(0, n) });
    } else if (op.u != null) out.pop();
    else if (op.x != null) out.length = 0;
  }
  return out;
}

/** Same drawing with long pauses squeezed out, so a replay doesn't sit still while they were thinking. */
export function compress(ops, maxGap = 1200) {
  let prevIn = 0, prevOut = 0;
  const map = (t) => { prevOut += Math.min(Math.max(t - prevIn, 0), maxGap); prevIn = t; return prevOut; };
  return ops.map((op) => {
    if (op.p) { const p = op.p.slice(); for (let k = 2; k < p.length; k += 3) p[k] = map(op.p[k]); return { c: op.c, w: op.w, p }; }
    return op.u != null ? { u: map(op.u) } : { x: map(op.x) };
  });
}

/** Apply a live update from the drawer. Returns false if we've missed something and need a full copy. */
export function mergeDelta(ops, m) {
  if (m.i > ops.length) return false;
  if (m.p) {
    const cur = ops[m.i];
    if (!cur) { if (m.o !== 0) return false; ops[m.i] = { c: m.c, w: m.w, p: m.p.slice() }; return true; }
    if (!cur.p) return false;
    if (cur.p.length < m.o) return false;
    cur.p.length = m.o;  // ignore anything we already had
    cur.p.push(...m.p);
    return true;
  }
  ops[m.i] = m.u != null ? { u: m.u } : { x: m.x };
  return true;
}

/** Three ideas: one easy, one medium, one tricky (or one just for you two), avoiding recent ones. */
export function pickWords(recent = [], rnd = Math.random) {
  const used = new Set(recent.map((w) => w.toLowerCase()));
  const one = (list) => { const fresh = list.filter((w) => !used.has(w)); const from = fresh.length ? fresh : list; return from[Math.floor(rnd() * from.length)]; };
  const third = rnd() < 0.35 ? { word: one(US), level: "Just us" } : { word: one(HARD), level: "Tricky" };
  return [{ word: one(EASY), level: "Easy" }, { word: one(MEDIUM), level: "Medium" }, third];
}

export const pointsAt = (ms) => Math.max(100, 1000 - Math.floor(ms / 200));
export const drawerShare = (pts) => Math.floor((pts || 0) / 2);

/** Paint strokes onto a 2D canvas context of the given pixel size. */
export function paint(ctx, strokes, size) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const s = size / 1000;
  for (const st of strokes) {
    const p = st.p, lw = Math.max(1, st.w * s);
    ctx.strokeStyle = ctx.fillStyle = st.c;
    if (p.length <= 3) { ctx.beginPath(); ctx.arc(p[0] * s, p[1] * s, lw / 2, 0, Math.PI * 2); ctx.fill(); continue; }
    ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(p[0] * s, p[1] * s);
    for (let k = 3; k < p.length; k += 3) ctx.lineTo(p[k] * s, p[k + 1] * s);
    ctx.stroke();
  }
}

// ---------- board (a canvas that keeps itself sharp) ----------

function makeBoard() {
  const canvas = h("canvas", { class: "dboard" });
  const ctx = canvas.getContext("2d");
  let strokes = [];
  const draw = (s = strokes) => { strokes = s; if (canvas.width) paint(ctx, strokes, canvas.width); };
  const fit = () => {
    const px = Math.round(canvas.clientWidth * Math.min(window.devicePixelRatio || 1, 3));
    if (px && px !== canvas.width) { canvas.width = canvas.height = px; draw(); }
  };
  const ro = new ResizeObserver(fit);
  ro.observe(canvas);
  return { canvas, draw, fit, stop: () => ro.disconnect() };
}

function thumbnail(ops) {
  const c = document.createElement("canvas");
  c.width = c.height = 240;
  paint(c.getContext("2d"), strokesAt(ops), 240);
  return c.toDataURL("image/jpeg", 0.72);
}

// ---------- data ----------

const COLS = "id,couple_id,drawer,mask,draw_ms,drawing_done,thumb,guess_started_at,guesses,result,points,finished_at,created_at";

async function loadDoodles() {
  const { data, error } = await sb.from("doodles").select(COLS).order("created_at", { ascending: false }).limit(80);
  if (error) throw error;
  const ids = data.map((d) => d.id);
  const words = new Map();
  if (ids.length) {
    const w = await sb.from("doodle_words").select("*").in("doodle_id", ids);
    for (const r of w.data || []) words.set(r.doodle_id, r.word);
  }
  return data.map((d) => ({ ...d, word: words.get(d.id) || null }));
}

async function loadOne(id, withStrokes = true) {
  const { data, error } = await sb.from("doodles").select(withStrokes ? COLS + ",strokes" : COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { data: w } = await sb.from("doodle_words").select("word").eq("doodle_id", id).maybeSingle();
  return { ...data, word: w?.word || null };
}

const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; };

// ---------- screens ----------

export async function openDoodle({ doodleId, onClose } = {}) {
  const root = h("div", { class: "overlay-full game doodle" });
  const body = h("div", { class: "dbody" });
  const titleEl = h("div", { class: "dtitle" }, "Doodle Guess");
  const sideEl = h("div", { class: "dside" });
  let cleanup = null;
  const stopScreen = () => { const c = cleanup; cleanup = null; c?.(); };
  const close = () => { stopScreen(); root.remove(); onClose?.(); };
  mount(root,
    h("div", { class: "bar" }, h("button", { class: "round", onclick: close, "aria-label": "Close" }, "✕"), titleEl, sideEl),
    body,
  );
  document.body.append(root);

  const me = () => state.me.display_name;
  const pName = state.partner?.display_name || "your person";
  const setTitle = (t, side = "") => { titleEl.textContent = t; mount(sideEl, side); };

  // ----- home -----
  async function showHome() {
    stopScreen();
    setTitle("Doodle Guess");
    mount(body, h("div", { class: "muted center", style: { marginTop: "40px" } }, "Loading…"));
    let list;
    try { list = await loadDoodles(); } catch (e) { console.error(e); return mount(body, h("div", { class: "muted center" }, "Couldn't load drawings. Check your connection.")); }

    const mine = (d) => d.drawer === uid();
    let myPts = 0, theirPts = 0;
    for (const d of list) if (d.result === "solved") {
      if (mine(d)) { myPts += drawerShare(d.points); theirPts += d.points; } else { myPts += d.points; theirPts += drawerShare(d.points); }
    }
    const recentMs = Date.now() - 30 * 60e3;
    const toGuess = list.filter((d) => !mine(d) && !d.result && (d.drawing_done || Date.parse(d.created_at) > recentMs));
    const myOpen = list.filter((d) => mine(d) && !d.result);
    const gallery = list.filter((d) => d.result && d.thumb);
    const recentWords = list.filter(mine).slice(0, 30).map((d) => d.word).filter(Boolean);

    mount(body,
      state.partner ? h("div", { class: "qrecord" },
        h("div", {}, h("b", {}, myPts.toLocaleString()), h("span", {}, "You")),
        h("div", { class: "muted small" }, "Points"),
        h("div", {}, h("b", {}, theirPts.toLocaleString()), h("span", {}, pName)),
      ) : null,
      toGuess.length ? [
        h("div", { class: "section-title" }, "Your turn to guess"),
        toGuess.map((d) => row(d, "🤔", d.drawing_done ? `Guess ${pName}'s drawing` : `${pName} is drawing now 👀`, d.drawing_done ? wordsHint(d.mask) : "Tap to watch live and guess", () => guessScreen(d))),
      ] : null,
      h("button", { class: "card dnew", onclick: () => chooseWord(recentWords) },
        h("div", { class: "emoji" }, "🎨"),
        h("div", {}, h("h3", {}, `Draw something for ${pName}`), h("div", { class: "muted small" }, "Pick an idea, then you've got 90 seconds. They can watch live or guess later.")),
      ),
      myOpen.length ? [
        h("div", { class: "section-title" }, "Your drawings"),
        myOpen.map((d) => !d.drawing_done
          ? row(d, "✏️", "Finish your drawing", `${d.word} · ${Math.max(0, Math.ceil((DRAW_LIMIT - d.draw_ms) / 1000))}s left`, () => resumeDrawing(d))
          : row(d, "⏳", `Waiting for ${pName} to guess`, `${d.word} · ${d.guess_started_at ? `${pName} is on it` : "not opened yet"}`, () => waitScreen(d))),
      ] : null,
      gallery.length ? [
        h("div", { class: "section-title" }, "Gallery"),
        h("div", { class: "dgallery" }, gallery.map((d) => h("button", { class: "dthumb", onclick: () => showResult(d.id) },
          h("img", { src: d.thumb, alt: d.word || "" }),
          h("div", { class: "dthumb-cap" },
            h("span", {}, d.result === "solved" ? "✓" : "✗"),
            h("b", {}, d.word || "?"),
          ),
          h("div", { class: "dthumb-by" }, mine(d) ? "by you" : `by ${pName}`),
        ))),
      ] : null,
    );
  }

  function row(d, emoji, title, sub, onclick) {
    return h("button", { class: "card qround", onclick },
      d.thumb && (d.result || d.drawer === uid()) ? h("img", { class: "dmini", src: d.thumb, alt: "" }) : h("div", { class: "emoji" }, emoji),
      h("div", { style: { flex: 1, minWidth: 0 } },
        h("div", { class: "row between" }, h("h3", {}, title), h("span", { class: "muted small" }, timeAgo(d.created_at))),
        h("div", { class: "muted small" }, sub),
      ),
    );
  }

  // ----- choosing what to draw -----
  function chooseWord(recent) {
    stopScreen();
    setTitle("Pick something to draw");
    const cards = h("div", { class: "dchoices" });
    const shuffleWords = () => mount(cards, pickWords(recent).map((o) =>
      h("button", { class: "dchoice", onclick: (e) => start(o.word, e.currentTarget) },
        h("span", { class: "lvl " + o.level.replace(/\s/g, "").toLowerCase() }, o.level),
        h("b", {}, o.word),
      )));
    shuffleWords();
    const own = h("input", { class: "input", maxlength: 30, placeholder: "e.g. our first date", autocomplete: "off", autocapitalize: "none" });
    const ownBtn = h("button", { class: "btn small" }, "Draw it");
    ownBtn.onclick = () => start(own.value, ownBtn);
    own.addEventListener("keydown", (e) => { if (e.key === "Enter") ownBtn.click(); });

    async function start(word, btn) {
      word = word.trim().replace(/\s+/g, " ");
      if (word.replace(/[^\p{L}\p{N}]/gu, "").length < 2 || word.length > 30 || !/^[\p{L}\p{N} '-]+$/u.test(word)) return toast("Use 2 to 30 letters (spaces and dashes are fine)");
      await busy(btn, async () => {
        try {
          const d = await rpc("doodle_start", { w: word });
          notify({ type: "game", title: `🎨 ${me()} is drawing something for you`, body: "Open now to watch live and guess, or guess later.", url: `./?game=doodle&round=${d.id}`, tag: "doodle-" + d.id });
          drawScreen({ ...d, word: word }, []);
        } catch (e) { toast(e.message || "Couldn't start"); }
      });
    }

    mount(body, h("div", { class: "dpick" },
      h("div", { class: "muted center" }, `${pName} won't see the word, only your drawing.`),
      cards,
      h("button", { class: "btn ghost", onclick: shuffleWords }, "🔄 Other ideas"),
      h("div", { class: "section-title" }, "Or your own idea"),
      h("div", { class: "row", style: { gap: "8px" } }, own, ownBtn),
      h("div", { class: "muted small center" }, "Inside jokes welcome 😉"),
    ));
  }

  async function resumeDrawing(d) {
    const full = await loadOne(d.id).catch(() => null);
    if (!full) return toast("That drawing isn't here any more");
    if (full.drawing_done) return waitScreen(full);
    drawScreen(full, full.strokes || []);
  }

  // ----- drawing -----
  function drawScreen(d, startOps) {
    stopScreen();
    const ops = startOps.map((op) => (op.p ? { ...op, p: op.p.slice() } : { ...op }));
    const board = makeBoard();
    const timerEl = h("span", { class: "dclock" }, "90");
    setTitle(d.word, timerEl);
    let color = COLORS[0], size = SIZES[1], erasing = false;
    let finished = false, solved = null, partnerHere = false, dirty = false;
    const base = d.draw_ms || 0;
    const t0 = performance.now();
    const now = () => Math.round(base + performance.now() - t0);
    const status = h("div", { class: "dstatus" });
    const feed = h("div", { class: "dfeed" });
    const guesses = [];

    // tools
    const swatches = COLORS.map((c) => h("button", { class: "swatch", style: { background: c }, "aria-label": "Colour", onclick: () => { color = c; erasing = false; syncTools(); } }));
    const sizes = SIZES.map((s, k) => h("button", { class: "dsize", "aria-label": "Brush size", onclick: () => { size = s; syncTools(); } }, h("i", { style: { width: `${8 + k * 7}px`, height: `${8 + k * 7}px` } })));
    const eraser = h("button", { class: "dtool", onclick: () => { erasing = !erasing; syncTools(); } }, "🧽");
    const undo = h("button", { class: "dtool", onclick: () => { if (strokesAt(ops).length) { ops.push({ u: now() }); changed(); } } }, "↩︎");
    const clear = h("button", { class: "dtool", onclick: () => { if (strokesAt(ops).length && confirm("Clear the whole drawing?")) { ops.push({ x: now() }); changed(); } } }, "🗑");
    const syncTools = () => {
      swatches.forEach((b, k) => b.classList.toggle("on", !erasing && COLORS[k] === color));
      sizes.forEach((b, k) => { b.classList.toggle("on", SIZES[k] === size); b.querySelector("i").style.background = erasing ? "#ccc" : color; });
      eraser.classList.toggle("on", erasing);
    };
    syncTools();
    const doneBtn = h("button", { class: "btn" }, "Done ✓");
    doneBtn.onclick = () => finish();

    mount(body, h("div", { class: "ddraw" },
      h("div", { class: "dboard-wrap" }, board.canvas),
      status,
      h("div", { class: "dtools" }, h("div", { class: "dcolors" }, swatches), h("div", { class: "dtoolrow" }, sizes, h("span", { class: "dsep" }), eraser, undo, clear)),
      feed,
      doneBtn,
    ));
    board.fit();
    board.draw(strokesAt(ops));

    // pen input
    let pen = null;
    const pos = (e) => {
      const r = board.canvas.getBoundingClientRect();
      return [Math.round(Math.min(1000, Math.max(0, ((e.clientX - r.left) / r.width) * 1000))), Math.round(Math.min(1000, Math.max(0, ((e.clientY - r.top) / r.height) * 1000)))];
    };
    board.canvas.addEventListener("pointerdown", (e) => {
      if (finished) return;
      e.preventDefault();
      board.canvas.setPointerCapture?.(e.pointerId);
      const [x, y] = pos(e);
      pen = { c: erasing ? PAPER : color, w: erasing ? Math.max(size * 1.6, 24) : size, p: [x, y, now()] };
      ops.push(pen);
      changed();
    });
    board.canvas.addEventListener("pointermove", (e) => {
      if (!pen) return;
      const evs = e.getCoalescedEvents?.() || [e];
      for (const ev of evs.length ? evs : [e]) {
        const [x, y] = pos(ev);
        const n = pen.p.length;
        if (Math.abs(x - pen.p[n - 3]) + Math.abs(y - pen.p[n - 2]) < 3) continue;
        pen.p.push(x, y, now());
      }
      changed();
    });
    const lift = () => { if (pen) { pen = null; changed(); } };
    board.canvas.addEventListener("pointerup", lift);
    board.canvas.addEventListener("pointercancel", lift);

    let raf = 0;
    function changed() {
      dirty = true;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; board.draw(strokesAt(ops)); });
    }

    // live link
    let lastI = 0, lastLen = 0;
    const channel = sb.channel("doodle-" + d.id, { config: { presence: { key: uid() }, broadcast: { self: false } } });
    channel
      .on("presence", { event: "sync" }, () => {
        const st = channel.presenceState();
        partnerHere = Boolean(state.partner && st[state.partner.id]?.length);
        showStatus();
      })
      .on("broadcast", { event: "sync" }, () => {
        channel.send({ type: "broadcast", event: "full", payload: { ops, done: finished } });
        if (ops.length) { lastI = ops.length - 1; lastLen = ops[lastI].p ? ops[lastI].p.length : 1; }
      })
      .on("broadcast", { event: "guess" }, ({ payload }) => { guesses.push(payload); showFeed(); })
      .on("broadcast", { event: "solved" }, ({ payload }) => { solved = payload; showStatus(); if (!finished) setTimeout(() => finish(), 1800); else showResult(d.id); })
      .on("broadcast", { event: "gaveup" }, () => { solved = { gaveUp: true }; if (!finished) finish(); else showResult(d.id); })
      .subscribe((s) => { if (s === "SUBSCRIBED") channel.track({ role: "drawer" }).catch(() => {}); });

    const flush = setInterval(() => {
      if (!ops.length || !partnerHere) return;
      const m = [];
      for (let i = lastI; i < ops.length; i++) {
        const op = ops[i];
        const from = i === lastI ? lastLen : 0;
        if (op.p) { if (op.p.length > from) m.push({ i, o: from, c: op.c, w: op.w, p: op.p.slice(from) }); }
        else if (i !== lastI || lastLen === 0) m.push({ i, u: op.u, x: op.x });
      }
      lastI = ops.length - 1;
      lastLen = ops[lastI].p ? ops[lastI].p.length : 1;
      if (m.length) channel.send({ type: "broadcast", event: "ops", payload: { m } });
    }, 120);

    // save as we go, so nothing is lost if the app closes
    const saver = setInterval(() => { if (dirty && !finished) { dirty = false; sb.rpc("doodle_save", { d: d.id, s: ops, ms: now(), done: false }); } }, 5000);

    // clock
    let clockRaf = 0;
    const tick = () => {
      const left = DRAW_LIMIT - now();
      timerEl.textContent = Math.max(0, Math.ceil(left / 1000));
      timerEl.classList.toggle("low", left < 15000);
      if (left <= 0) return finish();
      clockRaf = requestAnimationFrame(tick);
    };
    clockRaf = requestAnimationFrame(tick);

    function showStatus() {
      if (solved && !solved.gaveUp) return mount(status, h("span", { class: "dgood" }, `🎉 ${pName} got it! +${solved.points}`));
      mount(status, partnerHere ? h("span", {}, h("i", { class: "livedot" }), `${pName} is watching`) : h("span", { class: "muted" }, `${pName} will guess from a replay`));
    }
    function showFeed() {
      mount(feed, guesses.slice(-4).map((g) => h("span", { class: "dguess " + g.v }, g.v === "close" ? `${g.g} 🔥` : g.v === "right" ? `${g.g} ✓` : g.g)));
    }
    showStatus();

    function stopLive() { clearInterval(flush); clearInterval(saver); cancelAnimationFrame(clockRaf); cancelAnimationFrame(raf); board.stop(); }
    cleanup = () => {
      stopLive();
      sb.removeChannel(channel);
      if (!finished) {
        if (ops.length) { sb.rpc("doodle_save", { d: d.id, s: ops, ms: now(), done: false }); toast("Saved. You can finish it later"); }
        else sb.rpc("doodle_discard", { d: d.id });
      }
    };

    async function finish() {
      if (finished) return;
      if (!strokesAt(ops).length && !solved) {
        if (now() < DRAW_LIMIT) return toast("Draw something first 🙂");
        finished = true; stopLive(); sb.removeChannel(channel); cleanup = null;
        await sb.rpc("doodle_discard", { d: d.id });
        toast("Time's up, and nothing was drawn");
        return showHome();
      }
      finished = true;
      pen = null;
      stopLive();
      doneBtn.disabled = true;
      doneBtn.textContent = "Sending…";
      const ms = Math.min(now(), DRAW_LIMIT + 5000);
      for (let k = 0; k < 4; k++) {
        const { error } = await sb.rpc("doodle_save", { d: d.id, s: ops, ms, done: true, pic: thumbnail(ops) });
        if (!error) break;
        if (k === 3) { toast("Couldn't send it. Check your connection"); finished = false; doneBtn.disabled = false; doneBtn.textContent = "Try again"; return; }
        await new Promise((r) => setTimeout(r, 1500));
      }
      channel.send({ type: "broadcast", event: "done", payload: { n: ops.length } });
      if (!partnerHere && !solved) {
        notify({ type: "game", title: `🎨 ${me()}'s drawing is ready`, body: "Can you guess what it is?", url: `./?game=doodle&round=${d.id}`, tag: "doodle-" + d.id });
      }
      sb.removeChannel(channel);
      cleanup = null;
      if (solved) return showResult(d.id);
      waitScreen({ ...d, drawing_done: true });
    }
  }

  // ----- the drawer, waiting for a guess -----
  async function waitScreen(d) {
    stopScreen();
    const full = await loadOne(d.id).catch(() => null);
    if (!full) { toast("That drawing isn't here any more"); return showHome(); }
    if (full.result) return showResult(full.id);
    setTitle(full.word);
    const board = makeBoard();
    const feed = h("div", { class: "dfeed" });
    const status = h("div", { class: "dstatus" });
    const guesses = (full.guesses || []).slice();
    const showFeed = () => mount(feed, guesses.slice(-6).map((g) => h("span", { class: "dguess " + g.v }, g.v === "close" ? `${g.g} 🔥` : g.g)));
    let here = false;
    const showStatus = () => mount(status, here ? h("span", {}, h("i", { class: "livedot" }), `${pName} is guessing right now`) : h("span", { class: "muted" }, full.guess_started_at ? `${pName} has started guessing` : `Sent! ${pName} hasn't opened it yet`));
    const channel = sb.channel("doodle-" + full.id, { config: { presence: { key: uid() }, broadcast: { self: false } } });
    channel
      .on("presence", { event: "sync" }, () => { here = Boolean(state.partner && channel.presenceState()[state.partner.id]?.length); showStatus(); })
      .on("broadcast", { event: "sync" }, () => channel.send({ type: "broadcast", event: "full", payload: { ops: full.strokes, done: true } }))
      .on("broadcast", { event: "guess" }, ({ payload }) => { guesses.push(payload); showFeed(); })
      .on("broadcast", { event: "solved" }, () => setTimeout(() => showResult(full.id), 800))
      .on("broadcast", { event: "gaveup" }, () => showResult(full.id))
      .subscribe((s) => { if (s === "SUBSCRIBED") channel.track({ role: "drawer" }).catch(() => {}); });
    cleanup = () => { board.stop(); sb.removeChannel(channel); };
    const del = full.guess_started_at ? null : h("button", { class: "btn danger", onclick: async () => {
      if (!confirm("Delete this drawing?")) return;
      try { await rpc("doodle_discard", { d: full.id }); toast("Deleted"); showHome(); } catch (e) { toast(e.message); }
    } }, "Delete it");
    mount(body, h("div", { class: "ddraw" },
      h("div", { class: "dboard-wrap" }, board.canvas),
      status, feed,
      h("div", { class: "muted small center" }, `When ${pName} guesses it (or gives up) you'll both see how it went.`),
      h("button", { class: "btn ghost", onclick: showHome }, "Back to drawings"),
      del,
    ));
    board.fit();
    board.draw(strokesAt(full.strokes || []));
    showFeed(); showStatus();
  }

  // ----- guessing -----
  async function guessScreen(d0) {
    stopScreen();
    setTitle("Guess the drawing");
    let d = await loadOne(d0.id).catch(() => null);
    if (!d) { toast("That drawing isn't here any more"); return showHome(); }
    if (d.result) return showResult(d.id);

    const board = makeBoard();
    let ops = d.drawing_done ? compress(d.strokes || []) : (d.strokes || []).map((op) => (op.p ? { ...op, p: op.p.slice() } : { ...op }));
    let live = !d.drawing_done, drawerHere = false, started = false, over = false;
    const replaying = d.drawing_done;   // a finished drawing plays back; a live one shows as it arrives
    let playStart = 0, clockStart = 0, mask = d.mask, nextHint = 0, raf = 0;
    const maskEl = h("div", { class: "dmask" });
    const clockEl = h("span", { class: "dclock" });
    const status = h("div", { class: "dstatus" });
    const log = h("div", { class: "dfeed" });
    const input = h("input", { class: "input", placeholder: "Your guess…", maxlength: 40, autocomplete: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "send" });
    const send = h("button", { class: "btn small" }, "Guess");
    const form = h("form", { class: "dguessrow", onsubmit: (e) => { e.preventDefault(); guess(); } }, input, send);
    const giveUp = h("button", { class: "link dgiveup", onclick: () => giveUpNow() }, "Give up");

    const channel = sb.channel("doodle-" + d.id, { config: { presence: { key: uid() }, broadcast: { self: false } } });
    channel
      .on("presence", { event: "sync" }, () => {
        const was = drawerHere;
        drawerHere = Boolean(channel.presenceState()[d.drawer]?.length);
        if (drawerHere && !was && live) channel.send({ type: "broadcast", event: "sync", payload: {} });
        if (!started && drawerHere) begin();
        showStatus();
      })
      .on("broadcast", { event: "ops" }, ({ payload }) => {
        if (!live) return;
        for (const m of payload.m) if (!mergeDelta(ops, m)) { channel.send({ type: "broadcast", event: "sync", payload: {} }); break; }
        if (started) board.draw(strokesAt(ops));
      })
      .on("broadcast", { event: "full" }, ({ payload }) => {
        if (!live) return;
        ops = payload.ops.map((op) => (op.p ? { ...op, p: op.p.slice() } : { ...op }));
        if (started) board.draw(strokesAt(ops));
      })
      .on("broadcast", { event: "done" }, async () => {
        live = false;
        const fresh = await loadOne(d.id).catch(() => null);
        if (fresh?.strokes) { ops = fresh.strokes; board.draw(strokesAt(ops)); }
        if (!started) begin();
        showStatus();
      })
      .subscribe((s) => { if (s === "SUBSCRIBED") channel.track({ role: "guesser" }).catch(() => {}); });
    cleanup = () => { cancelAnimationFrame(raf); board.stop(); sb.removeChannel(channel); };

    mount(body, h("div", { class: "ddraw" },
      maskEl,
      h("div", { class: "dboard-wrap" }, board.canvas),
      status,
      form,
      log,
      giveUp,
    ));
    board.fit();
    renderMask();
    showStatus();

    if (d.drawing_done) begin();
    else {
      // Only start their clock if the drawer is actually here drawing.
      board.draw([]);
      setTimeout(() => { if (!started && !drawerHere && live) showStatus(); }, 2500);
    }

    function showStatus() {
      if (over) return;
      if (!started) {
        return mount(status, h("span", { class: "muted" }, `${pName} is still drawing this one. We'll let you know when it's ready.`));
      }
      mount(status, live
        ? (drawerHere ? h("span", {}, h("i", { class: "livedot" }), `${pName} is drawing…`) : h("span", { class: "muted" }, `${pName} stepped away. Keep guessing!`))
        : h("span", { class: "muted" }, "Faster guesses score more"));
    }

    function renderMask() {
      mount(maskEl, mask.split(" ").map((w) => h("span", { class: "dword" }, [...w].map((ch) => h("i", { class: ch === "_" ? "" : "shown" }, ch === "_" ? "" : ch)))),
        h("small", {}, `${letterCount(d.mask)} letters`));
    }

    async function begin() {
      if (started) return;
      started = true;
      showStatus();
      let view;
      try { view = await rpc("doodle_open", { d: d.id }); } catch (e) { toast(e.message); return showHome(); }
      if (view.result) return showResult(d.id);
      mask = view.mask; renderMask();
      clockStart = performance.now() - view.elapsed_ms;
      nextHint = HINTS_AT.findIndex((t) => t > view.elapsed_ms);
      playStart = performance.now();
      setTitle("Guess the drawing", clockEl);
      const frame = () => {
        const el = performance.now() - clockStart;
        clockEl.textContent = `${Math.floor(el / 1000)}s · ${pointsAt(el)}`;
        if (nextHint >= 0 && el >= HINTS_AT[nextHint]) {
          nextHint = nextHint + 1 < HINTS_AT.length ? nextHint + 1 : -1;
          rpc("doodle_open", { d: d.id }).then((v) => { if (v.mask !== mask) { mask = v.mask; renderMask(); toast("💡 A letter was revealed"); } }).catch(() => {});
        }
        board.draw(strokesAt(ops, replaying ? performance.now() - playStart : Infinity));
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    }

    async function guess() {
      const g = input.value.trim();
      if (!g || over) return;
      if (!started) return toast(`${pName} is still drawing`);
      input.value = "";
      let res;
      try { res = await rpc("doodle_guess", { d: d.id, g }); } catch (e) { return toast(e.message); }
      if (res.verdict === "over") return showResult(d.id);
      channel.send({ type: "broadcast", event: "guess", payload: { g, v: res.verdict } });
      log.prepend(h("span", { class: "dguess " + res.verdict }, res.verdict === "close" ? `${g}: so close! 🔥` : res.verdict === "right" ? `${g} ✓` : g));
      if (res.verdict !== "right") { input.focus(); return; }
      over = true;
      input.blur();
      const pts = res.view.points, secs = Math.round(res.view.elapsed_ms / 1000);
      channel.send({ type: "broadcast", event: "solved", payload: { points: pts, g } });
      notify({ type: "game", title: `✅ ${me()} guessed your drawing!`, body: `"${res.view.word}" in ${secs}s · +${pts} for ${me()}, +${drawerShare(pts)} for you`, url: `./?game=doodle&round=${d.id}`, tag: "doodle-" + d.id });
      mount(status, h("span", { class: "dgood" }, `🎉 It's “${res.view.word}”! +${pts}`));
      setTimeout(() => showResult(d.id), 1600);
    }

    async function giveUpNow() {
      if (over || !confirm("Give up and see the answer?")) return;
      over = true;
      try { await rpc("doodle_give_up", { d: d.id }); } catch (e) { over = false; return toast(e.message); }
      channel.send({ type: "broadcast", event: "gaveup", payload: {} });
      notify({ type: "game", title: `😅 ${me()} couldn't guess your drawing`, body: "Tap to see what they guessed.", url: `./?game=doodle&round=${d.id}`, tag: "doodle-" + d.id });
      showResult(d.id);
    }
  }

  // ----- after a round -----
  async function showResult(id) {
    stopScreen();
    const d = await loadOne(id).catch(() => null);
    if (!d) { toast("That drawing isn't here any more"); return showHome(); }
    const iDrew = d.drawer === uid();
    if (!d.result) return iDrew ? (d.drawing_done ? waitScreen(d) : resumeDrawing(d)) : guessScreen(d);
    setTitle(d.word || "Doodle");
    const board = makeBoard();
    let raf = 0;
    cleanup = () => { cancelAnimationFrame(raf); board.stop(); };
    const ops = compress(d.strokes || []);
    const replay = () => {
      cancelAnimationFrame(raf);
      const t0 = performance.now(), end = endTime(ops);
      const f = () => { const T = (performance.now() - t0) * 2; board.draw(strokesAt(ops, T)); if (T < end) raf = requestAnimationFrame(f); };
      raf = requestAnimationFrame(f);
    };
    const solved = d.result === "solved";
    const guesser = iDrew ? pName : "You";
    const secs = d.guess_started_at && d.finished_at ? Math.max(1, Math.round((Date.parse(d.finished_at) - Date.parse(d.guess_started_at)) / 1000)) : null;
    const headline = solved
      ? (iDrew ? `${pName} got it${secs ? ` in ${secs}s` : ""}! 🎉` : `You got it${secs ? ` in ${secs}s` : ""}! 🎉`)
      : (iDrew ? `${pName} couldn't get it 😅` : "So close… 😅");
    mount(body, h("div", { class: "ddraw dres" },
      h("div", { class: "dboard-wrap" }, board.canvas),
      h("button", { class: "link", onclick: replay }, "▶︎ Watch it being drawn"),
      h("div", { class: "dreveal" }, h("span", { class: "muted small" }, iDrew ? "You drew" : `${pName} drew`), h("b", {}, d.word)),
      h("h2", { class: "center" }, headline),
      solved ? h("div", { class: "scoreline" },
        h("div", { class: "win" }, h("span", {}, `${guesser} guessed`), h("b", {}, `+${d.points}`)),
        h("div", {}, h("span", {}, `${iDrew ? "You" : pName} drew`), h("b", {}, `+${drawerShare(d.points)}`)),
      ) : null,
      (d.guesses || []).length ? h("div", { class: "dfeed all" },
        h("div", { class: "muted small", style: { width: "100%" } }, `${guesser === "You" ? "Your" : pName + "'s"} guesses`),
        d.guesses.map((g) => h("span", { class: "dguess " + g.v }, g.v === "close" ? `${g.g} 🔥` : g.v === "right" ? `${g.g} ✓` : g.g))) : null,
      h("button", { class: "btn", onclick: () => chooseWord([]) }, iDrew ? "Draw another 🎨" : "Your turn to draw 🎨"),
      h("button", { class: "btn ghost", onclick: showHome }, "Back to drawings"),
    ));
    board.fit();
    board.draw(strokesAt(ops));
  }

  // ----- deep link -----
  if (doodleId) {
    const d = await loadOne(doodleId, false).catch(() => null);
    if (!d) { toast("That drawing isn't here any more"); return showHome(); }
    if (d.result) return showResult(d.id);
    if (d.drawer === uid()) return d.drawing_done ? waitScreen(d) : resumeDrawing(d);
    return guessScreen(d);
  }
  showHome();
}

function wordsHint(mask) {
  const words = mask.trim().split(/\s+/).length;
  return `${letterCount(mask)} letters${words > 1 ? `, ${words} words` : ""}`;
}
function letterCount(mask) { return mask.replace(/[^_\p{L}\p{N}]/gu, "").length; }

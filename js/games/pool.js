// Pool: turn-based 8-ball. Take your shot; they get a notification, watch it played back, then take theirs.
// If you're both in the game at once you see each other aim and shoot live.
import { sb, state, uid, notify } from "../api.js";
import { h, mount, toast, busy, timeAgo } from "../ui.js";
import * as P from "./pool-physics.js";

const RAIL = 28;                      // rail width around the playing surface, in table units
const TW = P.W + RAIL * 2, TH = P.L + RAIL * 2;
const BALL_COLORS = { 0: "#fbf7ef", 1: "#f2c12e", 2: "#2563c9", 3: "#e0352b", 4: "#6b3fa0", 5: "#f07c1f", 6: "#1d8a4e", 7: "#8c2a2a", 8: "#151515" };
export const ballColor = (n) => BALL_COLORS[n > 8 ? n - 8 : n];

// ---------- drawing the table ----------

function drawTable(ctx, px, balls, o = {}) {
  const k = px / TW;
  ctx.setTransform(k, 0, 0, k, RAIL * k, RAIL * k);
  ctx.clearRect(-RAIL, -RAIL, TW, TH);
  // rails
  const wood = ctx.createLinearGradient(-RAIL, 0, P.W + RAIL, 0);
  wood.addColorStop(0, "#4a2233"); wood.addColorStop(0.5, "#6b3247"); wood.addColorStop(1, "#4a2233");
  ctx.fillStyle = wood;
  roundRect(ctx, -RAIL, -RAIL, TW, TH, 26); ctx.fill();
  // cushions, then the cloth
  ctx.fillStyle = "#145a63"; ctx.fillRect(-14, -14, P.W + 28, P.L + 28);
  const felt = ctx.createRadialGradient(P.W / 2, P.L / 2, 100, P.W / 2, P.L / 2, 700);
  felt.addColorStop(0, "#23899a"); felt.addColorStop(1, "#1a6f7d");
  ctx.fillStyle = felt; ctx.fillRect(0, 0, P.W, P.L);
  // markings
  ctx.strokeStyle = "rgba(255,255,255,.14)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, P.HEAD); ctx.lineTo(P.W, P.HEAD); ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,.25)";
  ctx.beginPath(); ctx.arc(P.FOOT[0], P.FOOT[1], 3, 0, 7); ctx.fill();
  ctx.fillStyle = "#e9b9a0";  // rose-gold diamonds
  for (const f of [0.25, 0.5, 0.75]) {
    for (const [x, y] of [[P.W * f, -RAIL / 2 - 2], [P.W * f, P.L + RAIL / 2 + 2]]) { ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); }
  }
  for (const f of [0.125, 0.25, 0.375, 0.625, 0.75, 0.875]) {
    for (const [x, y] of [[-RAIL / 2 - 2, P.L * f], [P.W + RAIL / 2 + 2, P.L * f]]) { ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); }
  }
  // pockets
  P.POCKETS.forEach(([x, y], i) => {
    const r = i === 2 || i === 3 ? 21 : 25;
    ctx.fillStyle = "#0d0a0c";
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    if (o.pickPocket) {
      ctx.strokeStyle = o.call === i ? "#ffd166" : "rgba(255,209,102,.55)"; ctx.lineWidth = o.call === i ? 6 : 3;
      ctx.beginPath(); ctx.arc(x, y, r + 5, 0, 7); ctx.stroke();
    }
  });
  if (o.call != null && !o.pickPocket) {
    const [x, y] = P.POCKETS[o.call];
    ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x, y, 28, 0, 7); ctx.stroke();
  }
  if (o.kitchen) { ctx.fillStyle = "rgba(255,255,255,.05)"; ctx.fillRect(0, P.HEAD, P.W, P.L - P.HEAD); }

  const cue = balls.find((b) => b[0] === 0);
  // aiming guide
  if (o.aim != null && cue) {
    const g = P.aimGuide(balls, cue[1], cue[2], o.aim);
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.lineWidth = 2.5; ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.moveTo(cue[1], cue[2]); ctx.lineTo(g.gx, g.gy); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(g.gx, g.gy, P.R, 0, 7); ctx.stroke();
    if (g.ball) {
      ctx.strokeStyle = o.badTarget?.(g.ball.n) ? "rgba(255,120,120,.9)" : "rgba(255,255,255,.85)";
      ctx.beginPath(); ctx.moveTo(g.ball.x, g.ball.y); ctx.lineTo(g.ball.x + g.objDir[0] * 110 * Math.max(0.25, g.cut), g.ball.y + g.objDir[1] * 110 * Math.max(0.25, g.cut)); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.35)";
      ctx.beginPath(); ctx.moveTo(g.gx, g.gy); ctx.lineTo(g.gx + g.cueDir[0] * 60, g.gy + g.cueDir[1] * 60); ctx.stroke();
    }
    ctx.restore();
  }
  // balls
  for (const [n, x, y] of balls) drawBall(ctx, n, x, y, o.ghost && n === 0 ? (o.ghostOk ? 0.75 : 0.35) : 1);
  if (o.inHandRing && cue) {
    ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 2; ctx.setLineDash([5, 5]);
    ctx.beginPath(); ctx.arc(cue[1], cue[2], P.R + 9, 0, 7); ctx.stroke(); ctx.setLineDash([]);
  }
  // cue stick
  if (o.aim != null && cue && o.stick !== false) {
    const back = P.R + 6 + (o.pull || 0) * 130;
    const dx = Math.cos(o.aim), dy = Math.sin(o.aim);
    const sx = cue[1] - dx * back, sy = cue[2] - dy * back, ex = cue[1] - dx * (back + 420), ey = cue[2] - dy * (back + 420);
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(0,0,0,.25)"; ctx.lineWidth = 11; ctx.beginPath(); ctx.moveTo(sx + 4, sy + 6); ctx.lineTo(ex + 4, ey + 6); ctx.stroke();
    const grad = ctx.createLinearGradient(sx, sy, ex, ey);
    grad.addColorStop(0, "#f4efe6"); grad.addColorStop(0.03, "#f4efe6"); grad.addColorStop(0.031, "#3c88c9"); grad.addColorStop(0.05, "#e8d2a8");
    grad.addColorStop(0.65, "#c99a5b"); grad.addColorStop(0.66, "#2a1a24"); grad.addColorStop(1, "#2a1a24");
    ctx.strokeStyle = grad; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
  }
}

function drawBall(ctx, n, x, y, alpha = 1) {
  const r = P.R;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "rgba(0,0,0,.28)"; ctx.beginPath(); ctx.arc(x + 2.5, y + 3.5, r, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.clip();
  if (n > 8) {
    ctx.fillStyle = "#fbf7ef"; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.fillStyle = ballColor(n); ctx.fillRect(x - r, y - r * 0.55, r * 2, r * 1.1);
  } else { ctx.fillStyle = ballColor(n); ctx.fillRect(x - r, y - r, r * 2, r * 2); }
  if (n !== 0) {
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(x, y, r * 0.5, 0, 7); ctx.fill();
    ctx.fillStyle = "#1d1a22"; ctx.font = `800 ${n > 9 ? 8.5 : 10}px -apple-system, system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(String(n), x, y + 0.5);
  }
  const shine = ctx.createRadialGradient(x - r * 0.4, y - r * 0.45, 1, x, y, r * 1.1);
  shine.addColorStop(0, "rgba(255,255,255,.65)"); shine.addColorStop(0.25, "rgba(255,255,255,.08)"); shine.addColorStop(1, "rgba(0,0,0,.25)");
  ctx.fillStyle = shine; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

function roundRect(ctx, x, y, w, hh, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + hh, r); ctx.arcTo(x + w, y + hh, x, y + hh, r);
  ctx.arcTo(x, y + hh, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function miniBall(n) {
  return h("span", { class: "pball" + (n > 8 ? " stripe" : ""), style: { "--c": ballColor(n) } }, h("i", {}, n));
}

// ---------- data ----------

const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; };
const seenKey = (id) => `pool-seen-${uid()}-${id}`;

// ---------- screens ----------

export async function openPool({ gameId, onClose } = {}) {
  const root = h("div", { class: "overlay-full game pool" });
  const body = h("div", { class: "pbody" });
  const titleEl = h("div", { class: "dtitle" }, "Pool");
  const sideEl = h("div", { class: "dside" });
  let cleanup = null;
  const stopScreen = () => { const c = cleanup; cleanup = null; c?.(); };
  const close = () => { stopScreen(); root.remove(); onClose?.(); };
  mount(root, h("div", { class: "bar" }, h("button", { class: "round", onclick: close, "aria-label": "Close" }, "✕"), titleEl, sideEl), body);
  document.body.append(root);
  const pName = state.partner?.display_name || "your person";
  const meName = () => state.me.display_name;
  const nameOf = (id) => (id === uid() ? "You" : pName);

  // ----- list of games -----
  async function showHome() {
    stopScreen();
    titleEl.textContent = "Pool"; mount(sideEl);
    mount(body, h("div", { class: "muted center", style: { marginTop: "40px" } }, "Loading…"));
    const { data: games, error } = await sb.from("pool_games").select("*").order("updated_at", { ascending: false }).limit(40);
    if (error) return mount(body, h("div", { class: "muted center" }, "Couldn't load games. Check your connection."));
    const live = games.filter((g) => !g.winner);
    const done = games.filter((g) => g.winner);
    const w = done.filter((g) => g.winner === uid()).length, l = done.length - w;
    const newBtn = h("button", { class: "btn" }, "🎱 New game, you break");
    newBtn.onclick = () => busy(newBtn, async () => {
      const g = await rpc("pool_new", { st: P.newGame([uid(), state.partner.id]) });
      playGame(g);
    });
    if (!state.partner) newBtn.disabled = true;
    const rowFor = (g) => {
      const mine = g.turn === uid();
      const myGroup = g.state.groups?.[uid()];
      const left = myGroup ? P.remaining(g.state.balls, myGroup).length : null;
      const sub = g.winner
        ? (g.resigned ? (g.winner === uid() ? `${pName} conceded` : "You conceded") : `${g.shot_no} shots`)
        : !g.state.broken ? (mine ? "Your break" : `${pName} to break`) : myGroup ? `You're ${myGroup} · ${left ? `${left} left` : "on the 8"}` : "Open table";
      return h("button", { class: "card qround", onclick: () => playGame(g) },
        h("div", { class: "emoji" }, g.winner ? (g.winner === uid() ? "🏆" : "🎱") : mine ? "🎯" : "⏳"),
        h("div", { style: { flex: 1, minWidth: 0 } },
          h("div", { class: "row between" },
            h("h3", {}, g.winner ? (g.winner === uid() ? "You won" : `${pName} won`) : mine ? "Your shot" : `${pName}'s shot`),
            h("span", { class: "muted small" }, timeAgo(g.updated_at))),
          h("div", { class: "muted small" }, sub),
        ));
    };
    mount(body,
      state.partner && done.length ? h("div", { class: "qrecord" },
        h("div", {}, h("b", {}, w), h("span", {}, "You")), h("div", { class: "muted small" }, "Games won"), h("div", {}, h("b", {}, l), h("span", {}, pName))) : null,
      h("div", { style: { marginTop: "14px" } }, newBtn),
      state.partner ? null : h("div", { class: "muted small center" }, "Once your person joins you can play."),
      live.length ? [h("div", { class: "section-title" }, "Playing"), live.sort((a, b) => (b.turn === uid()) - (a.turn === uid())).map(rowFor)] : null,
      done.length ? [h("div", { class: "section-title" }, "Finished"), done.slice(0, 15).map(rowFor)] : null,
      h("div", { class: "phelp muted small" },
        h("b", {}, "How to play: "), "drag on the table to aim, pull the cue down on the right to set the power, and let go to shoot. ",
        "Sink all of your group (solids or stripes), then the 8. When you're on the 8, tap the pocket you're aiming for first."),
    );
  }

  // ----- one game -----
  async function playGame(g0) {
    stopScreen();
    let game = g0;
    const me = uid();
    const them = game.players.find((p) => p !== me);
    titleEl.textContent = `You vs ${pName}`;
    const menu = h("button", { class: "round", "aria-label": "More" }, "⋯");
    menu.onclick = async () => {
      if (game.winner) return;
      if (!confirm("Concede this game?")) return;
      try { game = await rpc("pool_resign", { g: game.id }); notify({ type: "game", title: `🎱 ${meName()} conceded the game`, body: "You win! 🏆", url: `./?game=pool&round=${game.id}`, tag: "pool-" + game.id }); show(); finishCard(); } catch (e) { toast(e.message); }
    };
    mount(sideEl, menu);

    // layout
    const canvas = h("canvas", { class: "ptable" });
    const ctx = canvas.getContext("2d");
    const powerFill = h("div", { class: "ppower-fill" });
    const powerCue = h("div", { class: "ppower-cue" });
    const power = h("div", { class: "ppower" }, h("div", { class: "ppower-track" }, powerFill, powerCue), h("span", {}, "PULL"));
    const topRow = h("div", { class: "prow" });
    const botRow = h("div", { class: "prow" });
    const msg = h("div", { class: "pmsg" });
    const spinDot = h("i");
    const spinEl = h("button", { class: "pspin", "aria-label": "Spin" }, spinDot);
    const fineL = h("button", { class: "pfine", "aria-label": "Aim left" }, "◀");
    const fineR = h("button", { class: "pfine", "aria-label": "Aim right" }, "▶");
    const controls = h("div", { class: "pcontrols" }, fineL, h("div", { class: "pspin-wrap" }, spinEl, h("span", {}, "spin")), fineR);
    const overlay = h("div", { class: "pover" });
    mount(body, h("div", { class: "pgame" },
      topRow,
      h("div", { class: "ptable-wrap" }, canvas, power, overlay),
      botRow, msg, controls,
    ));

    // size the table to the screen
    let px = 0, cssW = 0;
    const fit = () => {
      const wrap = canvas.parentElement;
      const availW = wrap.clientWidth - 64, availH = wrap.clientHeight;
      const s = Math.min(availW / TW, availH / TH);
      cssW = Math.floor(TW * s);
      canvas.style.width = cssW + "px"; canvas.style.height = Math.floor(TH * s) + "px";
      px = Math.round(cssW * Math.min(window.devicePixelRatio || 1, 3));
      canvas.width = px; canvas.height = Math.round(px * TH / TW);
      render();
    };
    const ro = new ResizeObserver(fit);
    ro.observe(canvas.parentElement);

    // what's on screen
    let balls = game.state.balls;
    let mode = "wait";             // aim | anim | wait | over
    let aim = defaultAim(), pull = 0, spin = 0, call = null;
    let theirAim = null;           // live view of them aiming
    let placing = false, ghostOk = true;
    let animRaf = 0;

    function defaultAim() {
      const cue = game.state.balls.find((b) => b[0] === 0);
      if (!cue) return -Math.PI / 2;
      const t = P.target(game.state, game.turn || me);
      const goal = game.state.balls.filter(([n]) => t.balls.includes(n));
      if (!goal.length || !game.state.broken) return -Math.PI / 2;
      let best = goal[0], bd = Infinity;
      for (const b of goal) { const d = (b[1] - cue[1]) ** 2 + (b[2] - cue[2]) ** 2; if (d < bd) { bd = d; best = b; } }
      return Math.atan2(best[2] - cue[2], best[1] - cue[1]);
    }
    const myTurn = () => game.turn === me && !game.winner;
    const needsCall = () => myTurn() && game.state.broken && P.target(game.state, me).kind === "eight";

    function render() {
      if (!px) return;
      const aiming = mode === "aim";
      const watching = mode === "wait" && theirAim;
      drawTable(ctx, px, balls, {
        aim: aiming ? aim : watching ? theirAim.a : null,
        pull: aiming ? pull : watching ? theirAim.p : 0,
        kitchen: (aiming || watching) && game.state.inHand && game.state.kitchen,
        inHandRing: aiming && game.state.inHand,
        ghost: placing, ghostOk,
        pickPocket: aiming && needsCall(),
        call: aiming ? call : watching ? theirAim.call : null,
        badTarget: aiming ? (n) => { const t = P.target(game.state, me); return !t.balls.includes(n); } : null,
      });
    }

    function players() {
      const row = (pid, el) => {
        const g = game.state.groups?.[pid];
        const left = g ? P.remaining(game.state.balls, g) : [];
        const turn = game.turn === pid && !game.winner;
        mount(el,
          h("div", { class: "pname" + (turn ? " turn" : "") }, h("span", {}, pid === me ? "You" : pName), turn ? h("i", { class: "pturn" }, pid === me ? "your shot" : "their shot") : null),
          h("div", { class: "pballs" }, !game.state.broken ? h("span", { class: "muted small" }, pid === game.players[0] ? "breaks" : "") : !g ? h("span", { class: "muted small" }, "open table") : left.length ? left.map(miniBall) : [miniBall(8), h("span", { class: "small" }, " on the 8")]),
        );
      };
      row(them, topRow); row(me, botRow);
    }

    function show(text) {
      balls = game.state.balls;
      players();
      if (text != null) msg.textContent = text;
      if (game.winner) { mode = "over"; }
      else if (myTurn()) {
        mode = "aim";
        if (text == null) msg.textContent = game.state.inHand ? (game.state.kitchen ? "Your break. Drag the cue ball to place it, then aim and pull" : "Ball in hand: drag the cue ball anywhere, then shoot") : needsCall() ? "You're on the 8. Tap the pocket you're aiming for" : "Your shot";
      } else {
        mode = "wait";
        if (text == null) msg.textContent = `${pName}'s shot. We'll let you know when it's your turn`;
      }
      root.classList.toggle("myturn", mode === "aim");
      render();
    }

    // ----- input: aim, place, call -----
    const toTable = (e) => {
      const r = canvas.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * TW - RAIL, ((e.clientY - r.top) / r.height) * TH - RAIL];
    };
    let dragging = null;
    canvas.addEventListener("pointerdown", (e) => {
      if (mode !== "aim") return;
      e.preventDefault();
      canvas.setPointerCapture?.(e.pointerId);
      const [x, y] = toTable(e);
      const cue = balls.find((b) => b[0] === 0);
      if (needsCall()) {
        const pk = P.POCKETS.findIndex(([qx, qy]) => (qx - x) ** 2 + (qy - y) ** 2 < 46 ** 2);
        if (pk >= 0) { call = pk; render(); sendAim(); return; }
      }
      if (game.state.inHand && cue && (cue[1] - x) ** 2 + (cue[2] - y) ** 2 < (P.R * 3.2) ** 2) { dragging = "cue"; placing = true; moveCue(x, y); return; }
      dragging = "aim";
      if (cue) aim = Math.atan2(y - cue[2], x - cue[1]);
      render(); sendAim();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!dragging || mode !== "aim") return;
      const [x, y] = toTable(e);
      if (dragging === "cue") return moveCue(x, y);
      const cue = balls.find((b) => b[0] === 0);
      if (cue) aim = Math.atan2(y - cue[2], x - cue[1]);
      render(); sendAim();
    });
    const endDrag = () => {
      if (dragging === "cue") {
        placing = false;
        if (!ghostOk) { const cue = balls.find((b) => b[0] === 0); const s = P.freeSpot(balls, cue[1], cue[2], game.state.kitchen); moveCue(s[0], s[1]); placing = false; }
        aim = defaultAim2(); render(); sendAim();
      }
      dragging = null;
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    function defaultAim2() { const cue = balls.find((b) => b[0] === 0); if (!cue) return aim; const save = game.state.balls; game.state.balls = balls; const a = defaultAim(); game.state.balls = save; return game.state.kitchen ? -Math.PI / 2 : a; }
    function moveCue(x, y) {
      x = Math.min(P.W - P.R, Math.max(P.R, x));
      y = Math.min(P.L - P.R, Math.max(game.state.kitchen ? P.HEAD : P.R, y));
      ghostOk = P.canPlace(balls, x, y, game.state.kitchen);
      balls = balls.map((b) => (b[0] === 0 ? [0, Math.round(x * 100) / 100, Math.round(y * 100) / 100] : b));
      render(); sendAim();
    }
    // fine aim (hold to keep turning)
    for (const [btn, dir] of [[fineL, -1], [fineR, 1]]) {
      let t = 0;
      const step = () => { if (mode !== "aim") return; aim += dir * 0.0025; render(); sendAim(); };
      btn.addEventListener("pointerdown", (e) => { e.preventDefault(); step(); t = setInterval(step, 60); });
      for (const ev of ["pointerup", "pointerleave", "pointercancel"]) btn.addEventListener(ev, () => clearInterval(t));
    }
    // spin: tap the top of the little ball for follow, the bottom for draw, the middle for none
    spinEl.addEventListener("pointerdown", (e) => {
      const r = spinEl.getBoundingClientRect();
      const v = -((e.clientY - r.top) / r.height - 0.5) * 2;
      spin = Math.abs(v) < 0.25 ? 0 : Math.max(-1, Math.min(1, v * 1.2));
      spinDot.style.transform = `translateY(${-spin * 11}px)`;
      spinEl.classList.toggle("on", spin !== 0);
    });
    // power: pull the cue down and let go
    let pulling = null;
    power.addEventListener("pointerdown", (e) => {
      if (mode !== "aim") return;
      if (needsCall() && call == null) { toast("Tap the pocket you're aiming the 8 at first"); return; }
      e.preventDefault();
      power.setPointerCapture?.(e.pointerId);
      pulling = { y: e.clientY, h: power.querySelector(".ppower-track").clientHeight };
    });
    power.addEventListener("pointermove", (e) => {
      if (!pulling) return;
      pull = Math.max(0, Math.min(1, (e.clientY - pulling.y) / (pulling.h * 0.85)));
      powerFill.style.height = pull * 100 + "%"; powerCue.style.transform = `translateY(${pull * pulling.h * 0.85}px)`;
      render(); sendAim();
    });
    const release = () => {
      if (!pulling) return;
      pulling = null;
      const p = pull;
      pull = 0; powerFill.style.height = "0"; powerCue.style.transform = "";
      if (p < 0.03) { render(); sendAim(); return; }
      shoot(p);
    };
    power.addEventListener("pointerup", release);
    power.addEventListener("pointercancel", () => { pulling = null; pull = 0; powerFill.style.height = "0"; powerCue.style.transform = ""; render(); });

    // ----- live link -----
    let partnerHere = false, lastAimSent = 0, aimTimer = 0;
    const channel = sb.channel("pool-" + game.id, { config: { presence: { key: me }, broadcast: { self: false } } });
    channel
      .on("presence", { event: "sync" }, () => {
        partnerHere = Boolean(channel.presenceState()[them]?.length);
        topRow.classList.toggle("here", partnerHere);
        if (!partnerHere && theirAim) { theirAim = null; render(); }
      })
      .on("broadcast", { event: "aim" }, ({ payload }) => {
        if (mode !== "wait") return;
        theirAim = payload;
        if (payload.cue) balls = game.state.balls.map((b) => (b[0] === 0 ? [0, payload.cue[0], payload.cue[1]] : b));
        render();
      })
      .on("broadcast", { event: "shot" }, ({ payload }) => {
        if (mode !== "wait" || payload.n !== game.shot_no + 1) return reload();
        theirAim = null;
        watchShot(payload, payload.summary);
      })
      .subscribe((s) => { if (s === "SUBSCRIBED") channel.track({ here: true }).catch(() => {}); });
    function sendAim() {
      if (!partnerHere) return;
      const now = Date.now();
      clearTimeout(aimTimer);
      const go = () => { lastAimSent = Date.now(); const cue = balls.find((b) => b[0] === 0); channel.send({ type: "broadcast", event: "aim", payload: { a: aim, p: pull, call, cue: game.state.inHand && cue ? [cue[1], cue[2]] : null } }); };
      if (now - lastAimSent > 90) go(); else aimTimer = setTimeout(go, 90);
    }

    // check in now and then while waiting (and when the app comes back)
    const poll = setInterval(() => { if (mode === "wait" && !partnerHere) reload(); }, 20000);
    const onVis = () => { if (document.visibilityState === "visible" && mode === "wait") reload(); };
    document.addEventListener("visibilitychange", onVis);
    cleanup = () => { ro.disconnect(); cancelAnimationFrame(animRaf); clearInterval(poll); clearTimeout(aimTimer); document.removeEventListener("visibilitychange", onVis); sb.removeChannel(channel); };

    async function reload() {
      const { data } = await sb.from("pool_games").select("*").eq("id", game.id).maybeSingle();
      if (!data || mode === "anim") return;
      if (data.shot_no !== game.shot_no || data.winner !== game.winner) {
        const prev = game;
        game = data;
        await replayUnseen(prev.shot_no);
      }
    }

    // ----- shooting -----
    async function shoot(p) {
      const cue = balls.find((b) => b[0] === 0);
      if (game.state.inHand && !P.canPlace(balls, cue[1], cue[2], game.state.kitchen)) return toast("The cue ball can't go there");
      const placed = balls.map((b) => b.slice());
      const shot = { placed, angle: aim, power: p, spin, call: needsCall() ? call : null };
      const sim = P.simulate(placed, shot);
      const res = P.applyRules({ ...game.state, turn: me }, placed, sim, shot.call);
      const summary = P.describe(res, meName());
      const n = game.shot_no + 1;
      mode = "anim"; root.classList.remove("myturn");
      msg.textContent = "…";
      channel.send({ type: "broadcast", event: "shot", payload: { n, ...shot, summary } });
      const saving = rpc("pool_shoot", { g: game.id, n, shot, st: res.state, next_turn: res.state.turn, win: res.winner, summary }).then((g) => ({ g }), (e) => ({ e }));
      await animate(sim, shot);
      const saved = await saving;
      if (saved.e) { toast(saved.e.message || "Couldn't save that shot"); return reload().then(() => show()); }
      game = saved.g;
      localStorage.setItem(seenKey(game.id), String(game.shot_no));
      call = null; spin = 0; spinDot.style.transform = ""; spinEl.classList.remove("on");
      aim = defaultAim();
      const text = shotText(res, true);
      show(text);
      if (res.winner) return finishCard(res, true);
      if (!res.keepTurn && !partnerHere) {
        notify({ type: "game", title: `🎱 Your shot`, body: `${summary}.`, url: `./?game=pool&round=${game.id}`, tag: "pool-" + game.id });
      }
    }

    function shotText(res, mine) {
      const who = mine ? "You" : pName;
      let t = P.describe(res, who);
      if (res.winner) return t;
      if (res.foul) t += mine ? ` for ${pName}` : " for you";
      else if (res.keepTurn) t += mine ? ". Go again!" : `. ${pName} goes again`;
      return t;
    }

    async function watchShot(shot, summary) {
      mode = "anim";
      msg.textContent = `${pName} shoots…`;
      const before = game.state;
      const sim = P.simulate(shot.placed, shot);
      const res = P.applyRules({ ...before, turn: them }, shot.placed, sim, shot.call);
      await animate(sim, shot);
      // take the saved result as the truth
      const { data } = await sb.from("pool_games").select("*").eq("id", game.id).maybeSingle();
      game = data && data.shot_no >= game.shot_no + 1 ? data : { ...game, state: res.state, shot_no: game.shot_no + 1, turn: res.state.turn, winner: res.winner };
      localStorage.setItem(seenKey(game.id), String(game.shot_no));
      aim = defaultAim();
      show(shotText(res, false));
      if (game.winner) finishCard(res, false);
    }

    // Play back shots taken while you were away (the last few).
    async function replayUnseen(fromN) {
      const seen = Math.max(Number(localStorage.getItem(seenKey(game.id)) || 0), fromN || 0);
      if (game.shot_no <= seen) { aim = defaultAim(); show(); if (game.winner) finishCard(); return; }
      const { data: shots } = await sb.from("pool_shots").select("*").eq("game_id", game.id).gt("n", Math.max(seen, game.shot_no - 4)).order("n");
      const theirs = (shots || []).filter((s) => s.shooter !== me);
      if (!theirs.length) { localStorage.setItem(seenKey(game.id), String(game.shot_no)); aim = defaultAim(); show(); if (game.winner) finishCard(); return; }
      const final = game;
      mode = "anim";
      let skip = false;
      const skipBtn = h("button", { class: "pskip", onclick: () => { skip = true; } }, "Skip ⏭");
      overlay.append(skipBtn);
      for (const s of theirs) {
        if (skip) break;
        msg.textContent = `${pName}'s shot${theirs.length > 1 ? ` (${theirs.indexOf(s) + 1} of ${theirs.length})` : ""}…`;
        balls = s.shot.placed; render();
        await wait(500);
        const sim = P.simulate(s.shot.placed, s.shot);
        await animate(sim, s.shot, () => skip);
        msg.textContent = s.summary || "";
        await wait(skip ? 0 : 700);
      }
      skipBtn.remove();
      game = final;
      localStorage.setItem(seenKey(game.id), String(game.shot_no));
      aim = defaultAim();
      show(lastSummaryText(theirs[theirs.length - 1]));
      if (game.winner) finishCard();
    }
    function lastSummaryText(s) {
      if (!s?.summary) return null;
      if (game.winner) return s.summary;
      return myTurn() ? `${s.summary}. Your shot` : s.summary;
    }

    function animate(sim, shot, stop = () => false) {
      root.classList.add("animating");
      return new Promise((resolve) => {
        const start = performance.now();
        const strike = 160;
        const frames = sim.frames;
        const tick = () => {
          const t = performance.now() - start;
          if (stop()) { balls = frames[frames.length - 1]; render(); root.classList.remove("animating"); return resolve(); }
          if (t < strike) {
            // the cue pulls back and strikes
            const k = t / strike;
            drawTable(ctx, px, frames[0], { aim: shot.angle, pull: shot.power * (1 - k) * 0.9, call: shot.call });
            animRaf = requestAnimationFrame(tick);
            return;
          }
          const i = Math.min(frames.length - 1, Math.floor(((t - strike) / 1000) * 60));
          balls = frames[i];
          drawTable(ctx, px, balls, { call: shot.call });
          if (i >= frames.length - 1) { root.classList.remove("animating"); return resolve(); }
          animRaf = requestAnimationFrame(tick);
        };
        animRaf = requestAnimationFrame(tick);
      });
    }

    function finishCard(res, mine) {
      mode = "over";
      root.classList.remove("myturn");
      const won = game.winner === me;
      const why = game.resigned ? (won ? `${pName} conceded` : "You conceded") : res ? P.describe(res, mine ? "You" : pName) : "";
      const again = h("button", { class: "btn" }, "Rematch, you break");
      again.onclick = () => busy(again, async () => {
        const g = await rpc("pool_new", { st: P.newGame([me, them]) });
        notify({ type: "game", title: `🎱 ${meName()} wants a rematch`, body: "They're breaking. You'll get your shot soon.", url: `./?game=pool&round=${g.id}`, tag: "pool-" + g.id });
        playGame(g);
      });
      if (res && mine && !partnerHere) {
        notify({ type: "game", title: won ? `🎱 ${meName()} won the game` : `🏆 You won the game!`, body: P.describe(res, meName()), url: `./?game=pool&round=${game.id}`, tag: "pool-" + game.id });
      }
      mount(overlay, h("div", { class: "pfinal" },
        h("div", { class: "lobby-emoji" }, won ? "🏆" : "🎱"),
        h("h2", {}, won ? "You won!" : `${pName} won`),
        why ? h("div", { class: "muted" }, why) : null,
        again,
        h("button", { class: "btn ghost", onclick: showHome }, "Back to games"),
        h("button", { class: "link", onclick: () => mount(overlay) }, "Look at the table"),
      ));
    }

    fit();
    await replayUnseen(0);
  }

  if (gameId) {
    const { data } = await sb.from("pool_games").select("*").eq("id", gameId).maybeSingle();
    if (data) return playGame(data);
    toast("That game isn't here any more");
  }
  showHome();
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

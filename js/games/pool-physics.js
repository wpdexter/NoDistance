// Pool table physics and 8-ball rules. Pure functions, no screen code, so both phones
// work out exactly the same result from the same shot.
//
// The playing surface runs 0–500 across and 0–1000 down (portrait). The rack sits at the
// top; you break from the bottom, behind the head string.

export const W = 500, L = 1000, R = 13;
export const HEAD = 750;                 // break from below this line
export const FOOT = [250, 250];          // the rack's front ball / where the 8 is re-spotted
export const MAX_SPEED = 3000;           // units per second at full power
const DT = 1 / 480, FRAME_EVERY = 8;     // physics step; one animation frame every 8 steps (60 fps)
const ROLL = 300;                        // rolling slow-down, units/s²
const BALL_E = 0.97, RAIL_E = 0.76;
const STOP = 4;

// Pockets: [x, y, capture radius]
export const POCKETS = [
  [-6, -6, 26], [W + 6, -6, 26],
  [-16, L / 2, 18], [W + 16, L / 2, 18],
  [-6, L + 6, 26], [W + 6, L + 6, 26],
];

// Cushion edges as line segments (including the angled jaws into each pocket).
const C = 32, S = 24;
export const CUSHIONS = [
  // top and bottom rails
  [C, 0, W - C, 0], [C, 0, C - 14, -16], [W - C, 0, W - C + 14, -16],
  [C, L, W - C, L], [C, L, C - 14, L + 16], [W - C, L, W - C + 14, L + 16],
  // left rail (two halves either side of the middle pocket)
  [0, C, 0, L / 2 - S], [0, L / 2 + S, 0, L - C],
  [0, C, -16, C - 14], [0, L - C, -16, L - C + 14], [0, L / 2 - S, -16, L / 2 - S + 5], [0, L / 2 + S, -16, L / 2 + S - 5],
  // right rail
  [W, C, W, L / 2 - S], [W, L / 2 + S, W, L - C],
  [W, C, W + 16, C - 14], [W, L - C, W + 16, L - C + 14], [W, L / 2 - S, W + 16, L / 2 - S + 5], [W, L / 2 + S, W + 16, L / 2 + S - 5],
];

export const isSolid = (n) => n >= 1 && n <= 7;
export const isStripe = (n) => n >= 9 && n <= 15;
export const groupOf = (n) => (isSolid(n) ? "solids" : isStripe(n) ? "stripes" : null);
export const other = (g) => (g === "solids" ? "stripes" : "solids");

/** A fresh rack: 8 in the middle, one solid and one stripe in the back corners, the rest shuffled. */
export function rack(rnd = Math.random) {
  const solids = [1, 2, 3, 4, 5, 6, 7], stripes = [9, 10, 11, 12, 13, 14, 15];
  const take = (arr) => arr.splice(Math.floor(rnd() * arr.length), 1)[0];
  const cornerA = take(solids), cornerB = take(stripes);
  const rest = [...solids, ...stripes];
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  const flip = rnd() < 0.5;
  const balls = [[0, 250, 860]];
  // A hair of space and a little wobble between balls, like a real rack, so the break spreads.
  const dx = R * 2 + 1.5, dy = dx * 0.8661, J = () => (rnd() - 0.5) * 0.4;
  for (let row = 0; row < 5; row++) {
    for (let k = 0; k <= row; k++) {
      let n;
      if (row === 2 && k === 1) n = 8;
      else if (row === 4 && k === 0) n = flip ? cornerA : cornerB;
      else if (row === 4 && k === 4) n = flip ? cornerB : cornerA;
      else n = rest.pop();
      balls.push([n, round2(FOOT[0] + (k - row / 2) * dx + J()), round2(FOOT[1] - row * dy + J())]);
    }
  }
  return balls;
}

/** Can the cue ball go here? (inside the cushions, not touching a ball, behind the line on the break) */
export function canPlace(balls, x, y, kitchen, skip = 0) {
  if (x < R || x > W - R || y < R || y > L - R) return false;
  if (kitchen && y < HEAD) return false;
  return balls.every(([n, bx, by]) => n === skip || (bx - x) ** 2 + (by - y) ** 2 >= (2 * R + 0.5) ** 2);
}

/** The nearest free spot to (x, y), for putting a ball back on the table. */
export function freeSpot(balls, x, y, kitchen, skip = 0) {
  for (let r = 0; r < 600; r += 4) {
    for (let a = 0; a < 24; a++) {
      const px = x + r * Math.cos((a / 24) * 2 * Math.PI), py = y + r * Math.sin((a / 24) * 2 * Math.PI);
      if (canPlace(balls, px, py, kitchen, skip)) return [round2(px), round2(py)];
      if (r === 0) break;
    }
  }
  return [W / 2, kitchen ? 880 : L / 2];
}

/**
 * Run a shot. balls: [[n, x, y], ...] with n = 0 for the cue ball.
 * shot: { angle (radians), power 0–1, spin −1 (draw) … 1 (follow) }
 * Returns frames for animation, where everything ended up, what went in, and what the cue ball hit first.
 */
export function simulate(balls, shot) {
  const b = balls.map(([n, x, y]) => ({ n, x, y, vx: 0, vy: 0, on: true }));
  const cue = b.find((o) => o.n === 0);
  const speed = Math.max(0, Math.min(1, shot.power)) ** 1.3 * MAX_SPEED;   // gentler at the low end, for touch shots
  const dirx = Math.cos(shot.angle), diry = Math.sin(shot.angle);
  cue.vx = dirx * speed; cue.vy = diry * speed;
  const spin = Math.max(-1, Math.min(1, shot.spin || 0));
  let firstHit = null, spinUsed = false, railsAfterHit = 0;
  const potted = [];
  const frames = [snapshot(b)];
  let step = 0;
  const maxSteps = 25 / DT;

  while (step < maxSteps) {
    step++;
    let moving = false;
    for (const o of b) {
      if (!o.on) continue;
      const sp2 = o.vx * o.vx + o.vy * o.vy;
      if (sp2 === 0) continue;
      const sp = Math.sqrt(sp2);
      const ns = sp - ROLL * DT;
      if (ns <= STOP) { o.vx = 0; o.vy = 0; continue; }
      o.vx *= ns / sp; o.vy *= ns / sp;
      o.x += o.vx * DT; o.y += o.vy * DT;
      moving = true;
    }
    // ball–ball
    for (let i = 0; i < b.length; i++) {
      const p = b[i];
      if (!p.on) continue;
      for (let j = i + 1; j < b.length; j++) {
        const q = b[j];
        if (!q.on) continue;
        const dx = q.x - p.x, dy = q.y - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= 4 * R * R || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
        const overlap = 2 * R - d;
        p.x -= nx * overlap / 2; p.y -= ny * overlap / 2;
        q.x += nx * overlap / 2; q.y += ny * overlap / 2;
        const vn = (p.vx - q.vx) * nx + (p.vy - q.vy) * ny;
        if (vn <= 0) continue;
        const cueBall = p.n === 0 ? p : q.n === 0 ? q : null;
        const before = cueBall ? Math.sqrt(cueBall.vx ** 2 + cueBall.vy ** 2) : 0;
        const jimp = ((1 + BALL_E) / 2) * vn;
        p.vx -= jimp * nx; p.vy -= jimp * ny;
        q.vx += jimp * nx; q.vy += jimp * ny;
        if (cueBall) {
          if (firstHit === null) firstHit = (cueBall === p ? q : p).n;
          if (!spinUsed && spin) {
            spinUsed = true;
            cueBall.vx += dirx * spin * before * 0.55;
            cueBall.vy += diry * spin * before * 0.55;
          }
        }
        moving = true;
      }
    }
    // cushions
    for (const o of b) {
      if (!o.on) continue;
      for (const [x1, y1, x2, y2] of CUSHIONS) {
        const ex = x2 - x1, ey = y2 - y1;
        const t = Math.max(0, Math.min(1, ((o.x - x1) * ex + (o.y - y1) * ey) / (ex * ex + ey * ey)));
        const cx = x1 + ex * t, cy = y1 + ey * t;
        const dx = o.x - cx, dy = o.y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R * R || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
        o.x = cx + nx * R; o.y = cy + ny * R;
        const vn = o.vx * nx + o.vy * ny;
        if (vn < 0) {
          o.vx -= (1 + RAIL_E) * vn * nx; o.vy -= (1 + RAIL_E) * vn * ny;
          o.vx *= 0.98; o.vy *= 0.98;
          if (firstHit !== null) railsAfterHit++;
        }
      }
    }
    // pockets
    for (const o of b) {
      if (!o.on) continue;
      let pk = POCKETS.findIndex(([px, py, pr]) => (o.x - px) ** 2 + (o.y - py) ** 2 < pr * pr);
      if (pk < 0 && (o.x < -40 || o.x > W + 40 || o.y < -40 || o.y > L + 40)) pk = nearestPocket(o.x, o.y); // never let one escape
      if (pk >= 0) { o.on = false; o.vx = o.vy = 0; potted.push({ n: o.n, pocket: pk, frame: Math.ceil(step / FRAME_EVERY) }); }
    }
    if (step % FRAME_EVERY === 0) frames.push(snapshot(b));
    if (!moving) break;
  }
  frames.push(snapshot(b));
  return {
    frames,
    balls: b.filter((o) => o.on).map((o) => [o.n, round2(o.x), round2(o.y)]),
    potted, firstHit, railsAfterHit,
  };
}

function snapshot(b) { return b.map((o) => (o.on ? [o.n, o.x, o.y] : null)).filter(Boolean); }
function nearestPocket(x, y) {
  let best = 0, bd = Infinity;
  POCKETS.forEach(([px, py], i) => { const d = (px - x) ** 2 + (py - y) ** 2; if (d < bd) { bd = d; best = i; } });
  return best;
}
const round2 = (v) => Math.round(v * 100) / 100;

/** Where a shot at this angle first touches something, for the aiming guide. */
export function aimGuide(balls, x, y, angle) {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  let best = Infinity, hit = null;
  for (const [n, bx, by] of balls) {
    if (n === 0) continue;
    const fx = x - bx, fy = y - by;
    const bq = fx * dx + fy * dy, c = fx * fx + fy * fy - 4 * R * R;
    const disc = bq * bq - c;
    if (disc < 0) continue;
    const t = -bq - Math.sqrt(disc);
    if (t > 0 && t < best) { best = t; hit = { n, x: bx, y: by }; }
  }
  // walls (simple box, good enough for the guide)
  const walls = [dx > 0 ? (W - R - x) / dx : dx < 0 ? (R - x) / dx : Infinity, dy > 0 ? (L - R - y) / dy : dy < 0 ? (R - y) / dy : Infinity];
  const tw = Math.min(...walls.map((t) => (t > 0 ? t : Infinity)));
  if (tw < best) return { gx: x + dx * tw, gy: y + dy * tw, ball: null };
  const gx = x + dx * best, gy = y + dy * best;
  let nx = hit.x - gx, ny = hit.y - gy;
  const nl = Math.sqrt(nx * nx + ny * ny); nx /= nl; ny /= nl;
  const dot = dx * nx + dy * ny;
  let tx = dx - dot * nx, ty = dy - dot * ny;
  const tl = Math.sqrt(tx * tx + ty * ty) || 1; tx /= tl; ty /= tl;
  return { gx, gy, ball: hit, objDir: [nx, ny], cueDir: [tx, ty], cut: dot };
}

// ---------- 8-ball rules ----------
//
// state: {
//   balls, players: [a, b] (a breaks), turn, groups: { [player]: "solids" | "stripes" },
//   broken, inHand, kitchen, winner, call (pocket index needed for the 8)
// }

export function newGame(players, rnd = Math.random) {
  return { balls: rack(rnd), players, turn: players[0], groups: {}, broken: false, inHand: true, kitchen: true, winner: null, shots: 0 };
}

export const remaining = (balls, group) => balls.filter(([n]) => groupOf(n) === group).map(([n]) => n);

/** What the shooter is meant to hit: "any" (open table), their group, or the 8. */
export function target(state, player) {
  const g = state.groups[player];
  if (!g) return { kind: "open", balls: state.balls.filter(([n]) => n !== 0 && n !== 8).map(([n]) => n) };
  const left = remaining(state.balls, g);
  return left.length ? { kind: g, balls: left } : { kind: "eight", balls: [8] };
}

/**
 * Work out what happens after a shot.
 * placed: the balls as they were when the shot was taken (cue ball wherever it was put).
 * sim: the result of simulate(). call: the pocket called for the 8 (if shooting at the 8).
 */
export function applyRules(state, placed, sim, call = null) {
  const me = state.turn, them = state.players.find((p) => p !== me);
  const before = { ...state, balls: placed };
  const aim = target(before, me);
  const pottedNs = sim.potted.map((p) => p.n);
  const scratch = pottedNs.includes(0);
  const eight = sim.potted.find((p) => p.n === 8);
  const objects = pottedNs.filter((n) => n !== 0 && n !== 8);
  const isBreak = !state.broken;

  let foul = null;
  if (scratch) foul = "scratch";
  else if (sim.firstHit === null) foul = "nothing";
  else if (!isBreak) {
    if (aim.kind === "open" && sim.firstHit === 8) foul = "eight-first";
    else if (aim.kind === "solids" || aim.kind === "stripes") { if (groupOf(sim.firstHit) !== aim.kind) foul = "wrong-ball"; }
    else if (aim.kind === "eight" && sim.firstHit !== 8) foul = "wrong-ball";
  }

  const next = { ...state, balls: sim.balls.slice(), groups: { ...state.groups }, broken: true, inHand: false, kitchen: false, shots: (state.shots || 0) + 1 };
  const out = { foul, potted: pottedNs.filter((n) => n !== 0), scratch, winner: null, keepTurn: false, assigned: null, respotted: false, isBreak };

  // The 8
  if (eight) {
    if (isBreak) {
      const spot = freeSpot(next.balls, FOOT[0], FOOT[1], false, -1);
      next.balls.push([8, spot[0], spot[1]]);
      out.respotted = true;
    } else {
      const won = aim.kind === "eight" && !foul && eight.pocket === call;
      out.winner = won ? me : them;
      out.eightLoss = won ? null : aim.kind !== "eight" ? "early" : foul ? "foul" : "wrong-pocket";
      next.winner = out.winner;
      next.turn = null;
      return { state: next, ...out };
    }
  }

  // Claiming a group: first legal pot after the break on an open table.
  if (!isBreak && !state.groups[me] && !foul && objects.length) {
    const g = groupOf(objects[0]);
    next.groups[me] = g; next.groups[them] = other(g);
    out.assigned = g;
  }

  const mine = next.groups[me];
  const pottedOwn = mine ? objects.some((n) => groupOf(n) === mine) : objects.length > 0;
  out.keepTurn = !foul && pottedOwn;
  next.turn = out.keepTurn ? me : them;

  if (scratch || foul) {
    next.inHand = true;
    if (scratch) {
      const spot = freeSpot(next.balls, W / 2, isBreak ? 860 : L * 0.75, false);
      next.balls = next.balls.filter(([n]) => n !== 0).concat([[0, spot[0], spot[1]]]);
    }
  }
  return { state: next, ...out };
}

/** A short line describing what just happened, from the shooter's point of view. */
export function describe(res, shooterName) {
  const who = shooterName;
  if (res.winner) {
    if (!res.eightLoss) return `${who} sank the 8 and won! 🏆`;
    return res.eightLoss === "early" ? `${who} sank the 8 too early` : res.eightLoss === "foul" ? `${who} fouled on the 8` : `${who} sank the 8 in the wrong pocket`;
  }
  const n = res.potted.filter((x) => x !== 8).length;
  const fouls = { scratch: "scratched", nothing: "missed everything", "eight-first": "hit the 8 first", "wrong-ball": "hit the wrong ball first" };
  if (res.foul) return `${who} ${fouls[res.foul]}: ball in hand`;
  let s = n ? `${who} potted ${n === 1 ? "one" : n}${res.isBreak ? " on the break" : ""}` : res.isBreak ? `${who} broke, nothing went down` : `${who} missed`;
  if (res.assigned) s += ` and took ${res.assigned}`;
  if (res.respotted) s += " (the 8 goes back on its spot)";
  return s;
}

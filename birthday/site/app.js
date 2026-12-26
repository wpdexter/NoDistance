// Builds the site from content.js (words) and photos.js (made by the photo tool).
{
const C = window.CONTENT, P = window.PHOTOS || {};
const qs = new URLSearchParams(location.search);
const local = location.protocol === "file:" || /^(localhost|127\.|\[::1)/.test(location.hostname);
// Draft: shows gaps and a to-do list. On by itself on your laptop; add ?live to see what she'll see.
const DRAFT = !!window.DRAFT || qs.has("draft") || (local && !qs.has("live"));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = (s, r = document) => r.querySelector(s);
const todo = [];

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.flat().filter((k) => k != null && k !== ""));
  return n;
};
const svg = (s) => { const t = document.createElement("template"); t.innerHTML = s; return t.content.firstElementChild; };
const isTodo = (s) => !String(s || "").trim() || /^\s*TODO/i.test(s);
// Text ready to show: her version drops gaps, the draft shows the prompt.
const say = (s, where) => {
  if (!isTodo(s)) return s;
  if (s) todo.push(where + ": " + s.replace(/^\s*TODO:?\s*/i, ""));
  return DRAFT && s ? s.replace(/^\s*TODO:?\s*/i, "") : "";
};
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

/* ---------- photos ---------- */
let fakeN = 0;
const fake = () => {
  const n = ++fakeN, c = [["#ffb3d0", "#ff7fb2"], ["#ffe3ee", "#ffa3c6"], ["#ff9cc3", "#e0487f"]][n % 3];
  return { caption: "Photo goes here", src: "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${c[0]}"/><stop offset="1" stop-color="${c[1]}"/></linearGradient></defs><rect width="400" height="500" fill="url(#g)"/><circle cx="${90 + n * 47 % 220}" cy="${100 + n * 31 % 120}" r="46" fill="#fff" opacity=".75"/><path d="M0 ${360 + n * 13 % 50}Q120 ${270 + n * 29 % 60} 240 370T400 330V500H0z" fill="#fff" opacity=".5"/><text x="200" y="455" text-anchor="middle" font-family="sans-serif" font-size="34" font-weight="700" fill="#4d0a2c">Photo ${n}</text></svg>`) };
};
const photos = (id, want, where) => {
  if (P[id]?.length) return P[id];
  todo.push("Photos: " + where);
  return DRAFT ? Array.from({ length: want }, fake) : [];
};
const pic = (p, lazy = true) => el("img", { loading: lazy ? "lazy" : "eager", decoding: "async", alt: p.caption || `A photo of ${C.her} and ${C.me}'s year`, src: p.src });

const box = $("#box");
let set = [], at = 0;
const showPhoto = () => {
  const p = set[at], i = $("img", box);
  const v = $("video", box);
  v.pause(); i.hidden = !!p.video; v.hidden = !p.video;
  if (p.video) { v.src = p.video; v.play().catch(() => {}); } else v.removeAttribute("src");
  i.src = p.src; i.alt = p.caption || "Photo"; $("p", box).textContent = p.caption || "";
  box.querySelectorAll("[data-d='-1'],[data-d='1']").forEach((b) => (b.hidden = set.length < 2));
};
const step = (d) => { at = (at + d + set.length) % set.length; showPhoto(); };
const view = (list, i) => { set = list; at = i; showPhoto(); box.showModal(); };
box.onclick = (e) => { const d = e.target.dataset?.d; if (d === "0" || e.target === box) box.close(); else if (d) step(+d); };
box.onclose = () => $("video", box).pause();
box.onkeydown = (e) => { if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); };
const clip = (p) => { const v = el("video", { muted: true, loop: true, autoplay: !calm, playsInline: true, poster: p.src, src: p.video }); v.setAttribute("muted", ""); v.setAttribute("playsinline", ""); return v; };
const shot = (p, i, list) => el("button", { className: p.wide ? "shot wide" : "shot", ariaLabel: "Open photo" + (p.caption ? ": " + p.caption : ""), onclick: () => view(list, i) }, p.video ? clip(p) : pic(p));

/* ---------- confetti ---------- */
const fx = $("#fx"), g = fx.getContext("2d");
let bits = [], running = false;
const tick = () => {
  g.clearRect(0, 0, fx.width, fx.height);
  bits = bits.filter((b) => b.y < fx.height + 30 && b.life-- > 0);
  for (const b of bits) {
    b.vy += .16; b.vx *= .985; b.x += b.vx; b.y += b.vy; b.a += b.s;
    g.save(); g.translate(b.x, b.y); g.rotate(b.a); g.globalAlpha = Math.min(1, b.life / 30); g.fillStyle = b.c;
    if (b.h) { g.scale(b.r / 14, b.r / 14); g.beginPath(); g.moveTo(0, 12); g.bezierCurveTo(-22, -4, -10, -18, 0, -7); g.bezierCurveTo(10, -18, 22, -4, 0, 12); g.fill(); }
    else g.fillRect(-b.r / 2, -b.r / 4, b.r, b.r / 2);
    g.restore();
  }
  if (bits.length) requestAnimationFrame(tick); else running = false;
};
const burst = (x = .5, y = .45, n = 110) => {
  if (calm) return;
  if (!running) { fx.width = innerWidth; fx.height = innerHeight; }
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.28, v = 3 + Math.random() * 11;
    bits.push({ x: x * fx.width, y: y * fx.height, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 5, r: 9 + Math.random() * 11, a, s: Math.random() * .2 - .1, h: i % 3 === 0, life: 190, c: ["#fff", "#c81a60", "#ffc2d9", "#e8003d", "#ff5c9e"][i % 5] });
  }
  if (!running) { running = true; tick(); }
};

/* ---------- sections ---------- */
const main = $("#main");
let shade = 0;
const band = (id, title, intro, mid) => {
  const inner = el("div", { className: "in" + (mid ? " mid" : "") }, title && el("h2", {}, title), intro && el("p", {}, intro));
  main.append(el("section", { id, className: "band " + ["pink", "", "blush"][shade++ % 3] }, inner));
  return inner;
};
const HEART = '<path d="M50 88C10 58 6 38 6 28A22 22 0 0 1 50 20 22 22 0 0 1 94 28c0 10-4 30-44 60z"';

{ // hero
  const s = band("hero"), p = photos("cover", 1, "the big one at the top")[0];
  s.append(el("div", {}, el("h1", {}, C.hero.title), el("p", {}, say(C.hero.line, "Hero"))));
  if (p) s.append(el("figure", {}, pic(p, false))); else s.style.gridTemplateColumns = "1fr";
}

{ // cake
  const s = band("cake", "Make a wish", "Tap each candle to put it out.", true);
  const n = Math.max(1, Math.min(9, C.candles | 0 || 7)), gap = Math.min(44, 300 / n);
  const drip = (x, w, y, d) => { let q = `M${x} ${y}`; const k = Math.round(w / 34), u = w / k; for (let i = 0; i < k; i++) q += `v${d[i % d.length]}a${u / 2} ${u / 2} 0 0 0 ${u} 0v-${d[i % d.length]}`; return q + "z"; };
  const pipe = (x, w, y, r) => Array.from({ length: Math.round(w / (r * 1.8)) + 1 }, (_, i, a) => `<circle cx="${x + i * r * 1.8}" cy="${y}" r="${r}"/>`).join("");
  const candle = (i) => { const x = 280 + (i - (n - 1) / 2) * gap; return `<g class="candle" role="button" tabindex="0" aria-label="Candle ${i + 1}"><rect x="${x - gap / 2}" y="20" width="${gap}" height="124" fill="transparent"/><rect class="stick" x="${x - 6}" y="76" width="12" height="70" rx="3" fill="${i % 2 ? "#ffc2d9" : "#c81a60"}"/><path d="M${x - 6} 98l12-9v9l-12 9zM${x - 6} 122l12-9v9l-12 9z" fill="${i % 2 ? "#e0487f" : "#ffb3d0"}"/><path d="M${x} 77v-9" stroke="#4d0a2c" stroke-width="2.5"/><g class="flame"><path d="M${x} 28c12 17 13 24 13 30a13 13 0 0 1-26 0c0-6 1-13 13-30z" fill="#ffb020"/><path d="M${x} 46c6 8 6 11 6 14a6 6 0 0 1-12 0c0-3 0-6 6-14z" fill="#fff6d8"/></g><path class="smoke" d="M${x} 64q-8-10 0-20t0-20" fill="none" stroke="#ff9cc3" stroke-width="4" stroke-linecap="round"/></g>`; };
  const cake = svg(`<svg viewBox="0 0 560 480"><ellipse cx="280" cy="444" rx="270" ry="26" fill="#d9477f" opacity=".5"/><path d="M30 424h500q-10 26-60 28H90q-50-2-60-28z" fill="#fff"/><path d="M30 424h500v8H30z" fill="#ffc2d9"/>
<rect x="70" y="276" width="420" height="150" rx="14" fill="#ffc2d9"/><path d="M400 276h76a14 14 0 0 1 14 14v122a14 14 0 0 1-14 14h-76z" fill="#ff9cc3" opacity=".6"/><rect x="70" y="268" width="420" height="24" rx="12" fill="#fff"/><path d="${drip(70, 420, 280, [22, 40, 14, 32, 48, 20])}" fill="#fff"/><g fill="#fff">${pipe(80, 400, 420, 12)}</g>
<rect x="135" y="140" width="290" height="132" rx="14" fill="#e0487f"/><path d="M352 140h59a14 14 0 0 1 14 14v104a14 14 0 0 1-14 14h-59z" fill="#c81a60" opacity=".55"/><rect x="135" y="134" width="290" height="24" rx="12" fill="#fff"/><path d="${drip(135, 290, 146, [16, 34, 24, 12, 38])}" fill="#fff"/><g fill="#ffdce9">${pipe(146, 268, 270, 11)}</g>
<g fill="#c81a60">${[120, 200, 280, 360, 440].map((x) => `<g transform="translate(${x - 14} 362) scale(.28)">${HEART}/></g>`).join("")}</g>
<g>${Array.from({ length: n }, (_, i) => candle(i)).join("")}</g></svg>`);
  const msg = el("p", { className: "say", role: "status" }), all = [...cake.querySelectorAll(".candle")];
  let mic;
  const out = (c) => {
    if (!c || c.classList.contains("out")) return;
    c.classList.add("out"); c.setAttribute("aria-label", "Candle, out");
    if (all.every((x) => x.classList.contains("out"))) { msg.textContent = C.wish; mic?.(); burst(.5, .4, 160); blow.hidden = true; again.hidden = false; }
  };
  all.forEach((c) => { c.onclick = () => out(c); c.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); out(c); } }; });
  const blow = el("button", { className: "btn", hidden: !navigator.mediaDevices?.getUserMedia, onclick: async () => {
    blow.disabled = true;
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: false, echoCancellation: false, autoGainControl: false } });
      const ac = new (window.AudioContext || window.webkitAudioContext)(), an = ac.createAnalyser(), d = new Uint8Array(an.fftSize = 1024);
      ac.resume(); ac.createMediaStreamSource(st).connect(an);
      msg.textContent = "Now blow into your phone.";
      let hot = 0;
      const id = setInterval(() => {
        an.getByteTimeDomainData(d);
        const loud = Math.sqrt(d.reduce((a, v) => a + (v - 128) ** 2, 0) / d.length);
        hot = loud > 16 ? hot + 1 : 0;
        if (hot > 2) out(all.find((c) => !c.classList.contains("out")));
      }, 90);
      const stop = () => { clearInterval(id); st.getTracks().forEach((t) => t.stop()); ac.close(); mic = null; blow.disabled = false; };
      mic = stop; setTimeout(() => { if (mic === stop) { stop(); msg.textContent = "You can tap the ones still lit."; } }, 20000);
    } catch { blow.hidden = true; msg.textContent = "No microphone, so tap the candles instead."; }
  } }, "Blow them out for real");
  const again = el("button", { className: "btn", hidden: true, onclick: () => { all.forEach((c, i) => { c.classList.remove("out"); c.setAttribute("aria-label", "Candle " + (i + 1)); }); msg.textContent = ""; again.hidden = true; blow.hidden = !navigator.mediaDevices?.getUserMedia; } }, "Light them again");
  s.append(cake, msg, el("div", { className: "row" }, blow, again));
}

const paper = (id, title, cover, hint, lines, sign, where) => {
  const text = lines.map((l) => say(l, where)).filter(Boolean);
  if (!text.length) return;
  const s = band(id, title, "", true);
  const c = el("button", { className: "card cover", onclick: () => {
    const sheet = el("article", { className: "card sheet", tabIndex: -1 }, text.map((t) => el("p", {}, t)), el("p", { className: "sig" }, sign, el("br"), C.me));
    c.replaceWith(sheet); sheet.focus({ preventScroll: true }); burst(.5, .5, 70);
  } }, svg(`<svg viewBox="0 0 100 94" aria-hidden="true">${HEART} fill="#fff"/></svg>`), cover, el("small", {}, hint));
  s.append(c);
};
paper("message", "A card for you", "To " + C.her, "Tap to open", C.birthdayMessage, "Love,", "Birthday message");

{ // moments
  const items = C.moments.map((m, i) => ({ when: say(m.when, `Moment ${i + 1}`), title: say(m.title, `Moment ${i + 1}`), text: say(m.text, `Moment ${i + 1}`), ph: photos(m.id, 2, `moment ${i + 1}`) })).filter((m) => m.title || m.text || m.ph.length);
  if (items.length) {
    const s = band("year", "Our year");
    items.forEach((m) => {
      const words = el("div", {}, m.when && el("p", { className: "when" }, m.when), m.title && el("h3", {}, m.title), m.text && el("p", {}, m.text));
      const a = el("article", { className: "moment" }, m.ph.length && el("div", { className: "shots" }, m.ph.map(shot)), words);
      if (!m.ph.length || !(m.title || m.text || m.when)) { a.style.gridTemplateColumns = "minmax(0,620px)"; if (!m.ph.length) a.firstChild.remove(); }
      s.append(a);
    });
  }
}

{ // wins
  const items = C.wins.map((w, i) => ({ ribbon: w.ribbon, title: say(w.title, `Achievement ${i + 1}`), text: say(w.text, `Achievement ${i + 1}`), ph: P[w.id] || [] })).filter((w) => w.title);
  if (items.length) {
    const s = band("wins", "What you did this year", "Tap a rosette to see what it's for.");
    s.append(el("div", { className: "wins" }, items.map((w, k) => {
      const petals = Array.from({ length: 16 }, (_, i) => `<ellipse cx="100" cy="32" rx="19" ry="26" transform="rotate(${i * 22.5} 100 98)" fill="${i % 2 ? "#ffc2d9" : k % 2 ? "#ff7fb2" : "#c81a60"}"/>`).join("");
      const more = el("div", { hidden: true }, el("h3", {}, w.title), w.text && el("p", {}, w.text), w.ph.map(shot));
      const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
      label.setAttribute("x", 100); label.setAttribute("y", 107); label.setAttribute("text-anchor", "middle"); label.setAttribute("fill", "#4d0a2c"); label.textContent = w.ribbon; label.style.fontSize = Math.min(25, 122 / w.ribbon.length) + "px";
      const r = svg(`<svg viewBox="0 0 200 270" aria-hidden="true"><path d="M72 140l-30 116 32-14 18 26 22-116z" fill="#e0487f"/><path d="M128 140l30 116-32-14-18 26-22-116z" fill="#c81a60"/><circle cx="100" cy="98" r="68" fill="#ffc2d9"/>${petals}<circle cx="100" cy="98" r="55" fill="#ffb3d0"/><circle cx="100" cy="98" r="49" fill="#fff"/></svg>`);
      r.append(label);
      const b = el("button", { ariaLabel: `Rosette: ${w.ribbon}`, ariaExpanded: "false", onclick: () => { more.hidden = !more.hidden; b.ariaExpanded = String(!more.hidden); if (!more.hidden) { const q = b.getBoundingClientRect(); burst((q.x + q.width / 2) / innerWidth, (q.y + 60) / innerHeight, 40); } } }, r);
      return el("article", { className: "win" }, b, more);
    })));
  }
}

const pileList = photos("pile", 8, "the photo pile (the more the better)");
if (pileList.length) { // draggable pile
  const s = band("pile", "The photo pile", "Drag them around. Tap one to see it properly.");
  const table = el("div", { className: "table" });
  let top = 1, from = 0;
  const N = Math.min(12, pileList.length);
  const deal = () => {
    table.replaceChildren(...Array.from({ length: N }, (_, k) => {
      const i = (from + k) % pileList.length, p = pileList[i];
      const c = el("div", { className: "pol", tabIndex: 0, role: "button", ariaLabel: "Open photo" }, pic(p), el("p", {}, p.caption || ""));
      const cols = innerWidth < 700 ? 2 : 4, rows = Math.ceil(N / cols);
      c.style.left = `${(k % cols) * (cols === 2 ? 48 : 25) + Math.random() * 5}%`;
      c.style.top = `${Math.floor(k / cols) * (58 / Math.max(1, rows - 1)) + Math.random() * 6}%`;
      c.style.rotate = `${Math.random() * 20 - 10}deg`;
      let d;
      c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); c.style.zIndex = ++top; d = { x: e.clientX, y: e.clientY, l: c.offsetLeft, t: c.offsetTop, moved: false }; };
      c.onpointermove = (e) => {
        if (!d) return;
        const x = e.clientX - d.x, y = e.clientY - d.y;
        if (Math.abs(x) + Math.abs(y) > 6) d.moved = true;
        if (d.moved) { c.style.left = Math.max(-30, Math.min(table.clientWidth - c.offsetWidth + 30, d.l + x)) + "px"; c.style.top = Math.max(-20, Math.min(table.clientHeight - c.offsetHeight + 30, d.t + y)) + "px"; }
      };
      c.onpointerup = () => { if (d && !d.moved) view(pileList, i); d = null; };
      c.onpointercancel = () => { d = null; };
      c.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); view(pileList, i); } };
      return c;
    }));
  };
  deal();
  const wall = el("div", { className: "wall", hidden: true });
  const every = el("button", { className: "btn", onclick: () => { if (!wall.children.length) wall.append(...pileList.map(shot)); wall.hidden = !wall.hidden; every.textContent = wall.hidden ? "See them all" : "Hide them"; } }, "See them all");
  s.append(table, el("div", { className: "row" }, el("button", { className: "btn", onclick: () => { from = (from + N) % pileList.length; deal(); } }, "Shuffle the pile"), every), wall);
}

{ // matching pairs, made from the photos already added
  const real = Object.entries(P).flatMap(([, v]) => v).filter((p) => !p.drawn), pool = shuffle(real.length >= 3 ? real : DRAFT ? pileList : []);
  if (pool.length >= 3) {
    const s = band("match", "Find the pairs", "Two of each photo are hiding here.", true);
    const grid = el("div", { className: "match" }), msg = el("p", { className: "say", role: "status" });
    const start = () => {
      let up = [], turns = 0, got = 0; msg.textContent = "";
      const use = shuffle(pool).slice(0, 6);
      grid.replaceChildren(...shuffle([...use, ...use]).map((p, i) => {
        const b = el("button", { ariaLabel: `Card ${i + 1}, face down`, onclick: () => {
          if (up.length === 2 || b.classList.contains("up")) return;
          b.classList.add("up"); b.ariaLabel = `Card ${i + 1}: ${p.caption || "photo " + (use.indexOf(p) + 1)}`; up.push([b, p, i]);
          if (up.length < 2) return;
          turns++;
          const [x, y] = up;
          if (x[1] === y[1]) { x[0].classList.add("got"); y[0].classList.add("got"); up = []; if (++got === use.length) { msg.textContent = `All found in ${turns} turns.`; burst(); } }
          else setTimeout(() => { for (const [n, , j] of up) { n.classList.remove("up"); n.ariaLabel = `Card ${j + 1}, face down`; } up = []; }, 900);
        } }, el("img", { src: p.src, alt: "" }));
        return b;
      }));
    };
    start();
    s.append(grid, msg, el("div", { className: "row" }, el("button", { className: "btn", onclick: start }, "Deal again")));
  }
}

{ // quiz
  const Q = C.quiz.map((q, i) => ({ ...q, q: say(q.q, `Quiz ${i + 1}`), after: say(q.after, `Quiz ${i + 1}, after the answer`) })).filter((q) => q.q);
  if (Q.length) {
    const s = band("quiz", "How well do you know us?", "", true), b = el("div", { className: "quiz", ariaLive: "polite" });
    let score = 0;
    const ask = (i) => {
      if (i === Q.length) {
        b.replaceChildren(el("h3", {}, `You got ${score} out of ${Q.length}.`), el("button", { className: "btn", onclick: () => { score = 0; ask(0); } }, "Play again"));
        if (score === Q.length) burst(); return;
      }
      const q = Q[i], opts = q.options.map((o, k) => el("button", { className: "btn opt", onclick: () => {
        opts.forEach((x, j) => { x.disabled = true; if (j === q.answer) x.classList.add("yes"); else if (j === k) x.classList.add("no"); });
        if (k === q.answer) score++;
        b.append(el("p", {}, (k === q.answer ? "Yes! " : "Not quite. ") + q.after), el("button", { className: "btn", onclick: () => ask(i + 1) }, i + 1 < Q.length ? "Next question" : "See your score"));
      } }, o));
      b.replaceChildren(el("h3", {}, q.q), ...opts);
    };
    ask(0); s.append(b);
  }
}

{ // reasons jar
  const R = C.reasons.map((r) => say(r, "Reasons jar")).filter(Boolean);
  if (R.length) {
    const s = band("jar"); let deck = [], seen = 0;
    const slip = el("p", { className: "slip", role: "status" }, "Tap the jar.");
    const hearts = Array.from({ length: 23 }, (_, i) => `<g transform="translate(${52 + (i * 53) % 172} ${292 - Math.floor(i / 5) * 34 - (i * 17) % 14}) rotate(${(i * 47) % 60 - 30} 20 20) scale(.42)">${HEART} fill="${["#c81a60", "#ff7fb2", "#fff", "#e0487f"][i % 4]}"/></g>`).join("");
    const jar = el("button", { className: "pull", ariaLabel: "Take a note from the jar", onclick: () => {
      if (!deck.length) deck = shuffle(R);
      slip.textContent = deck.pop(); seen++; count.textContent = `${Math.min(seen, R.length)} of ${R.length} read`;
      if (!calm) slip.animate([{ opacity: 0, transform: "translateY(-40px) rotate(-8deg)" }, { opacity: 1, transform: "none" }], { duration: 450, easing: "ease-out" });
    } }, svg(`<svg viewBox="0 0 300 370" aria-hidden="true"><ellipse cx="156" cy="352" rx="126" ry="14" fill="#d9477f" opacity=".45"/><path d="M58 60h184v24c30 14 38 34 38 62v160q0 44-44 44H64q-44 0-44-44V146c0-28 8-48 38-62z" fill="#fff" opacity=".55"/>${hearts}<path d="M58 60h184v24c30 14 38 34 38 62v160q0 44-44 44H64q-44 0-44-44V146c0-28 8-48 38-62z" fill="none" stroke="#fff" stroke-width="7"/><path d="M44 150v130" stroke="#fff" stroke-width="11" stroke-linecap="round" opacity=".9"/><rect x="46" y="18" width="208" height="46" rx="10" fill="#c81a60"/><path d="M200 18h44a10 10 0 0 1 10 10v26a10 10 0 0 1-10 10h-44z" fill="#8f0f43" opacity=".5"/></svg>`));
    const count = el("p", { className: "say" });
    s.append(jar, el("div", {}, el("h2", {}, "Reasons I love you"), slip, count));
  }
}

{ // scratch card
  const t = say(C.scratch, "Scratch card");
  if (t) {
    const s = band("scratch", "You've won something", "Scratch the card with your finger.", true);
    const cv = el("canvas", { width: 1040, height: 540 }), c = cv.getContext("2d"), prize = el("p", { ariaHidden: "true" }, t);
    const gr = c.createLinearGradient(0, 0, 1040, 540); gr.addColorStop(0, "#ff9cc3"); gr.addColorStop(.5, "#ffc9dd"); gr.addColorStop(1, "#e0487f");
    c.fillStyle = gr; c.fillRect(0, 0, 1040, 540); c.fillStyle = "#ffffff99";
    for (let y = 40; y < 560; y += 80) for (let x = (y / 80 | 0) % 2 ? 40 : 90; x < 1040; x += 100) { c.beginPath(); c.arc(x, y, 9, 0, 7); c.fill(); }
    c.globalCompositeOperation = "destination-out"; c.lineWidth = 92; c.lineCap = "round";
    let last, done = false, moves = 0;
    const show = () => { if (done) return; done = true; cv.style.opacity = 0; cv.style.pointerEvents = "none"; prize.ariaHidden = "false"; btn.hidden = true; burst(.5, .5, 150); };
    const pt = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.x) / r.width * 1040, (e.clientY - r.y) / r.height * 540]; };
    cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); last = pt(e); };
    cv.onpointermove = (e) => {
      if (!last) return;
      const p = pt(e); c.beginPath(); c.moveTo(...last); c.lineTo(...p); c.stroke(); last = p;
      if (++moves % 12 === 0) { const d = c.getImageData(0, 0, 1040, 540).data; let k = 0, n = 0; for (let i = 3; i < d.length; i += 1600) { n++; if (!d[i]) k++; } if (k / n > .5) show(); }
    };
    cv.onpointerup = cv.onpointercancel = () => { last = null; };
    const btn = el("button", { className: "btn", onclick: show }, "Just show me");
    s.append(el("div", { className: "card2" }, prize, cv), el("div", { className: "row" }, btn));
  }
}

if (C.motif && !isTodo(C.motif.title)) { // a piece of jewellery that lights up, stone by stone, around a message
  const M = C.motif, s = band("motif", M.title, "", true); shade--;
  s.parentNode.className = "band night";
  const heart = "M200 250C170 190 60 180 50 290C42 390 140 450 200 510C260 450 358 390 350 290C340 180 230 190 200 250z";
  const front = "M200 165C140 215 150 290 200 290", eight = front + "C250 290 260 215 200 165C150 120 150 70 200 70C250 70 250 120 200 165";
  const gold = (d) => `<path d="${d}" fill="none" stroke="#a8573f" stroke-width="15" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#eeb08f" stroke-width="10" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#ffe6d6" stroke-width="3" stroke-linecap="round" transform="translate(-2 -2)"/>`;
  const stone = (x, y, r, i) => `<g class="stone" style="--i:${i}"><circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#b98fa3" stroke-width="1.5"/><path d="M${x - r * .6} ${y}L${x} ${y - r * .6}L${x + r * .6} ${y}L${x} ${y + r * .6}z" fill="#ffdce9" stroke="#d9b3c4"/></g>`;
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path"); line.setAttribute("d", heart);
  const len = line.getTotalLength(), n = Math.round(len / 17.5);
  const stones = Array.from({ length: n }, (_, i) => { const p = line.getPointAtLength(i * len / n); return stone(p.x, p.y, 9, i); }).join("");
  const art = svg(`<svg viewBox="0 0 400 580" aria-hidden="true">${gold("M200 0V44")}${gold("M200 522V580")}${gold(eight)}${stones}${gold(front)}${stone(200, 58, 19, 0)}</svg>`);
  const inside = el("span", {}, "Tap the heart"), text = el("div", { hidden: true }, M.message.map((t) => el("p", {}, t)));
  const b = el("button", { className: "jewel", onclick: () => {
    if (b.classList.contains("lit")) return;
    b.classList.add("lit"); setTimeout(() => { inside.textContent = M.inside; text.hidden = false; const r = b.getBoundingClientRect(); burst(.5, (r.y + r.height * .6) / innerHeight, 90); }, calm ? 0 : 1700);
  } }, art, inside);
  s.append(b, el("div", { role: "status" }, text));
}

paper("letter", "One last thing", "A letter, from me", "Tap to open", C.letter, C.signOff, "The letter");

{ // ending
  const s = band("end", C.ending, "", true);
  s.append(el("div", { className: "row" }, el("button", { className: "btn", onclick: () => [0, 350, 700, 1050, 1400].forEach((t, i) => setTimeout(() => burst([.25, .75, .5, .15, .85][i], [.3, .25, .4, .5, .45][i], 90), t)) }, "Set off the fireworks")),
    el("footer", {}, `Made for ${C.her} by ${C.me}`));
}

/* ---------- present, song, countdown ---------- */
document.title = "For " + C.her;
const gift = $("#gift"), bow = $("#bow"), tag = $("#tag"), music = $("#music");
const when = C.opensAt ? new Date(C.opensAt).getTime() : 0;
if (C.opensAt && isNaN(when)) todo.push("opensAt isn't a date the site can read: " + C.opensAt);
const shut = () => !DRAFT && when > Date.now();
const label = () => {
  if (!shut()) { tag.textContent = `To ${C.her}, love ${C.me}\nTap the bow to open`; return; }
  const t = Math.ceil((when - Date.now()) / 1000), z = (n) => String(n).padStart(2, "0");
  tag.textContent = `No peeking, ${C.her}\n${Math.floor(t / 3600)}:${z(Math.floor(t / 60) % 60)}:${z(t % 60)} to go`;
  setTimeout(label, 500);
};
label();
let song;
if (C.song) {
  song = Object.assign(new Audio(C.song), { loop: true, volume: .5 });
  song.onplay = song.onpause = () => { music.textContent = song.paused ? "Play song" : "Pause song"; music.ariaPressed = String(!song.paused); };
  music.onclick = () => (song.paused ? song.play().catch(() => {}) : song.pause());
}
bow.onclick = () => {
  if (shut() || gift.classList.contains("open")) return;
  gift.classList.add("open"); document.body.classList.remove("wrapped"); $("#main").inert = false; scrollTo(0, 0);
  if (song) { music.hidden = false; song.play().catch(() => {}); }
  setTimeout(() => burst(.5, .4, 170), calm ? 0 : 700);
  setTimeout(() => gift.remove(), calm ? 50 : 1700);
};

if (DRAFT) {
  document.body.append(el("details", { id: "draft" }, el("summary", {}, todo.length ? `Draft: ${todo.length} things left to fill in` : "Draft: everything is filled in"),
    el("p", {}, "Only you see this. Add ?live to the address to see her version."), el("ul", {}, todo.map((t) => el("li", {}, t)))));
}
}

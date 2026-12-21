import { state, uid, photoUrl, todaysPrompt, livePrompt, notify, react, deletePhoto } from "../api.js";
import { h, mount, timeAgo, clock, dayLabel, localDate, hourLabel, toast, busy } from "../ui.js";
import { inviteCard, installHint } from "./onboarding.js";
import { closedCard } from "./home.js";

let ticker = null;

export function renderLockIt(ctx) {
  clearInterval(ticker);
  const { partner, couple } = state;
  if (!partner) return [installHint(), couple?.closed_at ? closedCard(ctx) : inviteCard(), myLatest(ctx)];

  const theirs = state.photos.filter((p) => p.user_id === partner.id);
  const mine = state.photos.filter((p) => p.user_id === uid());

  const nudge = h("button", { class: "btn ghost small", style: { height: "100%" } }, "💗 Nudge");
  nudge.onclick = () => busy(nudge, async () => {
    const r = await notify({ type: "nudge" });
    toast(r?.sent ? `${partner.display_name} got your nudge 💗` : `Sent — ${partner.display_name} needs notifications on to see it`);
  });

  return [
    installHint(),
    statusCard(ctx, couple),
    heroPhoto(theirs[0], partner.display_name, ctx),
    h("div", { class: "actions" },
      h("button", { class: "btn", onclick: () => ctx.openCamera() }, "📸 Take a LockIt"),
      nudge,
    ),
    myLatest(ctx, mine[0]),
    memories(ctx),
  ];
}

function statusCard(ctx, couple) {
  const live = livePrompt();
  const mineOnTime = (p) => state.photos.some((x) => x.prompt_id === p.id && x.user_id === uid());
  const theirsFor = (p) => state.photos.some((x) => x.prompt_id === p.id && x.user_id === state.partner.id);

  if (live && !mineOnTime(live)) {
    const cd = h("div", { class: "countdown" }, fmtLeft(live.endsAt));
    ticker = setInterval(() => {
      if (Date.now() >= live.endsAt) { clearInterval(ticker); ctx.rerender(); return; }
      cd.textContent = fmtLeft(live.endsAt);
    }, 1000);
    return h("div", { class: "status live" },
      h("div", { class: "title" }, "⚡ LockIt is live!"),
      live.theme ? h("div", { class: "lprompt" }, h("span", {}, "Today's prompt"), h("b", {}, live.theme)) : null,
      cd,
      h("div", {}, theirsFor(live) ? `${state.partner.display_name} already sent theirs 👀` : live.theme ? "Be on time!" : "Be on time, show them what you're up to."),
      h("button", { class: "btn", onclick: () => ctx.openCamera() }, "Take it now"),
    );
  }
  if (live) {
    return h("div", { class: "status" },
      h("div", { class: "title" }, "You were on time ⚡"),
      live.theme ? h("div", { class: "muted" }, `Today's prompt: ${live.theme}`) : null,
      h("div", { class: "muted" }, theirsFor(live) ? "You both made it. Cute." : `Waiting for ${state.partner.display_name}…`),
    );
  }
  const today = todaysPrompt();
  if (today) {
    const onTime = state.photos.some((x) => x.prompt_id === today.id && x.user_id === uid() && x.on_time);
    return h("div", { class: "status" },
      h("div", { class: "title" }, onTime ? "Today's LockIt: done ⚡" : "Today's LockIt went off"),
      today.theme ? h("div", { class: "lprompt soft" }, h("span", {}, "Today's prompt"), h("b", {}, today.theme)) : null,
      h("div", { class: "muted" }, onTime
        ? `It went off at ${clock(today.firesAt)}. See you tomorrow.`
        : `It was at ${clock(today.firesAt)}. You can still send a late one.`),
    );
  }
  return h("div", { class: "status" },
    h("div", { class: "title" }, "Today's LockIt hasn't gone off yet 👀"),
    h("div", { class: "muted" }, `Sometime between ${hourLabel(couple.window_start)} and ${hourLabel(couple.window_end)} (${shortTz(couple.tz)}). The prompt's a surprise until then. Keep your phone close.`),
  );
}

function heroPhoto(photo, name, ctx) {
  if (!photo) {
    return h("div", { class: "hero-photo" }, h("div", { class: "empty" }, h("div", {},
      h("div", { style: { fontSize: "44px" } }, "🌙"),
      h("div", {}, `No LockIts from ${name} yet.`),
    )));
  }
  return h("button", { class: "hero-photo", style: { width: "100%", display: "block" }, onclick: () => openViewer(photo, ctx) },
    h("img", { src: photoUrl(photo.storage_path), alt: "" }),
    photo.reaction ? h("div", { class: "reaction" }, photo.reaction) : null,
    h("div", { class: "overlay", style: { textAlign: "left" } },
      photo.theme ? h("div", { class: "ptheme" }, `📸 ${photo.theme}`) : null,
      h("div", { class: "who" }, name, photo.on_time ? h("span", { class: "badge on" }, "⚡ ON TIME") : null),
      h("div", { class: "small", style: { opacity: 0.85 } }, timeAgo(photo.taken_at)),
      photo.caption ? h("div", { class: "cap" }, photo.caption) : null,
    ),
  );
}

function myLatest(ctx, photo) {
  if (!photo) {
    return h("div", { class: "card mine" },
      h("div", { class: "thumb", style: { display: "grid", placeItems: "center", fontSize: "28px" } }, "🤳"),
      h("div", {}, h("h3", {}, "Your latest"), h("div", { class: "muted small" }, "Nothing yet — say hi!")),
    );
  }
  return h("button", { class: "card mine", style: { width: "100%", textAlign: "left" }, onclick: () => openViewer(photo, ctx) },
    h("div", { class: "thumb" }, h("img", { src: photoUrl(photo.storage_path), alt: "" })),
    h("div", {},
      h("h3", {}, "Your latest", photo.on_time ? " ⚡" : ""),
      h("div", { class: "muted small" }, timeAgo(photo.taken_at), photo.theme ? ` · ${photo.theme}` : "", photo.caption ? ` · “${photo.caption}”` : ""),
      photo.reaction ? h("div", { style: { marginTop: "4px" } }, `${state.partner?.display_name || "They"} reacted ${photo.reaction}`) : null,
    ),
  );
}

function memories(ctx) {
  const byDay = new Map();
  for (const p of state.photos) {
    const d = localDate(Date.parse(p.taken_at));
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(p);
  }
  if (!byDay.size) return null;
  return [
    h("div", { class: "section-title" }, "Memories"),
    [...byDay].map(([day, photos]) => h("div", { class: "day" },
      h("div", { class: "label" }, dayLabel(day), photos.find((p) => p.theme) ? h("span", { class: "day-theme" }, ` · ${photos.find((p) => p.theme).theme}`) : null),
      h("div", { class: "grid" }, photos.map((p) =>
        h("button", { class: "tile", onclick: () => openViewer(p, ctx) },
          h("img", { src: photoUrl(p.storage_path), alt: "", loading: "lazy" }),
          p.reaction ? h("div", { class: "r" }, p.reaction) : null,
          h("div", { class: "tag" }, (p.user_id === uid() ? "You" : state.partner?.display_name || "") + (p.on_time ? " ⚡" : "")),
        ))),
    )),
  ];
}

const EMOJI = ["❤️", "😍", "😂", "🥺", "🔥", "😮"];

export function openViewer(photo, ctx) {
  const mineP = photo.user_id === uid();
  const who = mineP ? "You" : state.partner?.display_name;
  const root = h("div", { class: "overlay-full" });
  const close = () => { root.remove(); ctx.rerender(); };

  function paint() {
    mount(root,
      h("div", { class: "bar" },
        h("button", { class: "round", onclick: close }, "✕"),
        mineP ? h("button", { class: "round", onclick: (e) => {
          if (!confirm("Delete this LockIt?")) return;
          busy(e.currentTarget, async () => { await deletePhoto(photo); close(); toast("Deleted"); });
        } }, "🗑") : h("span"),
      ),
      h("div", { class: "viewer-img" }, h("img", { src: photoUrl(photo.storage_path), alt: "" })),
      h("div", { class: "viewer-info" },
        photo.theme ? h("div", { class: "ptheme" }, `📸 ${photo.theme}`) : null,
        h("div", { style: { fontWeight: 800, fontSize: "18px" } }, who, photo.on_time ? h("span", { class: "badge on" }, "⚡ ON TIME") : null),
        h("div", { class: "small", style: { opacity: 0.7 } },
          new Date(photo.taken_at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
          !mineP && state.partner ? ` · ${clock(Date.parse(photo.taken_at), state.partner.tz)} for them` : ""),
        photo.caption ? h("div", { style: { marginTop: "8px", fontSize: "17px" } }, photo.caption) : null,
        mineP
          ? (photo.reaction ? h("div", { style: { marginTop: "12px" } }, `${state.partner?.display_name} reacted ${photo.reaction}`) : null)
          : h("div", { class: "reactions" }, EMOJI.map((e) =>
              h("button", { class: photo.reaction === e ? "on" : "", onclick: (ev) => busy(ev.currentTarget, async () => { await react(photo, e); paint(); }) }, e))),
      ),
    );
  }
  paint();
  document.body.append(root);
}

function fmtLeft(endsAt) {
  const s = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function shortTz(tz) {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: tz, timeZoneName: "short" }).formatToParts(Date.now()).find((p) => p.type === "timeZoneName").value;
  } catch { return tz; }
}

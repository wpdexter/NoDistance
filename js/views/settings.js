import { sb, state, uid, cfg, notify } from "../api.js";
import { h, mount, busy, toast, clock, hourLabel } from "../ui.js";
import { pushStatus, enablePush, forgetThisDevice } from "../push.js";
import { inviteCard } from "./onboarding.js";

export function renderSettings(ctx) {
  const { me, partner, couple } = state;
  return [
    h("div", { class: "section-title" }, "Us"),
    h("div", { class: "card" },
      h("div", { class: "list-row" },
        h("div", {}, h("div", { class: "small muted" }, "You"), h("b", {}, me.display_name), h("div", { class: "small muted" }, `${clock(Date.now(), me.tz)} · ${me.tz}`)),
        h("button", { class: "link", onclick: () => rename(ctx) }, "Rename"),
      ),
      partner
        ? h("div", { class: "list-row" },
            h("div", {}, h("div", { class: "small muted" }, "Your person"), h("b", {}, partner.display_name), h("div", { class: "small muted" }, `${clock(Date.now(), partner.tz)} · ${partner.tz}`)))
        : null,
    ),
    partner ? null : inviteCard(),

    h("div", { class: "section-title" }, "Notifications"),
    notificationsCard(),

    h("div", { class: "section-title" }, "LockIt timing"),
    timingCard(ctx, couple),

    h("div", { class: "section-title" }, "Home Screen widget"),
    widgetCard(),

    h("div", { class: "section-title" }, "Account"),
    h("div", { class: "card" },
      h("button", { class: "btn danger", onclick: async () => { await forgetThisDevice(); await sb.auth.signOut(); } }, "Sign out"),
    ),
    h("p", { class: "center small muted" }, `${cfg.appName || "NoDistance"} · made with 💗`),
  ];
}

function rename(ctx) {
  const name = prompt("Your name", state.me.display_name);
  if (!name?.trim()) return;
  busy(null, async () => {
    const { error } = await sb.from("profiles").update({ display_name: name.trim() }).eq("id", uid());
    if (error) throw error;
    state.me.display_name = name.trim();
    ctx.rerender();
  });
}

function notificationsCard() {
  const body = h("div", { class: "stack" }, h("div", { class: "muted small" }, "Checking…"));
  const card = h("div", { class: "card" }, body);
  async function paint() {
    const s = await pushStatus();
    const test = h("button", { class: "btn ghost small" }, "Send me a test");
    test.onclick = () => busy(test, async () => {
      const r = await notify({ type: "test" });
      if (r?.sent) toast("Sent — it should pop up in a few seconds");
      else toast(r?.error ? `Server said: ${r.error}` : "The server couldn't reach this phone. Try turning notifications on again.", 5000);
    });
    const on = h("button", { class: "btn" }, s.on ? "Re-connect this phone" : "Turn on notifications");
    on.onclick = () => busy(on, async () => { await enablePush(); toast("Notifications on 🔔"); paint(); });
    mount(body,
      h("div", {}, s.on ? "🔔 On for this phone" : "🔕 Off for this phone"),
      h("div", { class: "muted small" }, s.ok
        ? "You'll get the daily LockIt alert, new photos, reactions and nudges."
        : s.why),
      s.ok ? on : null,
      s.on ? test : null,
    );
  }
  paint();
  return card;
}

function timingCard(ctx, couple) {
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const sel = (value, opts, fmt) => h("select", { class: "input" }, opts.map((o) => h("option", { value: o, selected: o === value }, fmt(o))));
  const start = sel(couple.window_start, hours, hourLabel);
  const end = sel(couple.window_end, hours.slice(1).concat(24), (x) => (x === 24 ? "Midnight" : hourLabel(x)));
  const mins = sel(couple.response_minutes, [2, 3, 5, 10, 15], (x) => `${x} minutes`);
  const save = h("button", { class: "btn small" }, "Save");
  save.onclick = () => busy(save, async () => {
    const patch = { window_start: +start.value, window_end: +end.value, response_minutes: +mins.value };
    if (patch.window_end - patch.window_start < 2) { toast("Give it at least a 2 hour window"); return; }
    const { error } = await sb.from("couples").update(patch).eq("id", couple.id);
    if (error) throw error;
    Object.assign(state.couple, patch);
    toast("Saved — applies from tomorrow's LockIt");
    ctx.rerender();
  });
  return h("div", { class: "card stack" },
    h("div", { class: "muted small" }, `A random time each day, in ${couple.tz} time. It prefers moments when you're both awake.`),
    h("div", { class: "row" },
      h("label", { class: "field", style: { flex: 1 } }, h("span", {}, "Earliest"), start),
      h("label", { class: "field", style: { flex: 1 } }, h("span", {}, "Latest"), end),
    ),
    h("label", { class: "field" }, h("span", {}, "Time to be “on time”"), mins),
    save,
  );
}

function widgetCard() {
  // Fetch the script up front: iPhone only allows copying straight from a tap, not after waiting on the network.
  let script = "";
  const copy = h("button", { class: "btn small", disabled: true }, "Copy widget script");
  const reset = h("button", { class: "link small" }, "Reset widget link");
  const load = async (rotate = false) => {
    copy.disabled = true;
    const { data: token, error } = await sb.rpc("my_widget_token", { rotate });
    if (error) { toast(error.message); return; }
    script = scriptableScript(`${cfg.supabaseUrl}/functions/v1/api/widget?token=${token}`);
    copy.disabled = false;
  };
  load();
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(script); toast("Copied! Paste it into a new Scriptable script."); }
    catch { toast("Couldn't copy — try again"); }
  };
  reset.onclick = async () => {
    if (!confirm("Make a new private widget link? Your current widget stops working until you paste the new script.")) return;
    await load(true);
    toast("New link made — tap Copy widget script");
  };
  return h("div", { class: "card stack" },
    h("div", {}, "Put their latest LockIt on your Home Screen:"),
    h("ol", { class: "small", style: { margin: 0, paddingLeft: "20px" } },
      h("li", {}, "Install the free app ", h("b", {}, "Scriptable"), " from the App Store."),
      h("li", {}, "Tap ", h("b", {}, "Copy widget script"), " below."),
      h("li", {}, "In Scriptable tap ", h("b", {}, "+"), ", paste, and name it ", h("b", {}, "LockIt"), "."),
      h("li", {}, "Long-press your Home Screen → ", h("b", {}, "Edit → Add Widget → Scriptable"), ", pick a size, then tap the widget and choose the LockIt script."),
    ),
    h("div", { class: "muted small" }, "It refreshes every 15 minutes or so (iPhone decides exactly when). The script holds a private link — don't share it."),
    h("div", { class: "row between" }, copy, reset),
  );
}

export function scriptableScript(url) {
  return `// LockIt widget — shows your person's latest LockIt.
// Keep this private: the link below is a key to your widget.
const API = ${JSON.stringify(url)};

const w = new ListWidget();
w.backgroundColor = new Color("#1d1420");
w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

function label(text, size, bold) {
  const t = w.addText(text);
  t.font = bold ? Font.boldSystemFont(size) : Font.mediumSystemFont(size);
  t.textColor = Color.white();
  t.shadowColor = new Color("#000000", 0.7);
  t.shadowRadius = 4;
  t.lineLimit = 1;
  return t;
}
function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + "m ago";
  const h = Math.round(m / 60);
  return h < 24 ? h + "h ago" : Math.round(h / 24) + "d ago";
}

try {
  const d = await new Request(API).loadJSON();
  if (d.error) throw new Error(d.error);
  if (d.url) {
    w.backgroundImage = await new Request(d.url).loadImage();
    w.addSpacer();
    label((d.name || "") + (d.on_time ? " ⚡" : ""), 15, true);
    label(ago(d.taken_at) + (d.caption ? " · " + d.caption : ""), 11, false);
  } else {
    w.addSpacer();
    label("💗", 28, true);
    label(d.name ? "No LockIt from " + d.name + " yet" : "Not paired yet", 12, false);
    w.addSpacer();
  }
} catch (e) {
  w.addSpacer();
  label("LockIt", 15, true);
  label("Couldn't load: " + e.message, 10, false);
  w.addSpacer();
}

if (config.runsInWidget) Script.setWidget(w);
else await w.presentLarge();
Script.complete();
`;
}

import { sb, state, cfg } from "../api.js";
import { h, busy, toast, isIOS, isStandalone, myTz } from "../ui.js";
import { route } from "../app.js";

export function renderSetupNeeded() {
  return h("div", { class: "onb" },
    h("div", { class: "hero" }, "🛠️"),
    h("h1", {}, "Almost there"),
    h("p", { class: "muted" }, "This copy of the app hasn't been connected to its database yet. Fill in config.js — the steps are in SETUP.md."),
  );
}

export function installHint() {
  if (!isIOS || isStandalone()) return null;
  return h("div", { class: "hint" },
    h("b", {}, "Install it like an app: "),
    "tap the Share button ", shareIcon(), " in Safari, then ", h("b", {}, "Add to Home Screen"),
    ". Open it from there so notifications work.",
  );
}

function shareIcon() {
  const s = h("span", { style: { display: "inline-block", width: "16px", height: "16px", verticalAlign: "-2px" } });
  s.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  return s;
}

export function renderAuth() {
  let mode = "up";
  const name = h("input", { class: "input", placeholder: "What should they call you?", autocomplete: "nickname" });
  const email = h("input", { class: "input", type: "email", placeholder: "Email", autocomplete: "email", autocapitalize: "off" });
  const pw = h("input", { class: "input", type: "password", placeholder: "Password (6+ characters)", autocomplete: "new-password" });
  const err = h("div", { class: "err" });
  const nameField = h("label", { class: "field" }, h("span", {}, "Your name"), name);
  const go = h("button", { class: "btn" }, "Create account");
  const switcher = h("p", { class: "small muted" });

  function paint() {
    nameField.style.display = mode === "up" ? "" : "none";
    go.textContent = mode === "up" ? "Create account" : "Sign in";
    pw.autocomplete = mode === "up" ? "new-password" : "current-password";
    switcher.replaceChildren(
      mode === "up" ? "Already have an account? " : "New here? ",
      h("button", { class: "link", onclick: () => { mode = mode === "up" ? "in" : "up"; err.textContent = ""; paint(); } },
        mode === "up" ? "Sign in" : "Create one"),
    );
  }
  paint();

  go.onclick = () => busy(go, async () => {
    err.textContent = "";
    const e = email.value.trim(), p = pw.value;
    if (!e || p.length < 6) { err.textContent = "Enter an email and a password of 6+ characters."; return; }
    if (mode === "up") {
      if (!name.value.trim()) { err.textContent = "Add your name so they know it's you 💗"; return; }
      const { data, error } = await sb.auth.signUp({ email: e, password: p, options: { data: { name: name.value.trim() } } });
      if (error) { err.textContent = error.message; return; }
      if (!data.session) {
        toast("Check your email to confirm, then sign in.", 5000);
        mode = "in"; paint();
      }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email: e, password: p });
      if (error) { err.textContent = error.message === "Invalid login credentials" ? "Wrong email or password" : error.message; }
    }
  });

  return h("div", { class: "onb" },
    h("img", { class: "onb-logo", src: "icons/logo.jpg", alt: "" }),
    h("h1", {}, cfg.appName || "Closer"),
    h("p", { class: "muted" }, "Little moments, wherever you both are."),
    installHint(),
    h("div", { class: "stack" },
      nameField,
      h("label", { class: "field" }, h("span", {}, "Email"), email),
      h("label", { class: "field" }, h("span", {}, "Password"), pw),
    ),
    err, go, switcher,
  );
}

export function renderPair() {
  const code = h("input", { class: "input code-input", maxlength: 6, placeholder: "ABC123", autocapitalize: "characters", autocomplete: "off" });
  const err = h("div", { class: "err" });
  const create = h("button", { class: "btn" }, "Create our space");
  const join = h("button", { class: "btn ghost" }, "Join with a code");

  create.onclick = () => busy(create, async () => {
    const { error } = await sb.rpc("create_couple", { home_tz: myTz() });
    if (error) { err.textContent = error.message; return; }
    await route();
  });
  join.onclick = () => busy(join, async () => {
    err.textContent = "";
    if (code.value.trim().length !== 6) { err.textContent = "Codes are 6 letters/numbers."; return; }
    const { error } = await sb.rpc("join_couple", { code: code.value.trim() });
    if (error) { err.textContent = error.message; return; }
    toast("You're paired 💞");
    await route();
  });

  return h("div", { class: "onb" },
    h("div", { class: "hero" }, "🔗"),
    h("h1", {}, `Hi ${state.me?.display_name || "there"}!`),
    h("p", { class: "muted" }, "One of you creates your shared space, the other joins with the code."),
    h("div", { class: "card stack" },
      h("h3", {}, "First one here?"),
      h("p", { class: "small muted", style: { textAlign: "left" } }, "You'll get a code to send them."),
      create,
    ),
    h("div", { class: "card stack" },
      h("h3", {}, "Got a code?"),
      code, join,
    ),
    err,
    h("button", { class: "link small", onclick: () => sb.auth.signOut() }, "Sign out"),
  );
}

/** Shown inside the app while only one of you has joined. */
export function inviteCard() {
  const c = state.couple;
  const share = h("button", { class: "btn" }, "Send the code");
  share.onclick = async () => {
    const text = `Join me on ${cfg.appName || "Closer"} 💗 Open ${location.origin + location.pathname} and use code ${c.invite_code}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); toast("Copied!"); }
    } catch { /* cancelled */ }
  };
  return h("div", { class: "card stack center" },
    h("h2", {}, "Invite your person"),
    h("p", { class: "muted small" }, "They make an account, tap “Join with a code” and type:"),
    h("div", { class: "big-code" }, c.invite_code),
    share,
  );
}

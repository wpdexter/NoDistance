import { postPhoto, livePrompt, todaysPrompt } from "../api.js";
import { h, mount, busy, toast } from "../ui.js";

const MAX_SIDE = 1280; // plenty for a phone screen, small enough for the widget to load fast

/**
 * Full-screen camera: take → preview → caption → send.
 * By default it posts a LockIt. Games can pass their own `send(blob, caption)` and a `banner` to show on top.
 */
export function openCamera({ onSent, send: sendPhoto, banner } = {}) {
  let facing = "user";
  let stream = null;
  let blob = null;
  let timer = null;
  const root = h("div", { class: "overlay-full" });
  const video = h("video", { autoplay: true, muted: true, playsinline: true, class: "mirror" });
  video.setAttribute("playsinline", "");
  const fileInput = h("input", { type: "file", accept: "image/*", capture: "user", style: { display: "none" } });
  fileInput.onchange = async () => {
    const f = fileInput.files?.[0];
    if (f) { blob = await downscale(f); showPreview(); }
  };

  const close = () => { stop(); clearInterval(timer); root.remove(); };

  function stop() { stream?.getTracks().forEach((t) => t.stop()); stream = null; }

  async function start() {
    stop();
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1920 } }, audio: false,
      });
      video.srcObject = stream;
      video.classList.toggle("mirror", facing === "user");
      await video.play().catch(() => {});
    } catch (e) {
      console.warn(e);
      toast("Camera blocked — using the photo picker instead");
      fileInput.click();
    }
  }

  function liveTimer() {
    if (banner) return h("div", { class: "cam-timer cam-banner" }, banner);
    const live = livePrompt();
    // Today's prompt ("something you ate"), once the LockIt has gone off.
    const theme = (live || todaysPrompt())?.theme;
    if (!live) return theme ? h("div", { class: "cam-timer cam-banner" }, `📸 ${theme}`) : null;
    const el = h("div", { class: "cam-timer" + (theme ? " cam-banner" : "") });
    const tick = () => {
      const s = Math.max(0, Math.ceil((live.endsAt - Date.now()) / 1000));
      const t = s > 0 ? `⚡ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "Late, still counts 💗";
      el.textContent = theme ? `${t} · ${theme}` : t;
    };
    tick();
    clearInterval(timer);
    timer = setInterval(tick, 500);
    return el;
  }

  function showCamera() {
    blob = null;
    mount(root,
      h("div", { class: "bar" },
        h("button", { class: "round", onclick: close }, "✕"),
        h("button", { class: "round", onclick: () => fileInput.click() }, "🖼"),
      ),
      h("div", { class: "cam-stage" }, video, liveTimer()),
      h("div", { class: "cam-controls" },
        h("span", { style: { width: "44px" } }),
        h("button", { class: "shutter", "aria-label": "Take photo", onclick: snap }),
        h("button", { class: "round", "aria-label": "Flip camera", onclick: () => { facing = facing === "user" ? "environment" : "user"; start(); } }, "🔄"),
      ),
      fileInput,
    );
    if (!stream) start();
  }

  async function snap() {
    if (!video.videoWidth) return;
    const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(video.videoWidth * scale);
    c.height = Math.round(video.videoHeight * scale);
    const g = c.getContext("2d");
    if (facing === "user") { g.translate(c.width, 0); g.scale(-1, 1); } // save it the way you saw it
    g.drawImage(video, 0, 0, c.width, c.height);
    blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
    showPreview();
  }

  function showPreview() {
    const url = URL.createObjectURL(blob);
    const caption = h("input", { class: "cap-input", placeholder: "Add a caption…", maxlength: 200, enterkeyhint: "send" });
    const send = h("button", { class: "btn", style: { width: "auto", padding: "14px 22px" } }, "Send 💌");
    send.onclick = () => busy(send, async () => {
      send.textContent = "Sending…";
      try {
        await (sendPhoto ? sendPhoto(blob, caption.value.trim()) : postPhoto(blob, caption.value.trim()));
        close();
        onSent?.();
      } finally { send.textContent = "Send 💌"; }
    });
    caption.addEventListener("keydown", (e) => { if (e.key === "Enter") send.click(); });
    mount(root,
      h("div", { class: "bar" },
        h("button", { class: "round", onclick: showCamera }, "↺"),
        h("span"),
      ),
      h("div", { class: "cam-stage" }, h("img", { src: url, alt: "" }), liveTimer()),
      h("div", { class: "cam-controls" }, caption, send),
    );
  }

  document.body.append(root);
  showCamera();
}

async function downscale(file) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
}

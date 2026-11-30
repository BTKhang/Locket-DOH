(function () {
  "use strict";

  const cfg = Object.assign(
    { apiBase: "", imageApi: "", caBase64: "", defaultDate: "2022-03-01", defaultVersion: "9692" },
    window.LG_CONFIG || {}
  );

  const $ = (s) => document.querySelector(s);
  const state = { token: null, dohUrl: null, username: "", ca: null, file: null, frame: "golden" };

  /* ------------------------------------------------------------ helpers */

  const esc = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function hint(el, msg, type) {
    el.textContent = msg || "";
    el.className = "hint" + (type ? " " + type : "");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function apiUrl(path) {
    return cfg.apiBase.replace(/\/+$/, "") + path;
  }
  function imgUrl(path) {
    return cfg.imageApi.replace(/\/+$/, "") + path;
  }

  /* ------------------------------------------------------------ step 1 */

  async function register(username, date, version) {
    const res = await fetch(apiUrl("/api/register"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, date, version }),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  async function fetchCA() {
    if (cfg.caBase64) return cfg.caBase64.replace(/\s+/g, "");
    const res = await fetch(apiUrl("/api/ca"));
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = await res.json();
    if (!j.base64) throw new Error("CA rỗng");
    return j.base64;
  }

  $("#btnGenerate").addEventListener("click", async function () {
    const btn = this;
    const hintEl = $("#genHint");

    const username = $("#username").value.trim();
    if (!username) {
      hint(hintEl, "Nhập username Locket trước đã.", "err");
      $("#username").focus();
      return;
    }
    if (!/^[a-zA-Z0-9._]{2,32}$/.test(username)) {
      hint(hintEl, "Username chỉ gồm chữ, số, dấu . hoặc _ (2–32 ký tự).", "err");
      return;
    }

    btn.disabled = true;
    hint(hintEl, "Đang tạo profile…");

    try {
      const date = $("#regdate").value || cfg.defaultDate;
      const version = $("#appver").value.trim() || cfg.defaultVersion;

      const reg = await register(username, date, version);
      const ca = await fetchCA();

      state.token = reg.token;
      state.dohUrl = reg.dohUrl;
      state.username = username;
      state.ca = ca;

      $("#dohUrl").textContent = reg.dohUrl;
      $("#dohBox").hidden = false;

      $("#btnProfile").disabled = false;
      $("#btnCA").disabled = false;
      $("#step2").classList.remove("is-locked");

      hint(hintEl, "Xong. Kéo xuống bước 2 để tải.", "ok");
    } catch (e) {
      hint(hintEl, "Không kết nối được server. Kiểm tra config.js (apiBase).", "err");
    } finally {
      btn.disabled = false;
    }
  });

  /* ------------------------------------------------------------ step 2 */

  $("#btnProfile").addEventListener("click", function () {
    if (!state.dohUrl || !state.ca) return;
    if (!window.LGProfile) {
      hint($("#genHint"), "Thiếu profile.js", "err");
      return;
    }
    const xml = window.LGProfile.buildMobileconfig({
      username: state.username,
      dohUrl: state.dohUrl,
      caBase64: state.ca,
    });
    downloadBlob(
      new Blob([xml], { type: "application/x-apple-aspen-config" }),
      "locket-gold.mobileconfig"
    );
  });

  $("#btnCA").addEventListener("click", function () {
    if (!state.ca) return;
    const bin = atob(state.ca);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    downloadBlob(new Blob([bytes], { type: "application/x-x509-ca-cert" }), "rootCA.cer");
  });

  /* ------------------------------------------------------------ step 3 */

  const FALLBACK_FRAMES = [
    { id: "golden", name: "Golden", accent: "#f5b942" },
    { id: "neon", name: "Neon", accent: "#b445f0" },
    { id: "retro", name: "Retro", accent: "#e07a5f" },
    { id: "anime", name: "Anime", accent: "#5fa8f0" },
    { id: "film", name: "Film", accent: "#d9a06b" },
    { id: "dreamy", name: "Dreamy", accent: "#e8b8d0" },
  ];

  let frames = FALLBACK_FRAMES;

  function renderFrames() {
    const box = $("#frameList");
    box.innerHTML = "";
    frames.forEach((f) => {
      const el = document.createElement("div");
      el.className = "frame" + (f.id === state.frame ? " sel" : "");
      el.dataset.id = f.id;
      el.innerHTML =
        '<span class="fdot" style="background:' + (f.accent || "#f5b942") + '"></span>' +
        '<span class="fname">' + esc(f.name) + "</span>";
      el.addEventListener("click", () => {
        state.frame = f.id;
        document.querySelectorAll(".frame").forEach((n) => n.classList.remove("sel"));
        el.classList.add("sel");
      });
      box.appendChild(el);
    });
  }

  (async function loadFrames() {
    try {
      const res = await fetch(imgUrl("/frames"));
      if (!res.ok) throw new Error();
      const j = await res.json();
      if (j.frames && j.frames.length) frames = j.frames;
    } catch (e) {
      /* dùng fallback */
    }
    renderFrames();
  })();

  $("#dropzone").addEventListener("click", () => $("#fileInput").click());

  $("#fileInput").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) {
      hint($("#editHint"), "Ảnh tối đa 4MB.", "err");
      return;
    }
    state.file = f;
    $("#dropzone").querySelector(".dz-text").textContent = f.name;
    $("#btnEdit").disabled = false;
    hint($("#editHint"), "");
  });

  /* Thu nhỏ ảnh về 512px vuông để model chạy nhanh */
  function toSquareBlob(file, size) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(img.width, img.height);
        const sx = (img.width - s) / 2;
        const sy = (img.height - s) / 2;
        const c = document.createElement("canvas");
        c.width = c.height = size;
        c.getContext("2d").drawImage(img, sx, sy, s, s, 0, 0, size, size);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error("canvas"))), "image/jpeg", 0.92);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error("decode"));
      img.src = URL.createObjectURL(file);
    });
  }

  async function addFrameOverlay(blob, accent, label) {
    const img = await createImageBitmap(blob);
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);

    const pad = Math.round(c.width * 0.028);
    const lw = Math.max(4, Math.round(c.width * 0.009));
    const g = ctx.createLinearGradient(0, 0, c.width, c.height);
    g.addColorStop(0, accent);
    g.addColorStop(0.5, "#ffe6a8");
    g.addColorStop(1, accent);

    ctx.lineWidth = lw;
    ctx.strokeStyle = g;
    ctx.globalAlpha = 0.95;
    ctx.strokeRect(pad, pad, c.width - pad * 2, c.height - pad * 2);

    const fs = Math.round(c.width * 0.038);
    ctx.globalAlpha = 1;
    ctx.font = "600 " + fs + "px -apple-system, system-ui, sans-serif";
    const text = String(label || "Locket Gold").toUpperCase();
    const tw = ctx.measureText(text).width;
    const bx = pad + lw + 12;
    const by = c.height - pad - lw - 12 - fs * 1.5;

    ctx.fillStyle = "rgba(0,0,0,.45)";
    ctx.beginPath();
    const r = fs * 0.6;
    const bw = tw + fs * 1.2;
    const bh = fs * 1.5;
    if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, r);
    else ctx.rect(bx, by, bw, bh);
    ctx.fill();

    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    ctx.fillText(text, bx + fs * 0.6, by + bh / 2);

    return new Promise((res) => c.toBlob((b) => res(b), "image/png"));
  }

  $("#btnEdit").addEventListener("click", async function () {
    if (!state.file) return;
    const btn = this;
    const hintEl = $("#editHint");

    btn.disabled = true;
    hint(hintEl, "AI đang xử lý, ~5–15 giây…");

    try {
      const small = await toSquareBlob(state.file, 512);
      const fd = new FormData();
      fd.append("image", small, "in.jpg");
      fd.append("frame", state.frame);
      const extra = $("#extraPrompt").value.trim();
      if (extra) fd.append("prompt", extra);

      const res = await fetch(imgUrl("/edit"), { method: "POST", body: fd });
      if (!res.ok) throw new Error("HTTP " + res.status);

      const outBlob = await res.blob();
      const meta = frames.find((f) => f.id === state.frame) || frames[0];
      const finalBlob = await addFrameOverlay(outBlob, meta.accent || "#f5b942", meta.name);

      const url = URL.createObjectURL(finalBlob);
      $("#previewImg").src = url;
      const dl = $("#btnDownload");
      dl.href = url;
      dl.download = "locket-" + state.frame + ".png";
      $("#preview").hidden = false;

      hint(hintEl, "Xong. Chạm “Tải ảnh về”.", "ok");
      $("#preview").scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (e) {
      hint(hintEl, "AI đang bận, thử lại sau ít giây.", "err");
    } finally {
      btn.disabled = false;
    }
  });
})();

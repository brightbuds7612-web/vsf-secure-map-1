/* Vishwas Sandalwood Farms: entry gate (secure server edition).
   Dark room → switch → the camera dives into the computer → terminal:
     Sign in (password → authenticator code) · New here (licence code → generated username + password)
     · first-time Set up (developer) · Forgot password (authenticator) · forced password change.
   Every check happens on the server; this file only draws the screens. */
(function () {
  "use strict";
  window.VSF_LOCKED = true;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
               set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} } };
  const deviceId = (() => { let d = ls.get("vsf.device", null); if (!d) { const a = new Uint8Array(16); crypto.getRandomValues(a); d = [...a].map(x => x.toString(16).padStart(2, "0")).join(""); ls.set("vsf.device", d); } return d; })();

  // ---------- server API ----------
  async function call(method, url, body) {
    const r = await fetch(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-VSF": "1" }, body: body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch (_) {}
    if (!r.ok) throw Object.assign(new Error(j.error || "Something went wrong."), { status: r.status, data: j });
    return j;
  }
  const api = { get: u => call("GET", u), post: (u, b) => call("POST", u, b || {}) };
  window.VSF_API_CALL = call;

  function publishSession(me) {
    const u = me.user, r = u.role;
    window.VSF_SESSION = { username: u.username, name: u.first || u.username, role: r, roleLabel: u.roleLabel, company: me.company, statuses: me.statuses, policy: me.policy,
      dev: r === "superadmin", admin: r === "superadmin" || r === "admin", editor: ["superadmin", "admin", "editor", "sales"].includes(r), canSeeMoney: !["viewer", "sales"].includes(r), uid: u.id };
  }

  // ======================= sound =======================
  const Sfx = {
    ctx: null, master: null, hum: null, muted: ls.get("vsf.mute", false),
    ensure() { if (this.ctx) return; try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); this.master = this.ctx.createGain(); this.master.gain.value = this.muted ? 0 : .9; this.master.connect(this.ctx.destination); } catch (_) {} },
    noise(dur) { const c = this.ctx, b = c.createBuffer(1, c.sampleRate * dur, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; const s = c.createBufferSource(); s.buffer = b; return s; },
    env(node, t, a, peak, dec) { const g = this.ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + dec); node.connect(g); g.connect(this.master); return g; },
    click() { if (!this.ctx) return; const t = this.ctx.currentTime; const n = this.noise(.08), f = this.ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 2600; f.Q.value = .8; n.connect(f); this.env(f, t, .002, .9, .05); n.start(t);
      const o = this.ctx.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(60, t + .08); this.env(o, t, .002, .5, .09); o.start(t); o.stop(t + .15); },
    power() { if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
      const o = c.createOscillator(); o.type = "sawtooth"; o.frequency.setValueAtTime(38, t); o.frequency.exponentialRampToValueAtTime(110, t + 1.2);
      const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(120, t); lp.frequency.linearRampToValueAtTime(900, t + 1); o.connect(lp); this.env(lp, t, .25, .5, 1.6); o.start(t); o.stop(t + 2);
      const n = this.noise(1.4), hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 6000; n.connect(hp); this.env(hp, t + .15, .3, .05, 1); n.start(t + .15);
      [0.35, 0.62, 0.8].forEach(d => { const k = this.noise(.03), bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1800; k.connect(bp); this.env(bp, t + d, .001, .35, .03); k.start(t + d); });
      this.startHum(t + .6); },
    startHum(t) { if (this.hum || !this.ctx) return; const c = this.ctx, g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.06, t + 1.5); g.connect(this.master);
      const o = c.createOscillator(); o.frequency.value = 50; const o2 = c.createOscillator(); o2.frequency.value = 100; const og = c.createGain(); og.gain.value = .5; o.connect(g); o2.connect(og); og.connect(g);
      const n = this.noise(2); n.loop = true; const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500; const ng = c.createGain(); ng.gain.value = 1.6; n.connect(lp); lp.connect(ng); ng.connect(g);
      o.start(t); o2.start(t); n.start(t); this.hum = { g, nodes: [o, o2, n] }; },
    stopHum() { if (!this.hum) return; const t = this.ctx.currentTime; this.hum.g.gain.linearRampToValueAtTime(0, t + .8); const h = this.hum; setTimeout(() => h.nodes.forEach(n => { try { n.stop(); } catch (_) {} }), 1000); this.hum = null; },
    key() { if (!this.ctx) return; const t = this.ctx.currentTime, n = this.noise(.02), f = this.ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 3000 + Math.random() * 2000; n.connect(f); this.env(f, t, .001, .18, .02); n.start(t); },
    tone(freqs, gap = .11, type = "sine", vol = .22) { if (!this.ctx) return; const t = this.ctx.currentTime; freqs.forEach((fq, i) => { const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = fq; this.env(o, t + i * gap, .01, vol, .35); o.start(t + i * gap); o.stop(t + i * gap + .5); }); },
    ok() { this.tone([660, 880, 1320]); }, bad() { this.tone([180, 140], .14, "square", .12); }, ping() { this.tone([988, 1319], .09, "triangle", .2); },
    setMuted(m) { this.muted = m; ls.set("vsf.mute", m); if (this.master) this.master.gain.value = m ? 0 : .9; },
  };
  window.VSF_SFX = Sfx;

  // ======================= DOM =======================
  const gate = document.createElement("div"); gate.id = "gate"; gate.hidden = true;
  gate.innerHTML = `<canvas id="gCanvas" aria-hidden="true"></canvas>
    <button id="gSwitch" type="button" aria-label="Turn on the switch"></button>
    <div id="gHint">Switch on</div>
    <button id="gSound" type="button" aria-pressed="false">SOUND ON</button>
    <div id="term" role="dialog" aria-label="Secure access terminal"><div class="t-box" id="tBox"></div></div>`;
  document.body.prepend(gate);
  const cv = gate.querySelector("#gCanvas"), ctx = cv.getContext("2d");
  const sw = gate.querySelector("#gSwitch"), hint = gate.querySelector("#gHint"), term = gate.querySelector("#term"), box = gate.querySelector("#tBox");
  const sndBtn = gate.querySelector("#gSound");
  const paintSnd = () => { sndBtn.textContent = Sfx.muted ? "SOUND OFF" : "SOUND ON"; sndBtn.setAttribute("aria-pressed", String(!Sfx.muted)); };
  paintSnd(); sndBtn.onclick = () => { Sfx.ensure(); Sfx.setMuted(!Sfx.muted); paintSnd(); };

  // ======================= the room (virtual 1600 × 1000, drawn live) =======================
  const VW = 1600, VH = 1000, SCR = { x: 560, y: 250, w: 480, h: 300 }, SWV = { x: 1112, y: 468 };
  let W = 0, H = 0, DPR = 1, S0 = 1, cam = { x: 800, y: 500, z: 1 }, camFrom = null, camTo = null, camT0 = 0, camDur = 1;
  let power = 0, powerT0 = 0, running = false, phase = "dark", concrete = null, codeLines = [], drops = [], bootT0 = 0;
  const BOOT = ["VSF OPS TERMINAL 2.6", "> mounting land registry ......... ok", "> survey layers 74 · 75 · 78 · 79 ok", "> plot index 296 records ........ ok", "> secure channel ................ ok", "> awaiting operator identity_"];
  function makeConcrete() {
    const c = document.createElement("canvas"); c.width = 800; c.height = 500; const g = c.getContext("2d");
    g.fillStyle = "#0b1015"; g.fillRect(0, 0, 800, 500);
    [[16, .5], [64, .35], [200, .25]].forEach(([n, a]) => {
      const s = document.createElement("canvas"); s.width = n; s.height = Math.round(n * .625); const sg = s.getContext("2d"), im = sg.createImageData(s.width, s.height);
      for (let i = 0; i < im.data.length; i += 4) { const v = 10 + Math.random() * 30; im.data[i] = v; im.data[i + 1] = v * 1.08; im.data[i + 2] = v * 1.18; im.data[i + 3] = 255; }
      sg.putImageData(im, 0, 0); g.globalAlpha = a; g.imageSmoothingEnabled = true; g.drawImage(s, 0, 0, 800, 500);
    });
    g.globalAlpha = 1; return c;
  }
  function initRoom() {
    concrete = makeConcrete();
    const tokens = ["const", "plot", "survey", "=>", "await", "sync", "ledger", "if", "return", "map", "hash", "0x7f", "layer", "verify", "block", "{", "}", "();", "owner", "status"];
    codeLines = Array.from({ length: 60 }, () => " ".repeat((Math.random() * 4 | 0) * 2) + Array.from({ length: 3 + (Math.random() * 6 | 0) }, () => tokens[Math.random() * tokens.length | 0]).join(" "));
    drops = Array.from({ length: 70 }, () => ({ x: 1180 + Math.random() * 320, y: 120 + Math.random() * 400, v: 260 + Math.random() * 260, l: 8 + Math.random() * 14 }));
  }
  function resize() {
    DPR = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR;
    S0 = Math.max(W / VW, H / VH); placeSwitch(false);
  }
  const toScr = (vx, vy) => ({ x: (vx - cam.x) * S0 * cam.z + W / 2, y: (vy - cam.y) * S0 * cam.z + H / 2 });
  function placeSwitch(animate) {
    if (phase === "dark") { sw.style.transform = ""; return; }
    const p = toScr(SWV.x, SWV.y), sc = (30 * S0 * cam.z) / 58;
    sw.style.transition = animate ? "" : "none";
    sw.style.transform = `translate(${p.x - W / 2}px, ${p.y - H / 2}px) scale(${sc})`;
  }
  function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function drawRoom(t) {
    const g = ctx; g.setTransform(DPR, 0, 0, DPR, 0, 0); g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
    if (power <= 0) return;
    const k = S0 * cam.z; g.setTransform(DPR * k, 0, 0, DPR * k, DPR * (W / 2 - cam.x * k), DPR * (H / 2 - cam.y * k));
    const glow = power * (0.92 + 0.08 * Math.sin(t * 7.3) * Math.sin(t * 2.1));
    // wall
    g.drawImage(concrete, 0, 0, VW, VH);
    let rg = g.createRadialGradient(800, 400, 40, 800, 430, 820); rg.addColorStop(0, `rgba(56,189,248,${.30 * glow})`); rg.addColorStop(.45, `rgba(20,120,170,${.12 * glow})`); rg.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = rg; g.fillRect(0, 0, VW, VH);
    // blueprint print of the farm on the wall (the real layout)
    g.save(); g.translate(318, 150); g.fillStyle = "#06121c"; g.fillRect(0, 0, 210, 150); g.strokeStyle = "rgba(160,190,200,.35)"; g.lineWidth = 3; g.strokeRect(0, 0, 210, 150);
    if (window.VSF_MAP && window.Path2D) { try { if (!drawRoom._bp) { const L = VSF_MAP.lines; drawRoom._bp = new Path2D((L.boundary || "") + (L.road || "") + (L.survey || "")); }
      g.save(); g.beginPath(); g.rect(6, 6, 198, 138); g.clip(); g.translate(-8, -3); g.scale(.27, .27); g.strokeStyle = `rgba(125,211,252,${.55 * glow})`; g.lineWidth = 2.2; g.stroke(drawRoom._bp); g.restore(); } catch (_) {} }
    g.restore();
    // window with blinds, night rain, sodium street light
    g.save(); rr(g, 1180, 120, 320, 400, 4); g.clip();
    let wg = g.createLinearGradient(0, 120, 0, 520); wg.addColorStop(0, "#0a1626"); wg.addColorStop(1, "#1c1408"); g.fillStyle = wg; g.fillRect(1180, 120, 320, 400);
    g.fillStyle = "rgba(255,170,80,.25)"; g.beginPath(); g.arc(1430, 470, 90, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(180,210,230,.35)"; g.lineWidth = 1.2; drops.forEach(d => { d.y += d.v / 60; if (d.y > 530) { d.y = 110; d.x = 1180 + Math.random() * 320; } g.beginPath(); g.moveTo(d.x, d.y); g.lineTo(d.x - 2, d.y + d.l); g.stroke(); });
    for (let y = 126; y < 520; y += 22) { g.fillStyle = "rgba(14,18,22,.92)"; g.fillRect(1180, y, 320, 13); g.fillStyle = "rgba(255,180,100,.10)"; g.fillRect(1180, y + 13, 320, 1); }
    g.restore(); g.strokeStyle = "#1d252d"; g.lineWidth = 10; g.strokeRect(1175, 115, 330, 410);
    // street-light slats spilling on the wall
    g.save(); g.globalCompositeOperation = "lighter"; for (let i = 0; i < 9; i++) { g.fillStyle = "rgba(255,160,70,.025)"; g.beginPath(); g.moveTo(1180, 140 + i * 44); g.lineTo(1180, 152 + i * 44); g.lineTo(980, 230 + i * 60); g.lineTo(980, 214 + i * 60); g.fill(); } g.restore();
    // server rack with blinking LEDs
    let rk = g.createLinearGradient(60, 0, 300, 0); rk.addColorStop(0, "#07090c"); rk.addColorStop(.7, "#11161c"); rk.addColorStop(1, "#0a0d11"); g.fillStyle = rk; g.fillRect(60, 140, 240, 760);
    g.strokeStyle = "#1b232c"; g.lineWidth = 2; g.strokeRect(60, 140, 240, 760);
    for (let u = 0; u < 12; u++) { const y = 165 + u * 58; g.fillStyle = "#0d1217"; g.fillRect(76, y, 208, 44); g.fillStyle = "#151c23"; for (let s = 0; s < 14; s++) g.fillRect(150 + s * 9, y + 10, 5, 24);
      for (let l = 0; l < 4; l++) { const on = Math.sin(t * (3 + l * 1.7 + u * .37) + u * 2.1 + l) > .1; g.fillStyle = on ? ["#22c55e", "#22c55e", "#38bdf8", "#f59e0b"][l] : "#0f2a1a"; g.beginPath(); g.arc(90 + l * 12, y + 22, 3, 0, Math.PI * 2); g.fill();
        if (on) { g.fillStyle = "rgba(34,197,94,.12)"; g.beginPath(); g.arc(90 + l * 12, y + 22, 9, 0, Math.PI * 2); g.fill(); } } }
    // light switch plate on the wall
    g.fillStyle = "#cfcdc6"; rr(g, SWV.x - 15, SWV.y - 23, 30, 46, 4); g.fill(); g.fillStyle = "#efeee9"; rr(g, SWV.x - 5, SWV.y - 13, 10, 24, 2); g.fill();
    // floor + cables
    let fl = g.createLinearGradient(0, 830, 0, 1000); fl.addColorStop(0, "#07090b"); fl.addColorStop(1, "#020304"); g.fillStyle = fl; g.fillRect(0, 830, VW, 170);
    g.strokeStyle = "#05070a"; g.lineWidth = 5; [[700, 610, 650, 900, 400, 940], [860, 610, 900, 880, 1200, 960], [780, 612, 760, 860, 300, 870]].forEach(([a, b, c, d, e, f]) => { g.beginPath(); g.moveTo(a, b); g.quadraticCurveTo(c, d, e, f); g.stroke(); });
    // desk
    let dk = g.createLinearGradient(0, 600, 0, 800); dk.addColorStop(0, "#1f1610"); dk.addColorStop(1, "#2e2117"); g.fillStyle = dk;
    g.beginPath(); g.moveTo(300, 600); g.lineTo(1300, 600); g.lineTo(1420, 800); g.lineTo(180, 800); g.closePath(); g.fill();
    g.save(); g.clip(); g.strokeStyle = "rgba(0,0,0,.18)"; g.lineWidth = 1.2; for (let i = 0; i < 26; i++) { g.beginPath(); g.moveTo(180 + i * 50, 800); g.quadraticCurveTo(250 + i * 44, 700, 300 + i * 39, 600); g.stroke(); }
    let refl = g.createRadialGradient(800, 610, 10, 800, 640, 380); refl.addColorStop(0, `rgba(94,234,212,${.32 * glow})`); refl.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = refl; g.fillRect(180, 600, 1240, 200); g.restore();
    g.fillStyle = "#130d08"; g.fillRect(180, 800, 1240, 30); g.fillStyle = "rgba(94,234,212,.12)"; g.fillRect(180, 800, 1240, 2);
    g.fillStyle = "#0a0705"; g.fillRect(210, 830, 34, 170); g.fillRect(1356, 830, 34, 170);
    // second monitor (left, angled) with scrolling code
    g.save(); g.fillStyle = "#06080a"; g.beginPath(); g.moveTo(330, 330); g.lineTo(528, 312); g.lineTo(528, 528); g.lineTo(330, 520); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(342, 342); g.lineTo(516, 326); g.lineTo(516, 514); g.lineTo(342, 506); g.closePath(); g.clip();
    g.fillStyle = `rgba(3,22,18,${power})`; g.fillRect(330, 310, 200, 220); g.font = "9px monospace"; g.fillStyle = `rgba(74,222,128,${.75 * power})`;
    const off = (t * 22) % 11, base = Math.floor(t * 2);
    for (let i = 0; i < 20; i++) { const ln = codeLines[(i + base) % codeLines.length]; g.fillText(ln, 348, 350 - (348 - 342) + i * 11 - off - (i * 11) * .0); }
    g.restore();
    g.fillStyle = "#07090b"; g.fillRect(420, 528, 16, 70); g.beginPath(); g.ellipse(428, 604, 52, 8, 0, 0, Math.PI * 2); g.fill();
    // main monitor
    g.fillStyle = "#050607"; rr(g, SCR.x - 16, SCR.y - 16, SCR.w + 32, SCR.h + 38, 10); g.fill();
    g.fillStyle = "#0b0e11"; g.fillRect(SCR.x - 16, SCR.y + SCR.h + 6, SCR.w + 32, 16);
    g.fillStyle = "rgba(94,234,212,.5)"; g.beginPath(); g.arc(800, SCR.y + SCR.h + 14, 2, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#08090b"; g.fillRect(782, 572, 36, 44); g.beginPath(); g.ellipse(800, 618, 96, 12, 0, 0, Math.PI * 2); g.fill();
    drawScreen(g, t, glow);
    // keyboard with soft RGB underglow
    g.save(); g.shadowColor = `rgba(56,189,248,${.5 * power})`; g.shadowBlur = 24; g.fillStyle = "#0b0d10";
    g.beginPath(); g.moveTo(622, 650); g.lineTo(978, 650); g.lineTo(1002, 706); g.lineTo(598, 706); g.closePath(); g.fill(); g.restore();
    for (let r = 0; r < 5; r++) for (let c = 0; c < 15; c++) { const y = 655 + r * 10, sh = (r / 5) * 22; const x = 628 - sh + c * ((344 + sh * 2) / 15);
      g.fillStyle = `rgba(${40 + c * 8},${120 + r * 20},${220 - c * 6},${.10 + .12 * power})`; g.fillRect(x, y, (344 + sh * 2) / 15 - 3, 7); }
    g.fillStyle = "#0b0d10"; g.beginPath(); g.ellipse(1062, 692, 16, 24, 0, 0, Math.PI * 2); g.fill(); g.fillStyle = `rgba(56,189,248,${.4 * power})`; g.fillRect(1060, 676, 4, 7);
    // coffee mug + steam
    g.fillStyle = "#1a1d21"; rr(g, 1110, 628, 46, 56, 6); g.fill(); g.strokeStyle = "#1a1d21"; g.lineWidth = 7; g.beginPath(); g.arc(1160, 654, 11, -1.2, 1.2); g.stroke();
    g.fillStyle = "rgba(255,255,255,.06)"; g.fillRect(1116, 634, 6, 44);
    g.strokeStyle = "rgba(220,230,240,.10)"; g.lineWidth = 4; for (let s = 0; s < 3; s++) { g.beginPath(); for (let y = 0; y < 70; y += 5) { const x = 1124 + s * 9 + Math.sin(y * .09 + t * 1.6 + s) * 6; y ? g.lineTo(x, 620 - y) : g.moveTo(x, 620); } g.stroke(); }
    // foreground chair silhouette
    g.fillStyle = "#020304"; g.beginPath(); g.moveTo(640, 1000); g.quadraticCurveTo(630, 880, 690, 860); g.lineTo(910, 860); g.quadraticCurveTo(970, 880, 960, 1000); g.closePath(); g.fill();
    // atmosphere: dust in the monitor light + vignette
    g.save(); g.globalCompositeOperation = "lighter"; for (let i = 0; i < 40; i++) { const x = 560 + ((i * 97 + t * 8 * (1 + i % 3)) % 480), y = 250 + ((i * 53 + t * 5) % 420); g.fillStyle = `rgba(150,220,255,${.05 * power})`; g.beginPath(); g.arc(x, y, 1.3, 0, Math.PI * 2); g.fill(); } g.restore();
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    const vg = g.createRadialGradient(W / 2, H * .45, Math.min(W, H) * .2, W / 2, H * .5, Math.max(W, H) * .8); vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.78)"); g.fillStyle = vg; g.fillRect(0, 0, W, H);
    if (power < 1) { g.fillStyle = `rgba(0,0,0,${1 - power})`; g.fillRect(0, 0, W, H); }
  }
  function drawScreen(g, t, glow) {
    const { x, y, w, h } = SCR; const on = Math.min(1, Math.max(0, (t - powerT0 - .9) / .35));
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = "#020608"; g.fillRect(x, y, w, h);
    if (on > 0) {
      const bh = h * on; let sg = g.createLinearGradient(0, y, 0, y + h); sg.addColorStop(0, "#03202a"); sg.addColorStop(1, "#021219"); g.fillStyle = sg; g.fillRect(x, y + h / 2 - bh / 2, w, bh);
      if (on < 1) { g.fillStyle = "rgba(220,255,255,.9)"; g.fillRect(x, y + h / 2 - 1.5, w, 3); }
      else {
        const el = t - bootT0; g.font = "600 15px monospace"; g.fillStyle = "#e6fffb"; g.fillText("VISHWAS SANDALWOOD FARMS", x + 26, y + 40);
        g.font = "11.5px monospace"; let shown = 0;
        BOOT.forEach((ln, i) => { const st = i * .45; if (el < st) return; const n = Math.min(ln.length, Math.floor((el - st) * 46)); g.fillStyle = i === 0 ? "#5eead4" : ln.includes("ok") && n === ln.length ? "#86efac" : "#7dd3c0"; g.fillText(ln.slice(0, n), x + 26, y + 74 + i * 22); shown = i; });
        if (Math.sin(t * 8) > 0) { g.fillStyle = "#5eead4"; g.fillRect(x + 26, y + 74 + (shown + 1) * 22 - 10, 8, 13); }
        g.fillStyle = "rgba(94,234,212,.35)"; g.fillRect(x + 26, y + h - 34, (w - 52) * Math.min(1, el / 3), 4);
      }
      g.fillStyle = "rgba(255,255,255,.03)"; for (let yy = y; yy < y + h; yy += 3) g.fillRect(x, yy, w, 1);
      let gl = g.createLinearGradient(x, y, x + w, y + h); gl.addColorStop(0, "rgba(255,255,255,.06)"); gl.addColorStop(.4, "rgba(255,255,255,0)"); g.fillStyle = gl; g.fillRect(x, y, w, h);
    }
    g.restore();
  }
  function loop() {
    if (!running) return; const t = performance.now() / 1000;
    if (camTo) { const k = Math.min(1, (t - camT0) / camDur), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      cam = { x: camFrom.x + (camTo.x - camFrom.x) * e, y: camFrom.y + (camTo.y - camFrom.y) * e, z: camFrom.z + (camTo.z - camFrom.z) * e }; if (k >= 1) camTo = null; }
    if (phase !== "dark" && powerT0) { const p = (t - powerT0); power = p < .25 ? .35 : p < .32 ? .05 : p < .5 ? .6 : p < .56 ? .15 : Math.min(1, .6 + (p - .56) * .9); }
    drawRoom(t); if (phase === "room") placeSwitch(false);
    requestAnimationFrame(loop);
  }
  function flyCam(to, dur) { camFrom = { ...cam }; camTo = to; camT0 = performance.now() / 1000; camDur = dur; }

  // ======================= sequence =======================
  function powerOn() {
    if (phase !== "dark") return;
    Sfx.ensure(); Sfx.click(); sw.classList.add("on"); hint.style.opacity = 0;
    phase = "room"; placeSwitch(true);
    setTimeout(() => { Sfx.power(); powerT0 = performance.now() / 1000; bootT0 = powerT0 + 1.3; }, 350);
    const zoomAt = reduce ? 600 : 5200;
    setTimeout(() => { sw.style.transition = "opacity .5s"; sw.style.opacity = 0; flyCam({ x: SCR.x + SCR.w / 2, y: SCR.y + SCR.h / 2, z: Math.max(W / (SCR.w * S0), H / (SCR.h * S0)) * 1.06 }, reduce ? .2 : 2.1); }, zoomAt);
    setTimeout(() => { phase = "term"; term.classList.add("on"); showMenu(true); }, zoomAt + (reduce ? 300 : 1900));
    setTimeout(() => { running = false; cv.style.opacity = 0; }, zoomAt + 2900);
  }
  sw.addEventListener("click", powerOn);
  addEventListener("keydown", e => { if (!gate.hidden && phase === "dark" && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); powerOn(); } });
  addEventListener("resize", () => { if (!gate.hidden) resize(); });

  // ======================= terminal views =======================
  const top = label => `<div class="t-top"><span>VSF · ${esc(label)}</span><span>SECURE</span></div>`;
  async function typeLog(el, lines, speed = 14) {
    for (const ln of lines) { const div = document.createElement("div"); el.append(div); for (let i = 0; i <= ln.length + 1; i += 2) { div.textContent = ln.slice(0, i); if (i % 6 === 0) Sfx.key(); await new Promise(r => setTimeout(r, reduce ? 0 : speed)); } div.textContent = ln; }
  }
  box.addEventListener("click", async e => {
    const b = e.target.closest("[data-copy]"); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = "Copied"; Sfx.ping(); }
    catch (_) { const t = b.closest(".t-cred")?.querySelector("output"); if (t) { const r = document.createRange(); r.selectNodeContents(t); getSelection().removeAllRanges(); getSelection().addRange(r); } b.textContent = "Selected"; }
    setTimeout(() => { if (b.isConnected) b.textContent = "Copy"; }, 1800);
  });
  const view = (html, focusSel) => { box.innerHTML = html; const f = focusSel && box.querySelector(focusSel); if (f) setTimeout(() => f.focus(), 30); };
  const deny = (el, msg) => { el.textContent = msg; Sfx.bad(); };
  const busy = (form, on) => form.querySelectorAll("button").forEach(b => b.disabled = on);
  const tabs = active => `<div class="t-tabs" role="tablist"><button role="tab" aria-selected="${active === "login"}" data-tab="login">Sign in</button><button role="tab" aria-selected="${active === "new"}" data-tab="new">New here</button></div>`;
  const foot = () => `<div class="t-foot"><span>Vishwas Sandalwood Farms · Digital Map</span><span>Protected by two-factor sign-in</span></div>`;
  const head = sub => `${top("secure access")}<h1 class="t-title">Vishwas Sandalwood Farms</h1><p class="t-sub">${sub}</p>`;
  const PW_HINT = "At least 10 characters, with letters and numbers.";
  function wireTabs() { box.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { Sfx.key(); b.dataset.tab === "login" ? showLogin() : showJoin(); }); }
  async function submit(form, errEl, fn) {
    form.onsubmit = async e => { e.preventDefault(); errEl.textContent = "Checking…"; busy(form, true); try { await fn(); } catch (x) { deny(errEl, x.message); } finally { if (form.isConnected) busy(form, false); } };
  }
  function route(r) {                      // where to go after a server answer
    if (r.stage === "totp") return showTotp();
    if (r.stage === "enroll") return showEnroll();
    if (r.mustChange) return showChange(true);
    return enter();
  }

  async function showMenu(first) {
    if (first) {
      view(`${head("Digital land map · secure entry")}<div class="t-log" id="tLog"></div>`);
      await typeLog(box.querySelector("#tLog"), ["> secure channel ........ ok", "> identity required."]);
    }
    let st = {}; try { st = await api.get("/api/status"); } catch (_) {}
    if (st.setup) return showSetup();
    if (st.signedIn && st.stage === "totp") return showTotp();
    if (st.signedIn && st.stage === "enroll") return showEnroll();
    showLogin(st.maintenance);
  }

  // ---------- sign in ----------
  function showLogin(maint) {
    view(`${head(maint ? "The system is under maintenance. Only the developer can sign in now." : "Sign in to open the digital land map.")}${tabs("login")}
      <form class="t-form" id="f" autocomplete="on"><label>Username<input id="u" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="40"></label>
      <label>Password<input id="p" name="password" type="password" autocomplete="current-password" required maxlength="128"></label>
      <div class="t-err" id="err" role="alert"></div>
      <div class="t-row t-split"><button class="t-btn">Sign in</button><button class="t-link" type="button" data-forgot>Forgot password?</button></div></form>${foot()}`, "#u");
    wireTabs(); const f = box.querySelector("#f");
    box.querySelector("[data-forgot]").onclick = () => showForgot(box.querySelector("#u").value.trim());
    submit(f, box.querySelector("#err"), async () => route(await api.post("/api/login", { username: f.u.value.trim(), password: f.p.value, deviceId })));
  }
  function showTotp() {
    view(`${top("two-factor")}<h1 class="t-title">Authenticator code</h1><p class="t-sub">Open your authenticator app and enter the 6-digit code for Vishwas Sandalwood Farms.</p>
      <form class="t-form" id="f"><label>6-digit code<input id="c" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required class="t-otp"></label>
      <div class="t-err" id="err" role="alert"></div><div class="t-row"><button class="t-btn">Verify</button><button class="t-btn ghost" type="button" data-out>Cancel</button></div></form>`, "#c");
    const f = box.querySelector("#f"); box.querySelector("[data-out]").onclick = logout;
    f.c.addEventListener("input", () => { if (f.c.value.replace(/\D/g, "").length === 6) f.requestSubmit(); });
    submit(f, box.querySelector("#err"), async () => route(await api.post("/api/login/totp", { code: f.c.value })));
  }
  async function showEnroll() {
    view(`${top("two-factor setup")}<h1 class="t-title">Protect your account</h1><p class="t-sub">Your role requires two-factor sign-in. It takes one minute.</p><div class="t-note">Preparing…</div>`);
    let s; try { s = await api.post("/api/2fa/setup"); } catch (x) { return view(`${top("two-factor setup")}<p class="t-err">${esc(x.message)}</p><div class="t-row"><button class="t-btn" data-out>Back</button></div>`), box.querySelector("[data-out]").onclick = logout; }
    view(`${top("two-factor setup")}<h1 class="t-title">Protect your account</h1>
      <ol class="t-steps"><li>Install <b>Google Authenticator</b> or <b>Microsoft Authenticator</b> on your phone.</li><li>In the app, tap <b>+</b> and scan this code.</li><li>Enter the 6-digit code the app shows.</li></ol>
      <div class="t-qr">${window.VSF_QR ? VSF_QR.svg(s.uri) : ""}<div><span class="t-note">Can't scan? Enter this key:</span><div class="t-cred"><output>${esc(s.secret)}</output><button type="button" class="t-mini" data-copy="${esc(s.secret.replace(/\s/g, ""))}">Copy</button></div><a class="t-link" href="${esc(s.uri)}">Open in authenticator app</a></div></div>
      <form class="t-form" id="f"><label>6-digit code<input id="c" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required class="t-otp"></label>
      <div class="t-err" id="err" role="alert"></div><div class="t-row"><button class="t-btn">Turn on &amp; continue</button><button class="t-btn ghost" type="button" data-out>Cancel</button></div></form>`, "#c");
    const f = box.querySelector("#f"); box.querySelector("[data-out]").onclick = logout;
    submit(f, box.querySelector("#err"), async () => { const r = await api.post("/api/2fa/enable", { code: f.c.value }); Sfx.ok(); route(r); });
  }
  function showChange(forced, current) {
    view(`${top("new password")}<h1 class="t-title">${forced ? "Choose a new password" : "Change password"}</h1><p class="t-sub">${forced ? "Your admin gave you a temporary password. Replace it now." : ""} ${PW_HINT}</p>
      <form class="t-form" id="f">${current ? "" : `<label>Current password<input id="cur" type="password" autocomplete="current-password" required></label>`}
      <div class="t-grid"><label>New password<input id="n1" type="password" autocomplete="new-password" required minlength="10"></label><label>Confirm<input id="n2" type="password" autocomplete="new-password" required minlength="10"></label></div>
      <div class="t-err" id="err" role="alert"></div><div class="t-row"><button class="t-btn">Save password</button><button class="t-btn ghost" type="button" data-out>Sign out</button></div></form>`, current ? "#n1" : "#cur");
    const f = box.querySelector("#f"); box.querySelector("[data-out]").onclick = logout;
    submit(f, box.querySelector("#err"), async () => { if (f.n1.value !== f.n2.value) throw new Error("The two passwords don't match.");
      await api.post("/api/password/change", { current: current || f.cur.value, next: f.n1.value }); Sfx.ok(); enter(); });
  }

  // ---------- new here: licence code ----------
  function showJoin() {
    view(`${head("Create your account with the licence code you were given.")}${tabs("new")}
      <form class="t-form" id="f"><label>Licence code<input id="code" required autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="VSF-XXXX-XXXX-XXXX" class="t-codein"></label>
      <div class="t-grid"><label>First name<input id="first" required maxlength="30" autocomplete="given-name"></label><label>Last name<input id="last" required maxlength="30" autocomplete="family-name"></label></div>
      <div class="t-grid"><label>Mobile number<input id="mobile" required inputmode="tel" maxlength="16" autocomplete="tel" placeholder="10-digit mobile"></label><label><span>Email <span class="opt">(optional)</span></span><input id="email" type="email" maxlength="80" autocomplete="email"></label></div>
      <label class="t-check"><input type="checkbox" id="terms" required> <span>I agree to the <button type="button" class="t-link" data-terms>terms of use</button> and will keep my login private.</span></label>
      <div class="t-terms" id="termsText" hidden>This system holds confidential land and sale records of Vishwas Sandalwood Farms. Use it only for your work, never share your login or licence code, and do not copy or publish map data. All activity is logged. Access can be removed at any time.</div>
      <div class="t-err" id="err" role="alert"></div><div class="t-row"><button class="t-btn">Create my account</button></div></form>${foot()}`, "#code");
    wireTabs(); const f = box.querySelector("#f");
    box.querySelector("[data-terms]").onclick = () => { const t = box.querySelector("#termsText"); t.hidden = !t.hidden; };
    submit(f, box.querySelector("#err"), async () => {
      const r = await api.post("/api/join", { code: f.code.value, first: f.first.value.trim(), last: f.last.value.trim(), mobile: f.mobile.value, email: f.email.value.trim(), acceptTerms: f.terms.checked, deviceId });
      showGenerated(r, f.first.value.trim(), f.last.value.trim());
    });
  }
  async function showGenerated(r, first, last) {
    view(`${top("creating account")}<h1 class="t-title">Welcome, ${esc(first)}</h1><div class="t-log" id="tLog"></div>
      <div id="wrap" hidden>
        <div class="t-cred"><span>Username</span><output>${esc(r.username)}</output><button type="button" class="t-mini" data-copy="${esc(r.username)}">Copy</button></div>
        <div class="t-cred"><span>Password</span><output id="gp">${esc(r.password)}</output><button type="button" class="t-mini" data-copy="${esc(r.password)}">Copy</button></div>
        <form class="t-form" id="f"><fieldset class="t-choice"><legend class="sr">Password choice</legend>
          <label><input type="radio" name="m" value="gen" checked> Use this password</label><label><input type="radio" name="m" value="own"> Create my own password</label></fieldset>
          <div class="t-grid" id="own" hidden><label>New password<input id="n1" type="password" minlength="10" autocomplete="new-password"></label><label>Confirm<input id="n2" type="password" minlength="10" autocomplete="new-password"></label></div>
          <span class="t-note">Save your username and password now; they are shown only once. ${PW_HINT}</span>
          <div class="t-err" id="err" role="alert"></div><div class="t-row"><button class="t-btn">Continue</button></div></form></div>`);
    await typeLog(box.querySelector("#tLog"), ["> licence code ........... verified", `> creating account for ${first} ${last}`.trimEnd(), "> generating username .... done", "> generating password .... done"], 10);
    Sfx.ok(); box.querySelector("#wrap").hidden = false;
    const f = box.querySelector("#f"), own = box.querySelector("#own");
    f.addEventListener("change", () => { const o = f.m.value === "own"; own.hidden = !o; box.querySelector("#gp").closest(".t-cred").classList.toggle("dim", o); if (o) f.n1.focus(); });
    submit(f, box.querySelector("#err"), async () => {
      if (f.m.value === "own") { if (f.n1.value !== f.n2.value) throw new Error("The two passwords don't match."); await api.post("/api/password/change", { current: r.password, next: f.n1.value }); }
      route({ stage: r.stage });
    });
  }

  // ---------- forgot password (authenticator) ----------
  function showForgot(prefill) {
    view(`${top("password reset")}<h1 class="t-title">Forgot password</h1><p class="t-sub">Use your authenticator app to set a new password. No authenticator? Ask your company admin to reset it for you.</p>
      <form class="t-form" id="f"><div class="t-grid"><label>Username<input id="u" required value="${esc(prefill || "")}" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
      <label>Authenticator code<input id="c" required inputmode="numeric" autocomplete="one-time-code" maxlength="7" class="t-otp"></label></div>
      <div class="t-grid"><label>New password<input id="n1" type="password" required minlength="10" autocomplete="new-password"></label><label>Confirm<input id="n2" type="password" required minlength="10" autocomplete="new-password"></label></div>
      <span class="t-note">${PW_HINT}</span>
      <div class="t-err" id="err" role="alert"></div><div class="t-row"><button class="t-btn">Reset password</button><button class="t-btn ghost" type="button" data-back>Back</button></div></form>`, prefill ? "#c" : "#u");
    box.querySelector("[data-back]").onclick = () => showLogin();
    const f = box.querySelector("#f");
    submit(f, box.querySelector("#err"), async () => { if (f.n1.value !== f.n2.value) throw new Error("The two passwords don't match.");
      await api.post("/api/password/forgot", { username: f.u.value.trim(), code: f.c.value, password: f.n1.value }); Sfx.ok();
      showLogin(); box.querySelector("#err").textContent = ""; box.querySelector(".t-sub").textContent = "Password changed. Sign in with your new password."; });
  }

  // ---------- first start: create the developer (super admin) ----------
  function showSetup() {
    view(`${top("first start")}<h1 class="t-title">Set up the developer account</h1><p class="t-sub">This runs once. The setup code is printed in the server window.</p>
      <form class="t-form" id="f"><label>Setup code<input id="sc" required autocomplete="off" spellcheck="false" class="t-codein"></label>
      <div class="t-grid"><label>Developer username<input id="u" required value="siddharth" autocapitalize="none" spellcheck="false"></label><label>First name<input id="fn" value="Siddharth"></label></div>
      <div class="t-grid"><label>Password<input id="n1" type="password" required minlength="10" autocomplete="new-password"></label><label>Confirm<input id="n2" type="password" required minlength="10" autocomplete="new-password"></label></div>
      <span class="t-note">${PW_HINT} You'll set up the authenticator app next.</span>
      <div class="t-err" id="err" role="alert"></div><div class="t-row"><button class="t-btn">Create developer account</button></div></form>`, "#sc");
    const f = box.querySelector("#f");
    submit(f, box.querySelector("#err"), async () => { if (f.n1.value !== f.n2.value) throw new Error("The two passwords don't match.");
      const r = await api.post("/api/setup", { setupCode: f.sc.value, username: f.u.value.trim(), first: f.fn.value.trim(), password: f.n1.value, deviceId }); Sfx.ok(); route(r); });
  }

  // ---------- in ----------
  async function enter() {
    try { const me = await api.get("/api/me"); if (!me.signedIn || me.stage !== "full") return showLogin(); publishSession(me); granted(); }
    catch (x) { showLogin(); }
  }
  function granted() {
    Sfx.ok();
    view(`${top("access granted")}<div class="t-granted">ACCESS GRANTED</div><p class="t-sub" style="text-align:center">Welcome, ${esc(window.VSF_SESSION.name)} · ${esc(window.VSF_SESSION.roleLabel)}</p>`);
    gate.classList.add("glitch");
    setTimeout(() => { gate.classList.add("out"); Sfx.stopHum(); }, reduce ? 200 : 1400);
    setTimeout(unlock, reduce ? 400 : 2400);
  }
  function unlock() {
    running = false; gate.hidden = true; gate.classList.remove("out", "glitch");
    window.VSF_LOCKED = false; window.dispatchEvent(new CustomEvent("vsf:unlocked", { detail: window.VSF_SESSION }));
  }
  async function logout() { try { await api.post("/api/logout"); } catch (_) {} window.VSF_SESSION = null; location.hash = ""; location.reload(); }
  window.VSF_GATE = { logout, changePassword: () => { gate.hidden = false; cv.style.opacity = 0; sw.style.display = "none"; hint.style.display = "none"; term.classList.add("on"); showChange(false); } };

  // ======================= start =======================
  (async () => {
    try { const me = await api.get("/api/me"); if (me.signedIn && me.stage === "full" && !me.mustChange) { publishSession(me); unlock(); return; } } catch (_) {}
    gate.hidden = false; initRoom(); resize(); running = true; requestAnimationFrame(loop); sw.focus({ preventScroll: true });
  })();
})();

/* Vishwas Sandalwood Farms: welcome screen.
   A clean white day screen with a hanging lamp. Pull the lamp's cord: the whole screen turns to night,
   the lamp lights up a blue box, and the box opens the map. */
(function () {
  "use strict";
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const old = document.getElementById("intro"); if (old) old.remove();   // the earlier farm-photo intro is retired
  const M = window.VSF_MAP || { lines: {}, plots: [], w: 842, h: 596 };
  const plotCount = M.plots.filter(p => p.kind === "plot").length;
  const blockCount = new Set(M.plots.filter(p => p.kind === "plot").map(p => p.block)).size;

  const W = document.createElement("section");
  W.id = "welcome"; W.hidden = true; W.setAttribute("aria-label", "Welcome");
  const stars = Array.from({ length: 70 }, () => `<i style="left:${(Math.random() * 100).toFixed(2)}%;top:${(Math.random() * 62).toFixed(2)}%;animation-delay:${(Math.random() * 3).toFixed(2)}s;opacity:${(.35 + Math.random() * .65).toFixed(2)}"></i>`).join("");
  W.innerHTML = `
    <div id="wStars" aria-hidden="true">${stars}</div>
    <svg id="wPlan" viewBox="80 15 690 570" aria-hidden="true"><path d="${(M.lines.boundary || "") + (M.lines.road || "") + (M.lines.survey || "")}"/></svg>
    <div id="wGlow" aria-hidden="true"></div>
    <div id="wLamp" aria-hidden="true"><svg viewBox="0 0 220 330" preserveAspectRatio="xMidYMax meet">
      <line class="lamp-cord" x1="110" y1="-20" x2="110" y2="236"/>
      <rect x="102" y="228" width="16" height="14" rx="3" fill="#0f4bc4"/>
      <path class="lamp-shade" d="M110 240 C 58 242 34 280 30 312 L 190 312 C 186 280 162 242 110 240 Z"/>
      <rect class="lamp-rim" x="26" y="309" width="168" height="7" rx="3.5"/>
      <ellipse class="lamp-inner" cx="110" cy="314" rx="78" ry="5"/>
      <circle class="lamp-bulb" cx="110" cy="320" r="13"/>
    </svg></div>
    <button id="wPull" type="button" aria-label="Pull the lamp cord" aria-pressed="false"><span class="cord"></span><span class="bead"></span></button>
    <div id="wHint" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 4v14m0 0l-5-5m5 5l5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>Pull the cord</div>
    <div id="wCopy">
      <img id="wLogo" alt="" hidden>
      <span class="eyebrow">Welcome to</span>
      <h1>Vishwas Sandalwood Farm <em>Digital Map</em></h1>
      <span class="who" id="wWho"></span>
      <button id="wOpen" type="button" tabindex="-1"><b>Open the map <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-5-5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></b><small>${plotCount} plots · ${blockCount} survey blocks</small></button>
    </div>`;
  document.body.append(W);
  const logo = W.querySelector("#wLogo"); logo.onload = () => logo.hidden = false; logo.src = "assets/logo.png";

  // ---------- pull cord: drag the bead down and let go ----------
  const pull = W.querySelector("#wPull"), BASE = 96, MAXP = 80, TRIGGER = 42;
  let drag = null, night = false;
  const setLen = l => pull.style.setProperty("--len", l + "px");
  setLen(BASE);
  const sfx = () => { const S = window.VSF_SFX; if (!S) return; try { S.ensure(); S.click(); } catch (_) {} };
  function toggle() {
    night = !night; sfx();
    W.classList.toggle("night", night); pull.setAttribute("aria-pressed", String(night));
    const open = W.querySelector("#wOpen"); open.tabIndex = night ? 0 : -1;
    if (night) setTimeout(() => open.focus({ preventScroll: true }), reduce ? 0 : 1300);
  }
  pull.addEventListener("pointerdown", e => { drag = { y: e.clientY }; pull.classList.remove("spring"); pull.setPointerCapture(e.pointerId); e.preventDefault(); });
  pull.addEventListener("pointermove", e => { if (!drag) return; const d = Math.max(0, Math.min(MAXP, e.clientY - drag.y)); drag.d = d; setLen(BASE + d); });
  const release = () => {
    if (!drag) return; const d = drag.d || 0; drag = null;
    pull.classList.add("spring"); setLen(BASE);
    if (d >= TRIGGER || d < 4) toggle();          // a real pull, or a simple tap, both work
  };
  pull.addEventListener("pointerup", release); pull.addEventListener("pointercancel", release);
  pull.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pull.classList.add("spring"); setLen(BASE + 50); setTimeout(() => setLen(BASE), 160); toggle(); } });

  // ---------- open the map ----------
  function enter() {
    if (window.VSF_ENTERED) return;
    W.classList.add("leaving");
    window.VSF_ENTERED = true; window.dispatchEvent(new CustomEvent("vsf:enter"));
    setTimeout(() => { W.hidden = true; W.classList.remove("leaving"); }, reduce ? 50 : 800);
  }
  W.querySelector("#wOpen").addEventListener("click", enter);
  window.VSF_skipIntro = () => { W.classList.add("night"); enter(); };

  // ---------- start once the entry gate lets the person in ----------
  function boot() {
    const s = window.VSF_SESSION; W.querySelector("#wWho").textContent = s ? `Signed in as ${s.username}` : "";
    if (/^#(map|plots|amenities|gallery)$/.test(location.hash)) { W.hidden = true; window.VSF_skipIntro(); return; }
    W.hidden = false; setTimeout(() => pull.focus({ preventScroll: true }), 300);
  }
  if (window.VSF_LOCKED) addEventListener("vsf:unlocked", boot, { once: true }); else boot();
})();

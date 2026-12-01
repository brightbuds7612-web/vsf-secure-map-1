/* Vishwas Sandalwood Farms — Digital Map application */
(function () {
  "use strict";
  const M = window.VSF_MAP;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const NS = "http://www.w3.org/2000/svg";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- storage (local to this browser) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem("vsf." + k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem("vsf." + k, JSON.stringify(v)); return true; } catch (_) { toast("Could not save — browser storage is full or blocked"); return false; } }
  };
  let colors = {};        // id -> {c, o}
  let records = {};      // pid -> {status, owner, amount, size, date, notes}
  let recent = store.get("recent", []);
  let admin = false;

  const byId = {}; M.plots.forEach(p => byId[p.id] = p);
  const plotsOnly = M.plots.filter(p => p.kind === "plot" || p.kind === "named" || p.kind === "unnumbered");
  // amenity type per parcel: names printed on the source, plus any type an admin assigns
  let amenAssign = {};      // id -> {type, name}
  const ART = window.VSF_ART;
  let labels = {};              // id -> plot number shown on the map (editable; the source number is kept)
  const labelOf = p => labels[p.id] || p.label || "";

  // ---------- plot data lives on the server; every change is checked there (role, approvals, audit) ----------
  const Sync = {
    dirty: new Set(), inflight: new Set(), busy: false, started: false, es: null,
    payload(id) { const p = byId[id]; return { rec: records[p.pid] || null, color: colors[id] || null, label: labels[id] || null, amen: amenAssign[id] || null }; },
    apply(id, v) {
      const p = byId[id]; if (!p) return;
      if (v && v.rec) records[p.pid] = v.rec; else delete records[p.pid];
      if (v && v.color) colors[id] = v.color; else delete colors[id];
      if (v && v.label) labels[id] = v.label; else delete labels[id];
      if (v && v.amen) amenAssign[id] = v.amen; else delete amenAssign[id];
    },
    refresh() {
      paintAll(); relabelAll(); renderAmenityArt(); renderAmenities();
      if ($("#view-plots").classList.contains("on")) renderTable(); else renderStats();
      if (cur && !$("#panel").contains(document.activeElement)) select(cur);
    },
    save(...ids) { ids.forEach(id => this.dirty.add(id)); if (!this.busy) this.flush(); },
    async flush() {
      this.busy = true;
      while (this.dirty.size) {
        const batch = [...this.dirty].slice(0, 4); batch.forEach(i => this.dirty.delete(i));
        await Promise.all(batch.map(async id => {
          this.inflight.add(id);
          try {
            const r = await window.VSF_API_CALL("PATCH", "/api/plots/" + encodeURIComponent(id), { data: this.payload(id) });
            // a newer local edit to the same plot is already queued: don't let this reply overwrite it
            if (r.pending) { toast(r.message || "Sent for approval"); if (!this.dirty.has(id)) await this.reload(id); }
            else if (r.data && !this.dirty.has(id)) this.apply(id, r.data);
          } catch (e) { toast(e.message || "A change could not be saved."); if (!this.dirty.has(id)) await this.reload(id); }
          finally { this.inflight.delete(id); }
        }));
        this.refresh();
      }
      this.busy = false;
    },
    async reload(id) { try { const r = await window.VSF_API_CALL("GET", "/api/plots"); if (id) this.apply(id, r.plots[id]); else { records = {}; colors = {}; labels = {}; amenAssign = {}; Object.entries(r.plots).forEach(([k, v]) => this.apply(k, v)); } } catch (_) {} },
    async start() {
      if (this.started || !window.VSF_API_CALL) return; this.started = true;
      await this.reload(); this.refresh();
      // live: other people's changes, sign-out, admin alerts. Own server: instant push. Netlify: check in every 20 s.
      let mode = "sse"; try { mode = (await window.VSF_API_CALL("GET", "/api/status")).live || "sse"; } catch (_) {}
      if (mode === "poll") return this.startPolling();
      const es = this.es = new EventSource("/api/events");
      es.addEventListener("plot", e => { const m = JSON.parse(e.data); if (this.dirty.has(m.id) || this.inflight.has(m.id)) return; this.apply(m.id, m.data); this.refresh(); });
      es.addEventListener("notify", e => { const m = JSON.parse(e.data); toast(m.text); });
      es.addEventListener("kick", e => { const m = JSON.parse(e.data); es.close(); signedOut(m.reason); });
      es.onerror = async () => { try { const me = await window.VSF_API_CALL("GET", "/api/me"); if (!me.signedIn) { es.close(); signedOut("session ended"); } } catch (_) {} };
    },
    startPolling() {
      let lastId = -1, pv = null, timer = null, stopped = false;
      const tick = async () => {
        if (stopped || document.hidden) return;
        try {
          const r = await window.VSF_API_CALL("GET", "/api/poll?after=" + lastId);
          r.events.forEach(e => { if (e.kind === "notify") toast(e.text); });
          lastId = r.lastId;
          if (pv !== null && r.plotsVersion !== pv && !this.dirty.size && !this.inflight.size) { await this.reload(); this.refresh(); }
          pv = r.plotsVersion;
        } catch (e) { if (e.status === 401) { stopped = true; clearInterval(timer); signedOut("session ended"); } }
      };
      tick(); timer = setInterval(tick, 20000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
    },
  };
  function signedOut(reason) {
    const msg = { "blocked by admin": "Your access was removed by the admin.", "seat revoked": "Your licence seat was revoked.", "maintenance": "The system is going into maintenance.",
      "password reset by admin": "Your password was reset by the admin.", "role changed": "Your role was changed. Please sign in again.", "logout": "You signed out." }[reason] || "Your session has ended. Please sign in again.";
    document.body.insertAdjacentHTML("beforeend", `<div class="kicked" role="alertdialog" aria-live="assertive"><div><b>Signed out</b><p>${esc(msg)}</p><button class="solid" id="kickOk">OK</button></div></div>`);
    document.getElementById("kickOk").addEventListener("click", () => location.reload());
  }

  const amenityOf = p => {
    if (amenAssign[p.id]) return amenAssign[p.id];
    if (p.name && !/no name on source|^Survey/i.test(p.name)) return { type: ART.typeOf(p.name), name: p.name, src: true };
    return null;
  };
  // Sale statuses: one list drives the map colours, legend, dropdowns, filters and counters.
  const STATUSES = [
    ["Available", "#16a34a", "Open for sale"],
    ["On Hold", "#0ea5e9", "Temporarily held for a buyer"],
    ["Booked", "#f59e0b", "Token / advance paid"],
    ["Agreement Done", "#6366f1", "Sale agreement signed"],
    ["Registered", "#0f766e", "Sale deed registered"],
    ["Sold", "#dc2626", "Fully sold"],
    ["Sold Back", "#9333ea", "Bought back by the company"],
    ["Resale", "#db2777", "Owner is reselling"],
    ["Cancelled", "#78716c", "Booking cancelled"],
    ["Not for Sale", "#334155", "Reserved / blocked"],
  ];
  const STATUS_C = Object.fromEntries(STATUSES.map(([n, c]) => [n, c]));
  const statusOpts = (sel, blank) => (blank != null ? `<option value="">${blank}</option>` : "") + STATUSES.map(([n]) => `<option ${sel === n ? "selected" : ""}>${n}</option>`).join("");
  $("#pForm select[name=status]").innerHTML = statusOpts(null, "Not set");
  $("#fStatus").innerHTML = statusOpts(null, "All statuses") + `<option value="-">Not set</option>`;
  $("#legend").innerHTML = STATUSES.map(([n, c, d]) => `<span title="${d}"><i style="--c:${c}"></i>${n}</span>`).join("") + `<span><i style="--c:var(--st-none)"></i>Not set</span>`;
  const titleOf = p => p.kind === "plot" ? `Plot ${labelOf(p)}` : p.kind === "amenity" || p.kind === "survey-parcel" ? p.name : p.kind === "named" ? (p.owner_src || "Named parcel") : "Unnumbered parcel";
  const blockOf = p => p.kind === "plot" ? (p.block === "79" ? `79 grid · Survey ${p.survey === "79/?" ? "not printed" : p.survey}` : `Survey ${p.block}`) : p.kind === "named" ? "Owner name on source" : p.kind === "amenity" ? "Amenity" : "";
  const needsCheck = p => /NEEDS VERIFICATION/.test(p.status);

  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), 2400); }

  // ---------- theme ----------
  const setTheme = th => { document.documentElement.dataset.theme = th; store.set("theme", th); };
  setTheme(store.get("theme", "white"));
  $("#themeBtn").onclick = () => setTheme(document.documentElement.dataset.theme === "blueprint" ? "white" : "blueprint");

  // ---------- views ----------
  function show(view) {
    $$(".view").forEach(v => v.classList.toggle("on", v.id === "view-" + view));
    $$("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.view === view));
    if (view === "plots") renderTable();
    if (view === "gallery") renderGallery();
    if (view === "map") requestAnimationFrame(() => { if (!vb.w) fit(); else applyVB(); });
    history.replaceState(null, "", "#" + view);
  }
  $$("[data-view]").forEach(b => b.addEventListener("click", e => { e.preventDefault(); show(b.dataset.view); }));

  // ---------- build the SVG map ----------
  const svg = $("#map");
  const gAll = document.createElementNS(NS, "g");
  svg.appendChild(gAll);
  // Layers (bottom→top): parcel fills (clickable) · amenity hatch · original boundary lines (black) · amenity renders · text
  let html = `<g id="plots">` + M.plots.map(p => `<path class="plot" id="p-${p.id}" data-id="${p.id}" d="${p.d}"/>`).join("") + `</g>`;
  html += `<path class="hatch" d="${M.hatch}"/>`;
  html += `<g id="lines">` + ["border", "road", "plot", "hissa", "survey", "survey-thick", "boundary"].filter(c => M.lines[c]).map(c => `<path class="ln ln-${c}" d="${M.lines[c]}" pathLength="1"/>`).join("") + `</g>`;
  html += `<g id="amen"></g><g id="labels">`;
  M.plots.forEach(p => {
    if (p.kind === "plot") {
      const fs = p.fs || 3;
      html += `<text class="num${labels[p.id] ? " edited" : ""}" id="t-${p.id}" x="${p.lx}" y="${p.ly}" font-size="${fs}">${esc(labelOf(p))}</text>`;
      p.src.forEach((s, i) => html += `<text class="src" x="${p.lx}" y="${(p.ly + fs * 0.85 + i * fs * 0.6).toFixed(2)}" font-size="${(fs * 0.46).toFixed(2)}">${esc(s)}</text>`);
    } else if (p.kind === "named") {
      const fs = Math.max(1.1, Math.min(2.2, p.r * 0.3));
      html += `<text class="owner" x="${p.ix}" y="${p.iy}" font-size="${fs.toFixed(2)}">${esc(p.owner_src)}</text>`;
    }
  });
  M.surveys.forEach(([t, x, y]) => html += `<text class="survey" x="${x}" y="${y}">${esc(t)}</text>`);
  (M.side || []).forEach(([t, x, y]) => html += `<text class="num" x="${x}" y="${y}" font-size="3">${esc(t)}</text>`);
  M.places.forEach(([t, x, y]) => html += `<text class="place" x="${x}" y="${y}" transform="rotate(-84 ${x} ${y})">${esc(t)}</text>`);
  html += `</g>`;
  gAll.innerHTML = html;
  const plotEl = id => document.getElementById("p-" + id);
  function relabelAll() {
    const layer = $("#labels");
    M.plots.forEach(p => {
      if (p.kind === "amenity" || p.kind === "survey-parcel") return;
      let el = document.getElementById("t-" + p.id); const txt = labelOf(p);
      if (!txt) { if (el) el.remove(); return; }
      if (!el) {
        el = document.createElementNS(NS, "text"); el.id = "t-" + p.id; el.setAttribute("class", "num");
        el.setAttribute("x", p.lx ?? p.ix); el.setAttribute("y", p.ly ?? p.iy); el.setAttribute("font-size", p.fs || Math.max(1.6, Math.min(3.2, p.r * 0.45)).toFixed(2));
        layer.appendChild(el);
      }
      el.textContent = txt; el.classList.toggle("edited", !!labels[p.id]);
    });
  }
  relabelAll();

  // amenity renders placed inside their parcels (scale with the map)
  function renderAmenityArt() {
    const g = $("#amen"); let s = "";
    M.plots.forEach(p => {
      const a = amenityOf(p); if (!a) return;
      const w = Math.min(p.r * 2.6, 34), h = w * 0.75;
      const big = p.kind !== "plot";                 // plots keep their number visible: art sits lower and smaller
      // numbered plots: the render goes below the number + area text so nothing printed on the source is covered
      const textBottom = big ? 0 : p.ly + (p.fs || 3) * 0.85 + Math.max(0, p.src.length - 1) * (p.fs || 3) * 0.6 + 1.2;
      const fs0 = p.fs || 3;
      const below = p.iy + p.r * 0.95 - textBottom - 2.2;                // free space under the text (minus the name line)
      const above = (p.ly - fs0 * 0.6) - (p.iy - p.r * 0.95) - 2.2;       // free space over the number
      const room = Math.max(below, above);
      const ww = big ? w : Math.max(5, Math.min(w * 0.7, p.r * 1.7, room / 0.75)), hh = ww * 0.75;
      const x = (big ? p.ix : p.lx) - ww / 2;
      const y = big ? p.iy - hh * 0.62 : below >= above ? textBottom : p.ly - fs0 * 0.6 - 2.2 - hh;
      s += `<g class="amen-art" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(ww / 120).toFixed(4)})">${ART.inner(a.type)}</g>`;
      s += `<text class="amen-name" x="${big ? p.ix : p.lx}" y="${(y + hh + 1.2).toFixed(1)}" font-size="${Math.max(1.4, Math.min(2.6, ww / 12)).toFixed(2)}">${esc(a.name)}</text>`;
    });
    g.innerHTML = ART.DEFS + s;
  }
  renderAmenityArt();

  function paint(id) {
    const el = plotEl(id); if (!el) return;
    const p = byId[id];
    const mode = $("#mapMode button.on").dataset.mode;
    let c = null, o = .7;
    if (mode === "status") {
      const st = records[p.pid]?.status;
      if (st && STATUS_C[st]) { c = STATUS_C[st]; o = .6; }
    } else if (colors[id]) { c = colors[id].c; o = colors[id].o; }
    el.classList.toggle("colored", !!c);
    el.style.fill = c || "";
    el.style.setProperty("--op", o);
  }
  const paintAll = () => M.plots.forEach(p => paint(p.id));
  paintAll();

  // ---------- pan / zoom via viewBox ----------
  const vb = { x: 0, y: 0, w: 0, h: 0 };
  const BOUNDS = { x: 92, y: 22, w: 660, h: 552 };
  function applyVB() {
    const r = svg.getBoundingClientRect(); if (!r.width) return;
    vb.h = vb.w * r.height / r.width;
    svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  }
  function fit() {
    const r = svg.getBoundingClientRect(); if (!r.width) return;
    const ar = r.width / r.height, bar = BOUNDS.w / BOUNDS.h;
    vb.w = ar > bar ? BOUNDS.h * ar : BOUNDS.w;
    const h = vb.w / ar;
    vb.x = BOUNDS.x + BOUNDS.w / 2 - vb.w / 2; vb.y = BOUNDS.y + BOUNDS.h / 2 - h / 2;
    applyVB();
  }
  function toUser(cx, cy) { const r = svg.getBoundingClientRect(); return { x: vb.x + (cx - r.left) / r.width * vb.w, y: vb.y + (cy - r.top) / r.height * vb.h }; }
  function zoomAt(f, cx, cy, animate) {
    const r = svg.getBoundingClientRect();
    if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
    const p = toUser(cx, cy);
    const nw = Math.max(18, Math.min(1400, vb.w / f)); f = vb.w / nw;
    const target = { x: p.x - (p.x - vb.x) / f, y: p.y - (p.y - vb.y) / f, w: nw };
    animate ? tweenTo(target) : (Object.assign(vb, target), applyVB());
  }
  let tw = null;
  function tweenTo(target, ms = 420) {
    const from = { x: vb.x, y: vb.y, w: vb.w }, st = performance.now();
    cancelAnimationFrame(tw);
    const step = now => {
      const k = Math.min(1, (now - st) / ms), e = 1 - Math.pow(1 - k, 3);
      vb.x = from.x + (target.x - from.x) * e; vb.y = from.y + (target.y - from.y) * e; vb.w = from.w + (target.w - from.w) * e;
      applyVB(); if (k < 1) tw = requestAnimationFrame(step);
    };
    tw = requestAnimationFrame(step);
  }
  function focusPlot(id) {
    const el = plotEl(id); if (!el) return;
    const b = el.getBBox(), r = svg.getBoundingClientRect();
    const w = Math.max(60, Math.max(b.width, b.height * r.width / r.height) * 5);
    const h = w * r.height / r.width, frac = innerWidth <= 860 ? 0.15 : 0.5;  // phones: keep plot above the bottom sheet
    tweenTo({ x: b.x + b.width / 2 - w / 2, y: b.y + b.height / 2 - h * frac, w }, 650);
    el.classList.remove("flash"); void el.getBBox(); el.classList.add("flash");
  }
  $("#zIn").onclick = () => zoomAt(1.5, null, null, true);
  $("#zOut").onclick = () => zoomAt(1 / 1.5, null, null, true);
  $("#zFit").onclick = () => { const s = { ...vb }; fit(); const t = { ...vb }; Object.assign(vb, s); applyVB(); tweenTo(t); };
  addEventListener("resize", applyVB);
  svg.addEventListener("wheel", e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY); }, { passive: false });

  const ptrs = new Map(); let down = null, pinch = null;
  svg.addEventListener("pointerdown", e => {
    svg.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) down = { x: e.clientX, y: e.clientY, vx: vb.x, vy: vb.y, moved: false, target: e.target };
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), w: vb.w }; }
  });
  svg.addEventListener("pointermove", e => {
    const tip = $("#tip");
    if (!ptrs.has(e.pointerId)) {
      const id = e.target.dataset?.id;
      if (id) { const p = byId[id]; tip.textContent = `${titleOf(p)}${p.block && p.kind !== "amenity" ? " · " + blockOf(p) : ""}`; tip.style.left = e.clientX - svg.getBoundingClientRect().left + "px"; tip.style.top = e.clientY - svg.getBoundingClientRect().top + "px"; tip.classList.add("on"); }
      else tip.classList.remove("on");
      return;
    }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2 && pinch) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      const target = pinch.w * pinch.d / d; zoomAt(vb.w / target, (a.x + b.x) / 2, (a.y + b.y) / 2); down && (down.moved = true); return;
    }
    if (!down) return;
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (Math.hypot(dx, dy) > 5) { down.moved = true; svg.classList.add("dragging"); tip.classList.remove("on"); }
    if (down.moved) { const r = svg.getBoundingClientRect(); vb.x = down.vx - dx / r.width * vb.w; vb.y = down.vy - dy / r.height * vb.h; applyVB(); }
  });
  const up = e => {
    ptrs.delete(e.pointerId); svg.classList.remove("dragging");
    if (ptrs.size < 2) pinch = null;
    if (down && !down.moved && ptrs.size === 0) { const id = down.target.dataset?.id; id ? select(id) : closePanel(); }
    if (ptrs.size === 0) down = null;
  };
  svg.addEventListener("pointerup", up); svg.addEventListener("pointercancel", up);
  svg.addEventListener("pointerleave", () => $("#tip").classList.remove("on"));

  // ---------- map colour mode ----------
  $$("#mapMode button").forEach(b => b.onclick = () => {
    $$("#mapMode button").forEach(x => x.classList.toggle("on", x === b));
    $("#legend").hidden = b.dataset.mode !== "status"; paintAll();
  });

  // ---------- panel ----------
  let cur = null;
  function select(id) {
    if (cur) plotEl(cur)?.classList.remove("sel");
    cur = id; const p = byId[id]; plotEl(id).classList.add("sel");
    $("#pBlock").textContent = blockOf(p) || (p.kind === "amenity" ? "Amenity" : "");
    $("#pTitle").textContent = titleOf(p);
    const b = $("#pBadge"); const chk = needsCheck(p);
    b.textContent = chk ? "Needs verification" : "Verified against source";
    b.className = "badge" + (chk ? " warn" : "");
    $("#pSrc").innerHTML = (p.survey && p.kind === "plot" ? `<span>Survey ${esc(p.survey === "79/?" ? "not printed" : p.survey)}</span>` : "") +
      (p.owner_src ? `<span>Name on map: <b>${esc(p.owner_src)}</b></span>` : "") +
      (p.name && p.kind === "plot" ? `<span>Marked: <b>${esc(p.name)}</b></span>` : "") +
      (p.src.length ? p.src.map(s => `<span>${esc(s)}</span>`).join("") : `<em>No size printed on the source map for this parcel.</em>`);
    $("#pNote").textContent = chk ? p.notes : "";
    const numberable = p.kind === "plot" || p.kind === "named" || p.kind === "unnumbered";
    $("#lblBox").hidden = !numberable;
    if (numberable) {
      $("#pLabel").value = labelOf(p); $("#pLabel").disabled = $("#pLabelSave").disabled = $("#pLabelReset").disabled = !admin;
      $("#pLabelNote").textContent = (p.kind === "plot" ? `Number on the source map: ${p.label}.` : "No number on the source map.") +
        (labels[p.id] ? " Edited number shown on the map." : "") + (admin ? "" : " Editors can change it.");
    }
    const a = amenityOf(p);
    $("#aType").innerHTML = `<option value="">None</option>` + ART.types.filter(t => t !== "generic").map(t => `<option value="${t}" ${a && a.type === t ? "selected" : ""}>${t[0].toUpperCase() + t.slice(1)}</option>`).join("");
    $("#aName").value = a ? a.name : ""; $("#aType").disabled = $("#aName").disabled = !admin || (a && a.src && !amenAssign[p.id]);
    $("#aPrev").innerHTML = a ? ART.svg(a.type) : "";
    $("#aSave").hidden = !admin || (a && a.src && !amenAssign[p.id]);
    $("#aHint").textContent = a && a.src && !amenAssign[p.id] ? "Named on the source map." : admin ? "Pick a render to show on this parcel." : "Login to assign an amenity.";
    const f = $("#pForm"), rec = records[p.pid] || {};
    ["status", "owner", "amount", "size", "date", "notes"].forEach(k => { f.elements[k].value = rec[k] || ""; f.elements[k].disabled = !admin; });
    $("#pSave").hidden = !admin;
    $("#pLock").textContent = admin ? "editing as admin" : "view only · login to edit";
    const c = colors[id]; setPicker(c ? c.c : $("#cHex").value, c ? c.o : null);
    $("#panel").classList.add("on"); $("#panel").setAttribute("aria-hidden", "false");
    requestAnimationFrame(applyVB);
  }
  function closePanel() {
    if (cur) plotEl(cur)?.classList.remove("sel"); cur = null;
    $("#panel").classList.remove("on"); $("#panel").setAttribute("aria-hidden", "true");
    setTimeout(applyVB, 360);
  }
  $("#pClose").onclick = closePanel;
  // editable plot number (display label); the number printed on the source map stays in the data
  function setLabel(id, value) {
    const p = byId[id], v = String(value ?? "").trim().slice(0, 12);
    if (!v || v === String(p.label || "")) delete labels[id]; else labels[id] = v;
    Sync.save(id); relabelAll(); if (cur === id) select(id);
    return labelOf(p);
  }
  $("#pLabelSave").onclick = () => { if (!admin || !cur) return; const v = setLabel(cur, $("#pLabel").value); toast(v ? `Number set to ${v}` : "Number cleared"); };
  $("#pLabelReset").onclick = () => { if (!admin || !cur) return; setLabel(cur, ""); toast("Back to the number on the source map"); };
  $("#pLabel").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("#pLabelSave").click(); } });
  $("#aType").addEventListener("change", () => { const t = $("#aType").value; $("#aPrev").innerHTML = t ? ART.svg(t) : ""; if (t && !$("#aName").value) $("#aName").value = t[0].toUpperCase() + t.slice(1); });
  $("#aSave").onclick = () => {
    if (!admin || !cur) return; const t = $("#aType").value, n = $("#aName").value.trim();
    if (t) amenAssign[cur] = { type: t, name: n || t }; else delete amenAssign[cur];
    Sync.save(cur); renderAmenityArt(); renderAmenities(); toast(t ? `Amenity set: ${n || t}` : "Amenity removed");
  };
  addEventListener("keydown", e => { if (e.key === "Escape") closePanel(); });
  $("#pForm").addEventListener("submit", e => {
    e.preventDefault(); if (!admin || !cur) return;
    const f = e.target, p = byId[cur], rec = {};
    ["status", "owner", "amount", "size", "date", "notes"].forEach(k => { const v = f.elements[k].value.trim(); if (v) rec[k] = v; });
    if (Object.keys(rec).length) records[p.pid] = rec; else delete records[p.pid];
    Sync.save(cur); paint(cur); toast(`Saved details for ${titleOf(p)}`);
  });

  // ---------- colour picker ----------
  function hsl2hex(h, s, l) { s /= 100; l /= 100; const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return "#" + [f(0), f(8), f(4)].map(x => Math.round(x * 255).toString(16).padStart(2, "0")).join(""); }
  const PALETTE = [];
  const HUES = [0, 22, 40, 54, 100, 145, 180, 212, 265, 320];
  [[90, 82], [85, 68], [80, 55], [75, 42], [70, 30]].forEach(([s, l]) => HUES.forEach(h => PALETTE.push(hsl2hex(h, s, l))));
  ["#ffffff", "#e5e7eb", "#c8ccd4", "#9aa1ad", "#6b7280", "#3f4550", "#111827", "#8b5e34", "#c8a27a", "#155EEF"].forEach(c => PALETTE.push(c));
  $("#swatches").innerHTML = PALETTE.map(c => `<button type="button" style="--c:${c}" data-c="${c}" title="${c}" aria-label="${c}"></button>`).join("");
  function renderRecent() { $("#recent").innerHTML = recent.map(c => `<button type="button" style="--c:${c}" data-c="${c}" title="${c}"></button>`).join(""); }
  renderRecent();
  function setPicker(c, o) {
    c = c.toLowerCase(); $("#cPick").value = c; $("#cHex").value = c; $("#cPrev").style.background = c;
    if (o != null) { $("#cOp").value = Math.round(o * 100); $("#cOpV").textContent = Math.round(o * 100) + "%"; }
    $$(".swatches button").forEach(b => b.classList.toggle("sel", b.dataset.c.toLowerCase() === c));
  }
  $("#panel").addEventListener("click", e => { const b = e.target.closest(".swatches button"); if (b) { setPicker(b.dataset.c); applyColour(); } });
  $("#cPick").addEventListener("input", e => setPicker(e.target.value));
  $("#cHex").addEventListener("change", e => { let v = e.target.value.trim(); if (!v.startsWith("#")) v = "#" + v; if (/^#[0-9a-f]{6}$/i.test(v)) setPicker(v); else e.target.value = $("#cPick").value; });
  $("#cOp").addEventListener("input", e => { $("#cOpV").textContent = e.target.value + "%"; if (cur && colors[cur]) { colors[cur].o = e.target.value / 100; paint(cur); clearTimeout(window._opT); window._opT = setTimeout(() => Sync.save(cur), 400); } });
  function colourOf() { return { c: $("#cHex").value, o: $("#cOp").value / 100 }; }
  function remember(c) { recent = [c, ...recent.filter(x => x !== c)].slice(0, 10); store.set("recent", recent); renderRecent(); }
  function applyColour() {
    if (!cur) return;
    switchToCustom(); colors[cur] = colourOf(); Sync.save(cur); paint(cur); remember(colors[cur].c);
  }
  function switchToCustom() { const b = $('#mapMode button[data-mode="custom"]'); if (!b.classList.contains("on")) b.click(); }
  $("#cApply").onclick = applyColour;
  $("#cBlock").onclick = () => {
    if (!cur) return; const p = byId[cur]; if (!p.block) return toast("This parcel has no block");
    switchToCustom(); const c = colourOf(); const ids = [];
    M.plots.forEach(q => { if (q.block === p.block && q.kind === p.kind) { colors[q.id] = { ...c }; paint(q.id); ids.push(q.id); } });
    const n = ids.length; Sync.save(...ids); remember(c.c); toast(`Coloured ${n} parcels in ${blockOf(p)}`);
  };
  $("#cClear").onclick = () => { if (!cur) return; delete colors[cur]; Sync.save(cur); paint(cur); };

  // ---------- search ----------
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
  const indexAll = () => M.plots.filter(p => p.kind !== "unnumbered" || labels[p.id]).map(p => ({ p, keys: [norm(p.pid), norm(p.no), norm(titleOf(p)), norm(p.name || ""), norm(p.owner_src || ""), norm((p.block || "") + p.no), norm(labels[p.id] || ""), norm((p.block || "") + (labels[p.id] || ""))] }));
  let sel = -1;
  $("#q").addEventListener("input", e => {
    const q = norm(e.target.value), ul = $("#qres"); sel = -1;
    if (!q) { ul.classList.remove("on"); return; }
    const index = indexAll(); const hits = index.filter(x => x.keys.some(k => k === q)).concat(index.filter(x => !x.keys.some(k => k === q) && x.keys.some(k => k && k.includes(q)))).slice(0, 14);
    ul.innerHTML = hits.length ? hits.map(h => `<li data-id="${h.p.id}"><span>${esc(titleOf(h.p))}</span><small>${esc(blockOf(h.p))}</small></li>`).join("") : `<li><small>No plot found</small></li>`;
    ul.classList.add("on");
  });
  $("#q").addEventListener("keydown", e => {
    const items = $$("#qres li[data-id]");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length; items.forEach((li, i) => li.classList.toggle("sel", i === sel)); }
    if (e.key === "Enter" && items.length) pick((items[sel] || items[0]).dataset.id);
  });
  $("#qres").addEventListener("click", e => { const li = e.target.closest("li[data-id]"); if (li) pick(li.dataset.id); });
  document.addEventListener("click", e => { if (!e.target.closest(".search")) $("#qres").classList.remove("on"); });
  function pick(id) { $("#qres").classList.remove("on"); $("#q").blur(); show("map"); setTimeout(() => { select(id); focusPlot(id); }, 60); }
  window.VSF_pick = pick;

  // ---------- plots & ownership table ----------
  const blocks = [...new Set(plotsOnly.map(p => p.block))];
  $("#fBlock").innerHTML += blocks.map(b => `<option>${esc(b)}</option>`).join("");
  function renderStats() {
    const n = Object.fromEntries(STATUSES.map(([s]) => [s, 0])); let unset = 0;
    plotsOnly.forEach(p => { const s = records[p.pid]?.status; if (n[s] != null) n[s]++; else unset++; });
    const shown = [["Plots", plotsOnly.length]].concat(STATUSES.filter(([s]) => n[s] || ["Available", "Booked", "Sold", "Sold Back"].includes(s)).map(([s, c]) => [s, n[s], c]), [["Not set", unset]]);
    $("#stats").innerHTML = shown.map(([k, v, c]) => `<div${c ? ` style="--c:${c}"` : ""}><b>${v}</b><small>${k}</small></div>`).join("");
  }
  function renderTable() {
    renderStats();
    const q = norm($("#fq").value), fb = $("#fBlock").value, fs = $("#fStatus").value;
    const rows = plotsOnly.filter(p => {
      const r = records[p.pid] || {};
      if (fb && p.block !== fb) return false;
      if (fs === "-" ? r.status : fs && r.status !== fs) return false;
      if (q && ![p.pid, p.no, r.owner, r.notes].some(v => norm(v || "").includes(q))) return false;
      return true;
    });
    const dis = admin ? "" : "disabled";
    $("#ptable tbody").innerHTML = rows.map(p => {
      const r = records[p.pid] || {};
      return `<tr data-pid="${esc(p.pid)}"><td><b>${esc(p.pid)}</b></td><td>${esc(p.block)}</td><td>${esc(p.no)}</td><td>${esc(p.src.join(" · ")) || "—"}</td>
      <td><select data-k="status" ${dis}>${statusOpts(r.status, "—")}</select></td>
      <td><input data-k="owner" value="${esc(r.owner || "")}" placeholder="—" ${dis}></td>
      <td><input data-k="amount" value="${esc(r.amount || "")}" placeholder="—" inputmode="numeric" ${dis}></td>
      <td><span class="pill ${needsCheck(p) ? "warn" : ""}">${needsCheck(p) ? "Check" : "OK"}</span></td>
      <td><button class="linkbtn" data-goto="${p.id}">Map →</button></td></tr>`;
    }).join("") || `<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:30px">No plots match.</td></tr>`;
    renderEnquiries();
  }
  ["#fq", "#fBlock", "#fStatus"].forEach(s => $(s).addEventListener("input", renderTable));
  $("#ptable").addEventListener("change", e => {
    const el = e.target.closest("[data-k]"); if (!el || !admin) return;
    const pid = el.closest("tr").dataset.pid; const r = records[pid] || {};
    const v = el.value.trim(); if (v) r[el.dataset.k] = v; else delete r[el.dataset.k];
    if (Object.keys(r).length) records[pid] = r; else delete records[pid];
    Sync.save(plotsOnly.find(q => q.pid === pid).id); renderStats(); paintAll(); toast(`Saved ${pid}`);
  });
  $("#ptable").addEventListener("click", e => { const b = e.target.closest("[data-goto]"); if (b) pick(b.dataset.goto); });

  const csvCell = v => /[",\n]/.test(v = String(v ?? "")) ? `"${v.replace(/"/g, '""')}"` : v;
  $("#exportCsv").onclick = () => {
    const head = ["plot_id", "block", "plot_no", "kind", "source_size", "status", "owner", "amount", "size", "sale_date", "notes", "verification"];
    const lines = [head.join(",")].concat(plotsOnly.map(p => { const r = records[p.pid] || {}; return [p.pid, p.block, p.no, p.kind, p.src.join(" "), r.status, r.owner, r.amount, r.size, r.date, r.notes, p.status].map(csvCell).join(","); }));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv" }));
    a.download = "VSF_Plot_Ownership.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  function parseCSV(text) {
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
      else if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  $("#importCsv").addEventListener("change", async e => {
    const f = e.target.files[0]; if (!f || !admin) return;
    const rows = parseCSV((await f.text()).replace(/^﻿/, "")); const h = rows.shift().map(s => s.trim().toLowerCase());
    const ix = k => h.indexOf(k); const known = new Set(plotsOnly.map(p => p.pid)); let n = 0, skipped = 0; const touched = [];
    rows.forEach(r => {
      const pid = r[ix("plot_id")]?.trim(); if (!pid) return; if (!known.has(pid)) { skipped++; return; }
      const rec = {}; [["status", "status"], ["owner", "owner"], ["amount", "amount"], ["size", "size"], ["date", "sale_date"], ["notes", "notes"]].forEach(([k, c]) => { const v = ix(c) >= 0 ? (r[ix(c)] || "").trim() : ""; if (v) rec[k] = v; });
      if (Object.keys(rec).length) { records[pid] = rec; n++; touched.push(plotsOnly.find(q => q.pid === pid).id); }
    });
    Sync.save(...touched); renderTable(); paintAll(); e.target.value = "";
    toast(`Imported ${n} plots${skipped ? `, ${skipped} unknown plot IDs skipped` : ""}`);
  });

  // ---------- amenities ----------
  const ICON = {
    club: '<path d="M8 28V16l12-8 12 8v12" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linejoin="round"/><path d="M16 28v-7h8v7" stroke="currentColor" stroke-width="2.4" fill="none"/>',
    leaf: '<path d="M20 6c9 7 9 17 0 28C11 23 11 13 20 6z" stroke="currentColor" stroke-width="2.4" fill="none"/><path d="M20 10v22" stroke="currentColor" stroke-width="2"/>',
    paw: '<circle cx="13" cy="15" r="3" fill="currentColor"/><circle cx="20" cy="11" r="3" fill="currentColor"/><circle cx="27" cy="15" r="3" fill="currentColor"/><path d="M12 28c0-6 4-9 8-9s8 3 8 9c0 3-4 2-8 2s-8 1-8-2z" fill="currentColor"/>',
    bird: '<path d="M6 22c6 0 8-8 14-8 4 0 6 3 6 3l8-2-6 5c0 6-6 10-12 10-5 0-8-3-10-8z" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linejoin="round"/><circle cx="24" cy="17" r="1.2" fill="currentColor"/>',
    rock: '<path d="M6 30l6-10 6 4 6-12 10 18z" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linejoin="round"/>',
    rabbit: '<path d="M15 8c-2 4-1 9 2 11M24 8c2 4 1 9-2 11" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/><ellipse cx="20" cy="25" rx="8" ry="7" stroke="currentColor" stroke-width="2.4" fill="none"/>',
    cottage: '<path d="M6 20L20 8l14 12M10 18v14h20V18" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linejoin="round"/><rect x="17" y="24" width="6" height="8" fill="currentColor"/>',
    hen: '<path d="M12 30c-4-6-2-14 6-16 2-4 6-5 8-2l4 1-3 2c2 6-1 15-15 15z" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linejoin="round"/>',
    horse: '<path d="M10 32l2-10c-3-3-2-8 2-10l6-4 6 2 4 6-3 2-4-2-2 6 2 10" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linejoin="round"/>',
    gate: '<path d="M6 32V12M34 32V12M4 12q16-10 32 0" stroke="currentColor" stroke-width="2.4" fill="none"/><path d="M12 32V20h16v12" stroke="currentColor" stroke-width="2" fill="none"/>'
  };
  const DESC = {
    clubhouse: "Community club house: lounge, indoor games and an events hall for owners and guests.",
    ayurveda: "Ayurveda therapy centre with treatment rooms and a herbal garden.",
    pets: "Fenced, shaded park where pets can run freely.", birds: "Aviary-style birds park with native trees and nesting boxes.",
    garden: "Landscaped rock garden with walking paths and seating.", cottage: "Luxury cottage stay set among the plantation.",
    poultry: "Country poultry farm for fresh, farm-raised eggs.", generic: "Shared green space.",
    pool: "Swimming pool with a sun deck.", gym: "Open-air and indoor fitness studio.", kids: "Children's play area with slides and swings.",
    temple: "Small temple / prayer space.", yoga: "Covered yoga and meditation pavilion.", cafe: "Farm café serving fresh, local produce.",
    sports: "Multi-sport court for football, badminton and cricket nets.", track: "Shaded walking and jogging track around the green.",
    tower: "Watch tower with a view across the plantation.", campfire: "Campfire circle and barbecue area for evenings.",
    organic: "Organic vegetable plots that owners can farm.", gazebo: "Gazebo and party lawn.", parking: "Visitor parking.",
    gate: "Grand entrance arch with a security cabin.", water: "Rainwater-harvesting pond with lilies.", solar: "Solar park powering street lights and pumps.",
    goshala: "Goshala (cow shelter) with native breeds.", rabbit: "Rabbit farm with hutches and a fenced run.", sandalwood: "Sandalwood nursery that raises saplings for the plantation.",
    meditation: "Quiet meditation garden by the water.", amphitheatre: "Open-air amphitheatre for cultural events.",
  };
  const NAMES = { kids: "Kids' Play Area", pool: "Swimming Pool", gym: "Fitness Studio", yoga: "Yoga Pavilion", cafe: "Farm Café", sports: "Sports Court", track: "Walking Track",
    tower: "Watch Tower", campfire: "Campfire Circle", organic: "Organic Farm Plots", gazebo: "Gazebo & Party Lawn", goshala: "Goshala", sandalwood: "Sandalwood Nursery",
    meditation: "Meditation Garden", amphitheatre: "Amphitheatre", temple: "Temple", water: "Lotus Pond", solar: "Solar Park", parking: "Visitor Parking", gate: "Entrance Arch & Security" };
  const PROPOSED = ["gate", "pool", "gym", "kids", "yoga", "cafe", "sports", "track", "tower", "campfire", "organic", "gazebo", "goshala", "sandalwood", "meditation", "amphitheatre", "temple", "water", "solar", "parking"];
  function renderAmenities() {
    const onMap = M.plots.map(p => ({ p, a: amenityOf(p) })).filter(x => x.a);
    const placed = new Set(onMap.map(x => x.a.type));
    const card = (type, name, d, p, tag) => `<article class="card amen"><div class="art render">${ART.svg(type)}</div><div class="body">${tag ? `<span class="tag">${tag}</span>` : ""}<h3>${esc(name)}</h3><p>${esc(d)}</p>${p ? `<button class="ghost" data-goto="${p.id}">Show on map</button>` : ""}</div></article>`;
    $("#amenGrid").innerHTML =
      `<h2 class="grid-h">On the layout map</h2>` +
      onMap.map(({ p, a }) => card(a.type, a.name, (DESC[a.type] || "") + (p.kind === "plot" ? ` Marked on plot ${p.no}, survey ${p.block}.` : ""), p, a.src ? "On source map" : "Assigned")).join("") +
      `<h2 class="grid-h">More amenities <small>proposed · not yet marked on the layout</small></h2>` +
      PROPOSED.filter(t => !placed.has(t)).map(t => card(t, NAMES[t], DESC[t], null, "Proposed")).join("");
  }
  renderAmenities();
  $("#amenGrid").addEventListener("click", e => { const b = e.target.closest("[data-goto]"); if (b) pick(b.dataset.goto); });

  // ---------- gallery ----------
  let gallery = store.get("gallery", []);
  function renderGallery() {
    const g = $("#gGrid");
    if (!gallery.length) { g.innerHTML = `<div class="empty"><b>No photos yet</b>${admin ? "Use “Add photos” to upload pictures of the land, plantation and amenities." : "Photos of the farm will appear here."}</div>`; return; }
    g.innerHTML = gallery.map((src, i) => `<figure data-i="${i}"><img src="${src}" alt="Farm photo ${i + 1}" loading="lazy">${admin ? `<button data-del="${i}">Remove</button>` : ""}</figure>`).join("");
  }
  $("#gGrid").addEventListener("click", e => {
    const del = e.target.closest("[data-del]");
    if (del) { gallery.splice(+del.dataset.del, 1); store.set("gallery", gallery); renderGallery(); return; }
    const f = e.target.closest("figure"); if (f) { $("#lightbox img").src = gallery[+f.dataset.i]; $("#lightbox").hidden = false; }
  });
  $("#lightbox").onclick = () => $("#lightbox").hidden = true;
  $("#gAdd").addEventListener("change", async e => {
    for (const file of e.target.files) {
      const url = await new Promise(res => { const img = new Image(); img.onload = () => { const s = Math.min(1, 1400 / Math.max(img.width, img.height)); const c = document.createElement("canvas"); c.width = img.width * s; c.height = img.height * s; c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL("image/jpeg", .82)); URL.revokeObjectURL(img.src); }; img.src = URL.createObjectURL(file); });
      gallery.push(url);
      if (!store.set("gallery", gallery)) { gallery.pop(); break; }
    }
    e.target.value = ""; renderGallery();
  });

  // ---------- session from the entry gate (developer / editor / viewer) ----------
  function setAdmin(on) {
    admin = on; document.body.classList.toggle("admin", on);
    if (cur) select(cur); if ($("#view-plots").classList.contains("on")) renderTable(); renderGallery();
  }
  const devBtn = document.createElement("button");
  devBtn.className = "ghost dev-btn"; devBtn.type = "button"; devBtn.hidden = true; devBtn.innerHTML = `Admin console`;
  $("#loginBtn").before(devBtn);
  devBtn.onclick = () => { location.href = "/admin/"; };
  function watermark(s) {
    const t = `${s.username} · ${new Date().toLocaleDateString()}`, w = 260, h = 150;
    const svgW = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><text x='10' y='${h / 2}' transform='rotate(-24 ${w / 2} ${h / 2})' font-family='Arial' font-size='13' fill='rgba(21,94,239,0.10)'>${t.replace(/[<&'"]/g, "")}</text></svg>`;
    let el = document.getElementById("wm"); if (!el) { el = document.createElement("div"); el.id = "wm"; el.setAttribute("aria-hidden", "true"); $("#mapwrap").appendChild(el); }
    el.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svgW)}")`;
  }
  function applySession() {
    const s = window.VSF_SESSION;
    $("#loginBtn").textContent = s ? "Log out" : "Login";
    $("#loginBtn").title = s ? `Signed in as ${s.username} (${s.role})` : "";
    devBtn.hidden = !(s && (s.admin || s.role === "auditor"));
    document.body.classList.toggle("no-money", !!(s && !s.canSeeMoney)); document.body.classList.toggle("role-viewer", !!(s && s.role === "viewer"));
    if (s) watermark(s);
    setAdmin(!!(s && s.editor));
  }
  $("#loginBtn").onclick = () => { if (window.VSF_GATE) window.VSF_GATE.logout(); };
  window.addEventListener("vsf:requests", e => { const b = devBtn.querySelector(".badge-n"), n = e.detail.pending; b.hidden = !n; b.textContent = n; });
  window.addEventListener("vsf:notify", e => toast(e.detail.text));
  applySession();

  // ---------- enquiries ----------
  $("#enquireBtn").onclick = () => $("#dlgEnq").showModal();
  $("#enqForm").addEventListener("submit", e => {
    if (e.submitter?.value === "cancel") { store.set("enqSeen", 1); return; }
    const f = e.target, d = Object.fromEntries(new FormData(f)); d.at = new Date().toISOString();
    const list = store.get("enquiries", []); list.unshift(d); store.set("enquiries", list); store.set("enqSeen", 1);
    f.reset(); toast("Thank you! Our team will contact you.");
  });
  function renderEnquiries() {
    const list = store.get("enquiries", []);
    $("#enqList").innerHTML = list.length ? list.map(d => `<div><b>${esc(d.name)}</b> · ${esc(d.phone)} ${d.email ? "· " + esc(d.email) : ""}<br><small>${esc(d.interest || "")} · ${new Date(d.at).toLocaleString()}</small></div>`).join("") : `<div class="empty" style="padding:20px">No enquiries saved on this device yet.</div>`;
  }

  // ---------- entering from the forest ----------
  function openApp(animated) {
    const app = $("#app"); app.hidden = false;
    requestAnimationFrame(() => {
      app.classList.add("on"); fit();
      if (animated) { gAll.classList.add("draw"); $$(".ln", gAll).forEach((p, i) => p.style.animationDelay = i * 140 + "ms"); setTimeout(() => gAll.classList.remove("draw"), 3400); }
      const hash = location.hash.slice(1);
      if (["plots", "amenities", "gallery"].includes(hash)) show(hash);
    });
  }
  window.addEventListener("vsf:enter", () => setTimeout(() => openApp(true), 500));
  if (window.VSF_ENTERED) setTimeout(() => openApp(true), 500);   // the intro finished before this script loaded
  // ---------- command API used by the assistant (chat.js) ----------
  const cssColour = (() => { const c = document.createElement("canvas").getContext("2d"); return v => { c.fillStyle = "#010203"; c.fillStyle = String(v || "").replace(/\s+/g, ""); const out = c.fillStyle; return out === "#010203" && !/^#?010203$/i.test(v) ? null : out; }; })();
  window.VSF_API = {
    plots: M.plots, statuses: STATUSES.map(s => s[0]),
    canEdit: () => admin,
    blocks: () => [...new Set(plotsOnly.filter(p => p.kind === "plot").map(p => p.block))],
    get(id) { return byId[id] || M.plots.find(p => p.pid === id) || null; },
    labelOf: id => labelOf(byId[id]),
    info(id) { const p = byId[id]; if (!p) return null; const r = records[p.pid] || {};
      return { plot_id: p.pid, block: p.block, survey: p.survey, number_on_source: p.label || null, number_shown: labelOf(p) || null, kind: p.kind, size: p.src.join(" / "), name_on_map: p.owner_src || p.name || null,
               status: r.status || null, owner: r.owner || null, amount: r.amount || null, colour: colors[id]?.c || null }; },
    find(text) {
      const q = norm(text); if (!q) return [];
      return M.plots.filter(p => p.kind !== "survey-parcel").filter(p => [p.pid, (p.block || "") + "-" + labelOf(p), p.owner_src, p.name, records[p.pid]?.owner].some(v => v && norm(v) === q))
        .concat(M.plots.filter(p => p.owner_src && norm(p.owner_src).includes(q) || (records[p.pid]?.owner && norm(records[p.pid].owner).includes(q)))).filter((p, i, a) => a.indexOf(p) === i).slice(0, 20);
    },
    colour: cssColour,
    setColor(id, c, o) { const hex = cssColour(c); if (!hex) throw new Error(`"${c}" is not a colour I know`); switchToCustom(); colors[id] = { c: hex, o: o ?? (colors[id]?.o ?? .7) }; paint(id); remember(hex); Sync.save(id); if (cur === id) select(id); return hex; },
    clearColor(id) { delete colors[id]; paint(id); Sync.save(id); },
    setStatus(id, s) { const st = STATUSES.find(x => x[0].toLowerCase() === String(s).toLowerCase()); if (!st && s) throw new Error(`Unknown status "${s}"`); const p = byId[id], r = { ...(records[p.pid] || {}) };
      if (st) r.status = st[0]; else delete r.status; if (Object.keys(r).length) records[p.pid] = r; else delete records[p.pid]; Sync.save(id); paint(id); renderStats(); if (cur === id) select(id); return st && st[0]; },
    setDetails(id, d) { const p = byId[id], r = { ...(records[p.pid] || {}) }; ["owner", "amount", "size", "date", "notes"].forEach(k => { if (d[k] != null && d[k] !== "") r[k] = String(d[k]); });
      records[p.pid] = r; Sync.save(id); if (cur === id) select(id); },
    setLabel: (id, v) => setLabel(id, v),
    colourBlock(block, c) { const hex = cssColour(c); if (!hex) throw new Error(`"${c}" is not a colour I know`); switchToCustom(); const ids = plotsOnly.filter(p => p.block === block && p.kind === "plot").map(p => p.id);
      ids.forEach(id => { colors[id] = { c: hex, o: .7 }; paint(id); }); Sync.save(...ids); remember(hex); return ids.length; },
    focus(id) { pick(id); },
    showStatusColours() { const b = $('#mapMode button[data-mode="status"]'); if (!b.classList.contains("on")) b.click(); },
    counts() { const n = {}; plotsOnly.forEach(p => { const s = records[p.pid]?.status || "Not set"; n[s] = (n[s] || 0) + 1; }); return n; },
  };
  window.dispatchEvent(new CustomEvent("vsf:api"));

  // after the entry gate: apply the session, start shared data, honour deep links (#map skips the farm intro)
  function afterUnlock() {
    applySession();
    Sync.start();
  }
  if (window.VSF_LOCKED) window.addEventListener("vsf:unlocked", afterUnlock, { once: true }); else afterUnlock();
})();

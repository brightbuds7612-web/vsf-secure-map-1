/* VSF Admin Console. Every action is enforced again on the server; this only draws it. */
(function () {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ROLE = { superadmin: "Super admin", admin: "Company admin", editor: "Editor", sales: "Sales agent", viewer: "Viewer", auditor: "Auditor" };
  const ROLE_HELP = { admin: "manages people and codes", editor: "full access to change plots", sales: "books plots; can't see amounts", viewer: "looks at the map only", auditor: "reads everything, changes nothing" };
  const STATUS_ALL = ["Available", "On Hold", "Booked", "Agreement Done", "Registered", "Sold", "Sold Back", "Resale", "Cancelled", "Not for Sale"];
  async function api(method, url, body) {
    const r = await fetch(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-VSF": "1" }, body: body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch (_) {}
    if (r.status === 401) { location.href = "/"; throw new Error("Signed out"); }
    if (!r.ok) throw new Error(j.error || "Something went wrong.");
    return j;
  }
  const get = u => api("GET", u), post = (u, b) => api("POST", u, b || {}), patch = (u, b) => api("PATCH", u, b);
  function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("on"); clearTimeout(el._h); el._h = setTimeout(() => el.classList.remove("on"), 3200); }
  const when = iso => { if (!iso) return "—"; const d = typeof iso === "number" ? iso : Date.parse(iso), s = (Date.now() - d) / 1000;
    if (s < 60) return "just now"; if (s < 3600) return Math.floor(s / 60) + " min ago"; if (s < 86400) return Math.floor(s / 3600) + " h ago"; return new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); };
  const date = iso => iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";
  const device = ua => { ua = ua || ""; const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone / iPad" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Device";
    const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : ""; return `${br} on ${os}`.trim(); };
  const pill = (t, k) => `<span class="pill ${k || ""}">${esc(t)}</span>`;

  // ---------- dialog ----------
  function dialog({ title, body, ok = "OK", cancel = "Cancel", danger = false, onOk }) {
    return new Promise(res => {
      const d = $("#dlg"); $("#dlgTitle").textContent = title; $("#dlgBody").innerHTML = body;
      $("#dlgBtns").innerHTML = (cancel ? `<button class="btn ghost" value="cancel" type="submit">${esc(cancel)}</button>` : "") + `<button class="btn ${danger ? "danger" : ""}" value="ok" type="submit">${esc(ok)}</button>`;
      d.onclose = async () => { if (d.returnValue === "ok" && onOk) { try { await onOk(); } catch (e) { toast(e.message); } } res(d.returnValue === "ok"); };
      d.returnValue = ""; d.showModal(); $("#dlgBtns .btn:last-child").focus();
    });
  }
  const confirmAct = (title, text, ok, danger = true) => dialog({ title, body: `<p>${text}</p>`, ok, danger });
  const showSecret = (title, intro, secret, note) => dialog({ title, body: `<p>${intro}</p><div class="secret">${esc(secret)}</div><p class="note">${note || "Shown only once. Copy it now."}</p>`, ok: "Done", cancel: "" });
  function download(name, text, type = "text/csv") { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); }

  // ---------- boot ----------
  let me = null, isSuper = false, canWrite = false;
  async function boot() {
    try { me = await get("/api/me"); } catch (_) { return; }
    if (!me.signedIn || me.stage !== "full") { location.href = "/"; return; }
    const r = me.user.role; isSuper = r === "superadmin"; canWrite = r === "superadmin" || r === "admin";
    if (!["superadmin", "admin", "auditor"].includes(r)) { $("#gateMsg").hidden = false; $("#gateMsg").innerHTML = `<div><h1>No access</h1><p>Your role (${esc(ROLE[r])}) can't open the admin console.</p><p><a href="/#map">Back to the map</a></p></div>`; return; }
    $("#shell").hidden = false; $$(".super").forEach(a => a.hidden = !isSuper);
    $("#who").textContent = `${me.user.first || me.user.username} · ${ROLE[r]}`;
    $("#signOut").onclick = async () => { try { await post("/api/logout"); } catch (_) {} location.href = "/"; };
    await loadCompanyBar(); route(); live();
  }
  async function loadCompanyBar() {
    const o = await get("/api/admin/overview"); $("#coName").textContent = o.company ? o.company.name : "No company yet";
    const sel = $("#coSel");
    if (isSuper && o.companies.length > 1) { sel.hidden = false; $("#coName").hidden = true; sel.innerHTML = o.companies.map(c => `<option value="${c.id}" ${o.company && c.id === o.company.id ? "selected" : ""}>${esc(c.name)}</option>`).join("");
      sel.onchange = async () => { await post(`/api/admin/companies/${sel.value}/open`); await loadCompanyBar(); route(); toast("Switched company"); }; }
    else { sel.hidden = true; $("#coName").hidden = false; }
    const n = o.approvals || 0, c = $("#nApprovals"); c.hidden = !n; c.textContent = n;
    return o;
  }
  async function live() {
    let mode = "sse"; try { mode = (await get("/api/status")).live || "sse"; } catch (_) {}
    if (mode === "poll") {      // Netlify: check in every 20 s while the tab is visible
      let lastId = -1;
      const tick = async () => { if (document.hidden) return; try { const r = await get("/api/poll?after=" + lastId);
        if (lastId >= 0 && r.events.length) { r.events.forEach(e => e.kind === "notify" && toast(e.text)); loadCompanyBar(); if (["overview", "people", "approvals", "licences"].includes(cur)) route(); }
        lastId = r.lastId; } catch (_) {} };
      tick(); setInterval(tick, 20000); document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
      return;
    }
    const es = new EventSource("/api/events");
    es.addEventListener("notify", e => { const m = JSON.parse(e.data); toast(m.text); loadCompanyBar(); if (["overview", "people", "approvals", "licences"].includes(cur)) route(); });
    es.addEventListener("kick", () => { es.close(); location.href = "/"; });
  }

  // ---------- router ----------
  let cur = "overview";
  const SECTIONS = { overview, licences, people, sessions, approvals, audit, companies, settings, account };
  async function route() {
    cur = (location.hash || "#overview").slice(1); if (!SECTIONS[cur] || ((cur === "companies" || cur === "settings") && !isSuper)) cur = "overview";
    $$("#nav a").forEach(a => a.classList.toggle("on", a.dataset.sec === cur));
    const v = $("#view"); v.innerHTML = `<div class="empty">Loading…</div>`;
    try { await SECTIONS[cur](v); } catch (e) { v.innerHTML = `<div class="callout bad">${esc(e.message)}</div>`; }
  }
  addEventListener("hashchange", () => { route(); $("#view").focus({ preventScroll: true }); });

  // ---------- overview ----------
  async function overview(v) {
    const o = await get("/api/admin/overview"), s = o.seats;
    if (!o.company) { v.innerHTML = `<h1>Welcome, ${esc(me.user.first || me.user.username)}</h1><p class="lede">Create the first company to start issuing licence codes.</p>${isSuper ? `<a class="btn" href="#companies">Create a company</a>` : ""}`; return; }
    const used = s.active, pct = Math.round(100 * (s.active + s.unused) / s.limit), exp = o.company.expires_at, days = exp ? Math.ceil((Date.parse(exp) - Date.now()) / 864e5) : null;
    v.innerHTML = `<h1>Overview</h1><p class="lede">${esc(o.company.name)} · licence ${o.company.status === "active" ? pill("Active", "ok") : pill("Suspended", "bad")} ${days != null ? `· ${days > 0 ? `expires in ${days} days (${date(exp)})` : "expired"}` : ""}</p>
      <div class="grid4">
        <div class="card tile"><span class="k">Seats</span><span class="v">${used} <small class="sub">of ${s.limit}</small></span><div class="meter" aria-label="${pct}% of seats issued"><i style="width:${Math.min(100, pct)}%"></i></div><span class="s">${s.unused} codes waiting · ${s.free} free</span></div>
        <div class="card tile"><span class="k">People</span><span class="v">${o.users}</span><span class="s">active accounts</span></div>
        <div class="card tile"><span class="k">Online now</span><span class="v">${o.online}</span><span class="s">${o.sessions} signed-in devices</span></div>
        <div class="card tile"><span class="k">Approvals</span><span class="v">${o.approvals}</span><span class="s">${o.approvals ? `<a href="#approvals">Review now</a>` : "nothing waiting"}</span></div>
      </div>
      <div class="card" style="margin-top:16px"><div class="spread"><h2>Recent activity</h2><a href="#audit">Full audit log</a></div>
        <div class="feed">${o.recent.map(a => `<div><span class="sub">${esc(when(a.at))}</span><span><b>${esc(a.username || "system")}</b> ${esc(actionText(a.action))} ${a.detail ? `<span class="sub">${esc(detailText(a.detail))}</span>` : ""}</span></div>`).join("") || `<p class="empty">No activity yet.</p>`}</div></div>
      ${canWrite ? `<div class="row" style="margin-top:16px"><a class="btn" href="#licences">Issue licence codes</a><button class="btn ghost" id="allOut" type="button">Sign everyone out</button></div>` : ""}`;
    $("#allOut")?.addEventListener("click", async () => { if (await confirmAct("Sign everyone out?", "Every person in this company is signed out immediately on all devices. They can sign in again.", "Sign everyone out")) { const r = await post("/api/admin/sessions/revoke-all"); toast(`${r.sessions} devices signed out`); route(); } });
  }
  const ACTIONS = { "login.ok": "signed in", "login.fail": "failed to sign in", "login.locked": "was locked after wrong passwords", "login.totp_fail": "entered a wrong authenticator code", "logout": "signed out",
    "join": "joined with a licence code", "join.bad_code": "tried an invalid licence code", "plot.update": "changed a plot", "approval.requested": "asked for approval", "approval.approve": "approved a change", "approval.reject": "rejected a change",
    "licences.create": "issued licence codes", "licence.revoke": "revoked a licence", "user.block": "blocked a person", "user.unblock": "unblocked a person", "user.role": "changed a role", "user.reset_password": "reset a password",
    "user.reset_2fa": "reset two-factor sign-in", "user.signout": "signed a person out", "user.remove": "removed a person", "session.revoke": "signed out a device", "session.revoke_all": "signed everyone out",
    "password.changed": "changed their password", "password.reset_self": "reset their password with the authenticator", "2fa.enabled": "turned on two-factor sign-in", "company.create": "created a company", "company.update": "updated a company",
    "company.suspend": "suspended a company", "settings.update": "changed security settings", "backup.download": "downloaded a backup", "audit.export": "exported the audit log", "setup.superadmin": "set up the developer account", "recovery.cli": "was recovered from the server console" };
  const actionText = a => ACTIONS[a] || a;
  const detailText = d => { try { const o = JSON.parse(d); return Object.entries(o).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · "); } catch (_) { return d; } };

  // ---------- licence codes ----------
  async function licences(v) {
    const L = await get("/api/admin/licences"), s = L.seats;
    if (!s) { v.innerHTML = `<h1>Licence codes</h1><div class="callout warn">Create a company first.</div>`; return; }
    v.innerHTML = `<h1>Licence codes</h1><p class="lede">Each code lets one person create an account, once. Codes are shown only when you create them; the system keeps only a scrambled fingerprint.</p>
      <div class="grid4" style="margin-bottom:16px"><div class="card tile"><span class="k">Seat limit</span><span class="v">${s.limit}</span></div><div class="card tile"><span class="k">In use</span><span class="v">${s.active}</span></div><div class="card tile"><span class="k">Waiting to be used</span><span class="v">${s.unused}</span></div><div class="card tile"><span class="k">Free</span><span class="v">${s.free}</span></div></div>
      ${canWrite ? `<form class="card form" id="gen" style="margin-bottom:16px"><label class="f">How many<input id="gCount" type="number" min="1" max="${Math.max(1, s.free)}" value="${Math.min(10, Math.max(1, s.free))}"></label>
        <label class="f">Role<select id="gRole">${["viewer", "sales", "editor", "auditor", "admin"].map(r => `<option value="${r}">${ROLE[r]}: ${ROLE_HELP[r]}</option>`).join("")}</select></label>
        <label class="f">Code valid for<select id="gDays"><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option><option value="365">1 year</option></select></label>
        <label class="f">Label (optional)<input id="gLabel" maxlength="60" placeholder="e.g. Sales team, March"></label>
        <button class="btn" ${s.free < 1 ? "disabled" : ""}>Create codes</button></form>` : ""}
      <div class="spread"><h2>All codes</h2><span class="sub">${L.licences.length} codes</span></div>
      <div class="tablewrap"><table><thead><tr><th>Code ends with</th><th>Role</th><th>Status</th><th>Used by</th><th>Code expires</th><th>Created</th><th></th></tr></thead><tbody>
      ${L.licences.map(l => `<tr><td class="mono">…${esc(l.hint)}</td><td>${esc(ROLE[l.role])}</td><td>${pill(l.status === "active" ? "In use" : l.status === "unused" ? (l.expires_at && Date.parse(l.expires_at) < Date.now() ? "Expired" : "Waiting") : "Revoked", l.status === "active" ? "ok" : l.status === "unused" ? "info" : "bad")}</td>
        <td>${l.username ? `${esc(l.first || "")} ${esc(l.last || "")} <span class="sub">${esc(l.username)}</span>` : "—"}</td><td>${date(l.expires_at)}</td><td>${date(l.created_at)}</td>
        <td class="num">${canWrite && l.status !== "revoked" ? `<button class="btn ghost sm" data-revoke="${l.id}" data-used="${l.status === "active" ? 1 : 0}">Revoke</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="7" class="empty">No codes yet.</td></tr>`}</tbody></table></div>`;
    $("#gen")?.addEventListener("submit", async e => {
      e.preventDefault(); const btn = e.target.querySelector("button"); btn.disabled = true;
      try {
        const r = await post("/api/admin/licences", { count: +$("#gCount").value, role: $("#gRole").value, days: +$("#gDays").value, label: $("#gLabel").value });
        const csv = "licence_code,role,expires\n" + r.codes.map(c => `${c},${ROLE[r.role]},${r.expires.slice(0, 10)}`).join("\n");
        await dialog({ title: `${r.codes.length} licence codes created`, ok: "I've saved them", cancel: "",
          body: `<p>${esc(ROLE[r.role])} · valid until ${date(r.expires)}. <b>These codes are shown only now.</b> Give one code to each person.</p><div class="codes">${r.codes.map(esc).join("<br>")}</div>
            <div class="row"><button type="button" class="btn ghost sm" id="cpAll">Copy all</button><button type="button" class="btn ghost sm" id="dlCsv">Download CSV</button></div>` });
      } catch (x) { toast(x.message); } finally { route(); }
    });
    $$("[data-revoke]").forEach(b => b.onclick = async () => { const used = b.dataset.used === "1";
      if (await confirmAct("Revoke this code?", used ? "The person using this seat is removed and signed out immediately. The seat becomes free." : "The code stops working. The seat becomes free.", "Revoke")) { await post(`/api/admin/licences/${b.dataset.revoke}/revoke`); toast("Revoked"); route(); } });
  }

  // ---------- people ----------
  async function people(v) {
    const U = await get("/api/admin/users");
    v.innerHTML = `<h1>People</h1><p class="lede">Change roles, sign people out, reset passwords or remove access. Every change takes effect immediately.</p>
      <div class="spread"><input id="q" type="search" placeholder="Search name, username, mobile" aria-label="Search people" style="width:min(320px,100%)"><span class="sub" id="cnt"></span></div>
      <div class="tablewrap"><table><thead><tr><th></th><th>Person</th><th>Role</th><th>Status</th><th>2FA</th><th class="num">Devices</th><th>Last sign-in</th><th></th></tr></thead><tbody id="tb"></tbody></table></div>`;
    const draw = () => { const q = $("#q").value.toLowerCase(), rows = U.filter(u => u.status !== "removed" && (!q || [u.first, u.last, u.username, u.mobile, u.email].some(x => String(x || "").toLowerCase().includes(q))));
      $("#cnt").textContent = `${rows.length} people`;
      $("#tb").innerHTML = rows.map(u => { const self = u.id === me.user.id, sup = u.role === "superadmin";
        return `<tr data-id="${u.id}"><td><span class="dot ${u.online ? "on" : ""}" title="${u.online ? "Online now" : "Offline"}"></span></td>
        <td><b>${esc(u.first || "")} ${esc(u.last || "")}</b><div class="sub mono">${esc(u.username)}</div><div class="sub">${esc(u.mobile || "")}${u.email ? " · " + esc(u.email) : ""}</div></td>
        <td>${canWrite && !self && !sup ? `<select data-role aria-label="Role for ${esc(u.username)}">${["admin", "editor", "sales", "viewer", "auditor"].map(r => `<option value="${r}" ${u.role === r ? "selected" : ""}>${ROLE[r]}</option>`).join("")}</select>` : esc(ROLE[u.role])}</td>
        <td>${u.status === "blocked" ? pill("Blocked", "bad") : u.locked ? pill("Locked", "warn") : pill("Active", "ok")}</td>
        <td>${u.totp_enabled ? pill("On", "ok") : pill("Off")}</td><td class="num">${u.devices}</td><td>${when(u.last_login_at)}</td>
        <td class="num">${canWrite && !self && !sup ? `<div class="row end"><button class="btn ghost sm" data-act="signout">Sign out</button><button class="btn ghost sm" data-act="more">More…</button></div>` : self ? `<span class="sub">you</span>` : ""}</td></tr>`; }).join("") || `<tr><td colspan="8" class="empty">Nobody yet. Issue licence codes to invite people.</td></tr>`; };
    draw(); $("#q").oninput = draw;
    $("#tb").addEventListener("change", async e => { const s = e.target.closest("[data-role]"); if (!s) return; const id = s.closest("tr").dataset.id, u = U.find(x => x.id == id);
      if (await confirmAct("Change role?", `${esc(u.username)} becomes <b>${ROLE[s.value]}</b> and is signed out so the change applies right away.`, "Change role", false)) { await patch(`/api/admin/users/${id}`, { role: s.value }); toast("Role changed"); } route(); });
    $("#tb").addEventListener("click", async e => {
      const b = e.target.closest("[data-act]"); if (!b) return; const id = b.closest("tr").dataset.id, u = U.find(x => x.id == id);
      if (b.dataset.act === "signout") { const r = await post(`/api/admin/users/${id}/signout`); toast(`${u.username}: ${r.sessions} devices signed out`); return route(); }
      const blocked = u.status === "blocked"; moreUser = u;
      await dialog({ title: `${u.first || ""} ${u.last || ""}`.trim() || u.username, ok: "Close", cancel: "",
        body: `<p class="sub mono">${esc(u.username)} · ${ROLE[u.role]}</p><div class="stack">
          <button type="button" class="btn ghost" data-x="${blocked ? "unblock" : "block"}">${blocked ? "Unblock: allow sign-in again" : "Block: sign out now and stop sign-in"}</button>
          <button type="button" class="btn ghost" data-x="reset">Reset password (gives a temporary one)</button>
          ${u.totp_enabled ? `<button type="button" class="btn ghost" data-x="r2fa">Reset two-factor (lost phone)</button>` : ""}
          ${u.locked ? `<button type="button" class="btn ghost" data-x="unlock">Unlock now</button>` : ""}
          <button type="button" class="btn danger" data-x="remove">Remove person and free their seat</button></div>` });
    });
  }
  // one shared click handler for dialog buttons (registered once, so actions never run twice)
  let moreUser = null;
  document.addEventListener("click", async e => {
    if (e.target.id === "cpAll") { navigator.clipboard.writeText($(".codes").innerText).then(() => toast("Copied"), () => toast("Select the codes and copy them")); return; }
    if (e.target.id === "dlCsv") { const rows = $(".codes").innerText.split("\n").filter(Boolean); download(`vsf-licence-codes-${new Date().toISOString().slice(0, 10)}.csv`, "licence_code\n" + rows.join("\n")); return; }
    const x = e.target.closest("#dlg [data-x]"); if (!x || !moreUser) return;
    const u = moreUser, act = x.dataset.x; moreUser = null; $("#dlg").close();
    try {
      if (act === "block" && await confirmAct("Block this person?", `${esc(u.username)} is signed out of every device immediately and cannot sign in until unblocked.`, "Block")) { await patch(`/api/admin/users/${u.id}`, { status: "blocked" }); toast("Blocked"); }
      if (act === "unblock" || act === "unlock") { await patch(`/api/admin/users/${u.id}`, { status: "active" }); toast(act === "unlock" ? "Unlocked" : "Unblocked"); }
      if (act === "reset" && await confirmAct("Reset password?", `${esc(u.username)} is signed out and must choose a new password at the next sign-in.`, "Reset password", false)) { const r = await post(`/api/admin/users/${u.id}/reset-password`); await showSecret("Temporary password", `Give this to ${esc(u.first || u.username)}. They must change it when they sign in.`, r.temp); }
      if (act === "r2fa" && await confirmAct("Reset two-factor?", `${esc(u.username)} is signed out and sets up the authenticator app again at the next sign-in.`, "Reset two-factor", false)) { await post(`/api/admin/users/${u.id}/reset-2fa`); toast("Two-factor reset"); }
      if (act === "remove" && await confirmAct("Remove this person?", `${esc(u.username)} loses access permanently and their seat becomes free. Their history stays in the audit log.`, "Remove")) { await post(`/api/admin/users/${u.id}/remove`); toast("Removed"); }
    } catch (err) { toast(err.message); }
    route();
  });

  // ---------- sessions ----------
  async function sessions(v) {
    const S = await get("/api/admin/sessions");
    v.innerHTML = `<h1>Signed-in devices</h1><p class="lede">Every device that is signed in right now. Signing a device out takes effect immediately.</p>
      ${canWrite ? `<div class="row" style="margin-bottom:12px"><button class="btn ghost" id="allOut">Sign everyone out</button></div>` : ""}
      <div class="tablewrap"><table><thead><tr><th></th><th>Person</th><th>Device</th><th>IP address</th><th>Signed in</th><th>Last active</th><th></th></tr></thead><tbody>
      ${S.map(s => `<tr><td><span class="dot ${s.online ? "on" : ""}"></span></td><td><b>${esc(s.username)}</b> <span class="sub">${esc(ROLE[s.role])}</span></td><td>${esc(device(s.ua))}</td><td class="mono">${esc(s.ip || "")}</td><td>${when(s.created_at)}</td><td>${when(s.last_seen)}</td>
        <td class="num">${s.current ? `<span class="sub">this device</span>` : canWrite ? `<button class="btn ghost sm" data-out="${s.id}">Sign out</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="7" class="empty">Nobody is signed in.</td></tr>`}</tbody></table></div>`;
    $$("[data-out]").forEach(b => b.onclick = async () => { await post(`/api/admin/sessions/${b.dataset.out}/revoke`); toast("Signed out"); route(); });
    $("#allOut")?.addEventListener("click", async () => { if (await confirmAct("Sign everyone out?", "Every person in this company is signed out immediately.", "Sign everyone out")) { const r = await post("/api/admin/sessions/revoke-all"); toast(`${r.sessions} devices signed out`); route(); } });
  }

  // ---------- approvals ----------
  async function approvals(v) {
    const A = await get("/api/admin/approvals"), pend = A.filter(a => a.status === "pending");
    v.innerHTML = `<h1>Approvals</h1><p class="lede">Final sale statuses changed by editors and sales agents wait here for an admin.</p>
      <div class="stack">${pend.map(a => { const b = a.change.before?.rec || {}, n = a.change.after?.rec || {};
        return `<div class="card"><div class="spread"><div><h2 style="margin:0">Plot ${esc(a.plot_id.replace("_", "/"))}</h2><span class="sub">Requested by <b>${esc(a.username)}</b> · ${when(a.created_at)}</span></div>
        ${canWrite ? `<div class="row"><button class="btn ghost" data-dec="reject" data-id="${a.id}">Reject</button><button class="btn" data-dec="approve" data-id="${a.id}">Approve</button></div>` : ""}</div>
        <p>${pill(b.status || "Not set")} → ${pill(n.status || "Not set", "info")} ${n.owner ? `· buyer <b>${esc(n.owner)}</b>` : ""} ${n.amount ? `· ₹ ${esc(n.amount)}` : ""}</p></div>`; }).join("") || `<div class="card empty">Nothing waiting for approval.</div>`}</div>
      ${A.length > pend.length ? `<h2 style="margin-top:24px">Decided</h2><div class="tablewrap"><table><thead><tr><th>Plot</th><th>Change</th><th>By</th><th>Decision</th><th>When</th></tr></thead><tbody>
        ${A.filter(a => a.status !== "pending").map(a => `<tr><td>${esc(a.plot_id.replace("_", "/"))}</td><td>${esc(a.change.after?.rec?.status || "")}</td><td>${esc(a.username)}</td><td>${pill(a.status === "approved" ? "Approved" : "Rejected", a.status === "approved" ? "ok" : "bad")}</td><td>${when(a.decided_at)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
    $$("[data-dec]").forEach(b => b.onclick = async () => { await post(`/api/admin/approvals/${b.dataset.id}`, { decision: b.dataset.dec }); toast(b.dataset.dec === "approve" ? "Approved" : "Rejected"); await loadCompanyBar(); route(); });
  }

  // ---------- audit ----------
  async function audit(v) {
    v.innerHTML = `<h1>Audit log</h1><p class="lede">Every sign-in, change and admin action. Each entry is chained to the one before it, so any edit to past entries is detected.</p>
      <div class="spread"><div class="row"><input id="aq" type="search" placeholder="Search action, person, detail" aria-label="Search audit log" style="width:min(320px,100%)">${isSuper ? `<label class="row note"><input type="checkbox" id="aall"> All companies</label>` : ""}</div>
      <div class="row"><button class="btn ghost" id="verify">Check integrity</button><a class="btn ghost" href="/api/admin/audit.csv" download>Export CSV</a></div></div>
      <div id="vres"></div><div class="tablewrap"><table><thead><tr><th>When</th><th>Person</th><th>What</th><th>Details</th><th>IP</th></tr></thead><tbody id="tb"></tbody></table></div>`;
    const load = async () => { const rows = await get(`/api/admin/audit?q=${encodeURIComponent($("#aq").value)}${$("#aall")?.checked ? "&all=1" : ""}`);
      $("#tb").innerHTML = rows.map(a => `<tr><td title="${esc(a.at)}">${esc(new Date(a.at).toLocaleString())}</td><td>${esc(a.username || "system")}</td><td>${esc(actionText(a.action))}</td><td class="sub">${esc(a.detail ? detailText(a.detail) : "")}</td><td class="mono">${esc(a.ip || "")}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">No entries.</td></tr>`; };
    let t; $("#aq").oninput = () => { clearTimeout(t); t = setTimeout(load, 250); }; $("#aall")?.addEventListener("change", load); await load();
    $("#verify").onclick = async () => { const r = await get("/api/admin/audit/verify"); $("#vres").innerHTML = r.ok ? `<div class="callout ok" style="margin-bottom:12px">Intact: all ${r.checked} entries are unchanged.</div>` : `<div class="callout bad" style="margin-bottom:12px">Tampering detected at entry #${r.brokenAt}. Restore from a backup and investigate.</div>`; };
  }

  // ---------- companies (super admin) ----------
  async function companies(v) {
    const C = await get("/api/admin/companies");
    v.innerHTML = `<h1>Companies</h1><p class="lede">Each customer company has its own seats, licence period, people and map data.</p>
      <form class="card form" id="newCo" style="margin-bottom:16px"><label class="f">Company name<input id="cName" required maxlength="80"></label><label class="f">Seats<input id="cSeats" type="number" min="1" max="10000" value="100"></label>
        <label class="f">Licence valid until<input id="cExp" type="date" value="${new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10)}"></label><button class="btn">Create company</button></form>
      <div class="tablewrap"><table><thead><tr><th>Company</th><th>Status</th><th class="num">Seats used</th><th class="num">People</th><th>Licence until</th><th></th></tr></thead><tbody>
      ${C.map(c => `<tr data-id="${c.id}"><td><b>${esc(c.name)}</b></td><td>${c.status === "active" ? pill("Active", "ok") : pill("Suspended", "bad")}</td><td class="num">${c.seats.active} / ${c.seat_limit}</td><td class="num">${c.users}</td><td>${date(c.expires_at)}</td>
        <td class="num"><div class="row end"><button class="btn ghost sm" data-c="open">Open</button><button class="btn ghost sm" data-c="edit">Edit</button><button class="btn ghost sm" data-c="${c.status === "active" ? "suspend" : "activate"}">${c.status === "active" ? "Suspend" : "Activate"}</button></div></td></tr>`).join("") || `<tr><td colspan="6" class="empty">No companies yet.</td></tr>`}</tbody></table></div>`;
    $("#newCo").onsubmit = async e => { e.preventDefault(); await post("/api/admin/companies", { name: $("#cName").value, seats: +$("#cSeats").value, expires: $("#cExp").value }); toast("Company created"); await loadCompanyBar(); route(); };
    $$("[data-c]").forEach(b => b.onclick = async () => { const id = b.closest("tr").dataset.id, c = C.find(x => x.id == id), k = b.dataset.c;
      if (k === "open") { await post(`/api/admin/companies/${id}/open`); await loadCompanyBar(); location.hash = "#overview"; return; }
      if (k === "suspend" && await confirmAct("Suspend this company?", `Everyone at ${esc(c.name)} is signed out now and cannot sign in until you activate the company again.`, "Suspend")) await patch(`/api/admin/companies/${id}`, { status: "suspended" });
      if (k === "activate") await patch(`/api/admin/companies/${id}`, { status: "active" });
      if (k === "edit") await dialog({ title: `Edit ${c.name}`, ok: "Save", body: `<label class="f">Seats<input id="eSeats" type="number" min="1" max="10000" value="${c.seat_limit}"></label><label class="f">Licence valid until<input id="eExp" type="date" value="${(c.expires_at || "").slice(0, 10)}"></label>`,
        onOk: async () => { await patch(`/api/admin/companies/${id}`, { seats: +$("#eSeats").value, expires: $("#eExp").value }); toast("Saved"); } });
      route(); });
  }

  // ---------- security settings (super admin) ----------
  async function settings(v) {
    const s = await get("/api/admin/settings"), ap = s.approval_statuses.split(",");
    v.innerHTML = `<h1>Security settings</h1><p class="lede">These rules apply to every company.</p>
      <form class="stack" id="sf"><div class="card">
        <div class="switch"><div><b>Two-factor sign-in</b><span>Authenticator app codes at every sign-in</span></div><select id="s2fa"><option value="admins">Required for admins</option><option value="all">Required for everyone</option><option value="none">Developer only</option></select></div>
        <div class="switch"><div><b>Sign out after inactivity</b><span>Minutes without activity</span></div><input id="sIdle" type="number" min="5" max="480" value="${esc(s.idle_minutes)}" style="width:90px"></div>
        <div class="switch"><div><b>Maximum session length</b><span>Hours before signing in again</span></div><input id="sAbs" type="number" min="1" max="168" value="${esc(s.absolute_hours)}" style="width:90px"></div>
        <div class="switch"><div><b>Devices per seat</b><span>Phones or computers one account may use at once</span></div><input id="sDev" type="number" min="1" max="10" value="${esc(s.devices_per_seat)}" style="width:90px"></div>
        <div class="switch"><div><b>Lock after wrong passwords</b><span>Attempts, then minutes locked</span></div><div class="row"><input id="sLa" type="number" min="3" max="20" value="${esc(s.lock_after)}" style="width:70px"><input id="sLm" type="number" min="1" max="1440" value="${esc(s.lock_minutes)}" style="width:80px"></div></div>
      </div>
      <div class="card"><h2>Statuses that need admin approval</h2><p class="note">When a sales agent sets one of these, it waits in Approvals.</p>
        <div class="switch"><div><b>Editors need approval too</b><span>Off: editors have full access and save these statuses directly</span></div><label class="row"><input type="checkbox" id="sEdAp" ${s.editors_need_approval === "1" ? "checked" : ""}> On</label></div>
        <div class="checks">${STATUS_ALL.map(x => `<label><input type="checkbox" value="${esc(x)}" ${ap.includes(x) ? "checked" : ""}> ${esc(x)}</label>`).join("")}</div></div>
      <div class="card"><div class="switch"><div><b>Maintenance mode</b><span>Signs everyone out except the developer and blocks new sign-ins</span></div><label class="row"><input type="checkbox" id="sMaint" ${s.maintenance === "1" ? "checked" : ""}> On</label></div></div>
      <div class="row"><button class="btn">Save settings</button><a class="btn ghost" href="/api/admin/backup" download>Download full backup</a></div></form>`;
    $("#s2fa").value = s.require_2fa;
    $("#sf").onsubmit = async e => { e.preventDefault(); const maint = $("#sMaint").checked;
      if (maint && s.maintenance !== "1" && !(await confirmAct("Turn on maintenance?", "Everyone except the developer is signed out now.", "Turn on"))) return;
      await patch("/api/admin/settings", { require_2fa: $("#s2fa").value, idle_minutes: +$("#sIdle").value, absolute_hours: +$("#sAbs").value, devices_per_seat: +$("#sDev").value, lock_after: +$("#sLa").value, lock_minutes: +$("#sLm").value,
        approval_statuses: $$(".checks input:checked").map(i => i.value).join(","), editors_need_approval: $("#sEdAp").checked, maintenance: maint }); toast("Settings saved"); route(); };
  }

  // ---------- my account ----------
  async function account(v) {
    v.innerHTML = `<h1>My account</h1><p class="lede">${esc(me.user.username)} · ${esc(ROLE[me.user.role])} · two-factor ${me.user.totp ? pill("On", "ok") : pill("Off", "warn")}</p>
      <form class="card form" id="pw" style="max-width:640px"><label class="f">Current password<input id="p0" type="password" autocomplete="current-password" required></label>
      <label class="f">New password<input id="p1" type="password" autocomplete="new-password" minlength="10" required></label><label class="f">Confirm<input id="p2" type="password" autocomplete="new-password" minlength="10" required></label>
      <button class="btn">Change password</button><p class="note" style="grid-column:1/-1">At least 10 characters with letters and numbers. Your other devices are signed out.</p></form>`;
    $("#pw").onsubmit = async e => { e.preventDefault(); if ($("#p1").value !== $("#p2").value) return toast("The two passwords don't match.");
      await post("/api/password/change", { current: $("#p0").value, next: $("#p1").value }); toast("Password changed"); e.target.reset(); };
  }

  boot();
})();

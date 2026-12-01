"use strict";
/* Vishwas Sandalwood Farms — secure API. Every access decision is made here, on the server. */
const fs = require("fs");
const path = require("path");
const C = require("./crypto");
const D = require("./db");
const { readJson, send, setCookie, parseCookies, Limiter } = require("./http");

const ROLES = ["superadmin", "admin", "editor", "sales", "viewer", "auditor"];
const ASSIGNABLE = ["admin", "editor", "sales", "viewer", "auditor"];
const ROLE_LABEL = { superadmin: "Super admin", admin: "Company admin", editor: "Editor", sales: "Sales agent", viewer: "Viewer", auditor: "Auditor" };
const STATUSES = ["Available", "On Hold", "Booked", "Agreement Done", "Registered", "Sold", "Sold Back", "Resale", "Cancelled", "Not for Sale"];
const SALES_DIRECT = ["Available", "On Hold", "Booked"];
const COMMON_PW = new Set(["password", "password1", "123456789", "1234567890", "qwerty123", "welcome123", "admin123", "letmein123", "iloveyou1", "sandalwood", "vishwas123"]);
const isAdmin = u => u && (u.role === "superadmin" || u.role === "admin");
const nowIso = () => new Date().toISOString();
const clean = (s, n = 80) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, n);
const slug = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "");

/* Options beyond the database:
   live     "sse" (own server: instant push) | "poll" (Netlify: pages check in every 20 s)
   limiter  factory (max, windowMs) → { hit(key) }  (Netlify: database-backed so all instances share it)
   touchMs  how often a session's "last seen" is written (fewer writes on Netlify)
   files    false on Netlify: nothing is written to local disk */
function makeApi({ db, hub, router, dataDir, publicDir, secure, live = "sse", limiter, touchMs = 30e3, files = true, quiet = false }) {
  const S = () => D.settings(db);
  const audit = (ctx, action, detail, companyId) => D.audit(db, { companyId: companyId ?? ctx.user?.company_id ?? null, user: ctx.user, ip: ctx.ip, action, detail });
  const mk = limiter || ((max, win) => new Limiter(max, win));
  const lim = { login: mk(20, 10 * 60e3, "login"), join: mk(10, 10 * 60e3, "join"), forgot: mk(6, 10 * 60e3, "forgot"), totp: mk(12, 5 * 60e3, "totp"), setup: mk(10, 10 * 60e3, "setup") };

  // valid plot ids (bundled list; falls back to reading the map data the site ships with)
  const PLOT_IDS = (() => { try { return new Set(require("./plot-ids.json")); } catch (_) {}
    try { const js = fs.readFileSync(path.join(publicDir, "map-data.js"), "utf8"); const m = JSON.parse(js.slice(js.indexOf("{"), js.lastIndexOf("}") + 1)); return new Set(m.plots.map(p => p.id)); } catch (e) { console.warn("map-data.js not readable:", e.message); return new Set(); } })();

  // ---------- setup code (first start): from VSF_SETUP_CODE, else generated once and kept in the database ----------
  const tokenFile = dataDir ? path.join(dataDir, "setup.token") : null;
  const hasSuper = () => !!db.prepare("SELECT 1 FROM users WHERE role='superadmin' AND status!='removed'").get();
  function setupCode() {
    if (process.env.VSF_SETUP_CODE) return String(process.env.VSF_SETUP_CODE).toUpperCase().replace(/\s/g, "");
    let v = S().setup_code; if (!v) { v = C.code(10); D.setSetting(db, "setup_code", v); } return v;
  }
  if (!hasSuper()) {
    const c = setupCode();
    if (files && tokenFile) try { fs.writeFileSync(tokenFile, c, { mode: 0o600 }); } catch (_) {}
    if (!quiet) console.log(`\n  FIRST START: open the site and choose "Set up". Setup code: ${process.env.VSF_SETUP_CODE ? "(the VSF_SETUP_CODE you set)" : c}\n`);
  }

  // ---------- sessions ----------
  const COOKIE = secure ? "__Host-vsf" : "vsf_sid";
  function newSession(ctx, user, stage, deviceId) {
    const t = C.token(), s = S(), now = Date.now();
    db.prepare("INSERT INTO sessions(token_hash,user_id,device_id,ua,ip,stage,active_company,created_at,last_seen,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(C.sha256(t), user.id, clean(deviceId, 64) || null, clean(ctx.req.headers["user-agent"], 200), ctx.ip, stage, user.company_id ?? firstCompanyId(), now, now, now + (+s.absolute_hours) * 3600e3);
    setCookie(ctx.res, COOKIE, t, { maxAge: (+s.absolute_hours) * 3600, secure });
    return db.prepare("SELECT * FROM sessions WHERE token_hash=?").get(C.sha256(t));
  }
  const firstCompanyId = () => db.prepare("SELECT id FROM companies ORDER BY id LIMIT 1").get()?.id ?? null;
  function revokeSessions(where, args, reason) {
    const rows = db.prepare(`SELECT id FROM sessions WHERE revoked=0 AND ${where}`).all(...args);
    db.prepare(`UPDATE sessions SET revoked=1, revoke_reason=? WHERE revoked=0 AND ${where}`).run(reason, ...args);
    const ids = new Set(rows.map(r => r.id));
    hub.close(c => ids.has(c.sessionId), "kick", { reason });
    return ids.size;
  }
  function loadSession(ctx) {
    const t = ctx.cookies[COOKIE]; if (!t) return null;
    const s = db.prepare("SELECT * FROM sessions WHERE token_hash=? AND revoked=0").get(C.sha256(t)); if (!s) return null;
    const st = S(), now = Date.now();
    if (now > s.expires_at || now - s.last_seen > (+st.idle_minutes) * 60e3 || (s.stage !== "full" && now - s.created_at > 10 * 60e3)) {
      db.prepare("UPDATE sessions SET revoked=1, revoke_reason='expired' WHERE id=?").run(s.id); return null;
    }
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(s.user_id);
    if (!u || u.status !== "active") { db.prepare("UPDATE sessions SET revoked=1, revoke_reason='blocked' WHERE id=?").run(s.id); return null; }
    if (u.role !== "superadmin") { const c = companyOf(u); if (!c || c.status !== "active" || (c.expires_at && Date.parse(c.expires_at) < now)) return null; }
    if (now - s.last_seen > touchMs) db.prepare("UPDATE sessions SET last_seen=? WHERE id=?").run(now, s.id);
    return { s, u };
  }
  const companyOf = u => u.company_id ? db.prepare("SELECT * FROM companies WHERE id=?").get(u.company_id) : null;
  const scopeCompany = ctx => ctx.user.role === "superadmin" ? (ctx.session.active_company ?? firstCompanyId()) : ctx.user.company_id;
  const needs2fa = (u, s = S()) => u.role === "superadmin" || s.require_2fa === "all" || (s.require_2fa === "admins" && isAdmin(u));
  const publicUser = u => ({ id: u.id, username: u.username, first: u.first, last: u.last, role: u.role, roleLabel: ROLE_LABEL[u.role], companyId: u.company_id, totp: !!u.totp_enabled });

  function passwordProblem(pw, u = {}) {
    pw = String(pw || "");
    if (pw.length < 10) return "Use at least 10 characters.";
    if (pw.length > 128) return "Use at most 128 characters.";
    if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Use letters and numbers.";
    if (COMMON_PW.has(pw.toLowerCase())) return "That password is too common.";
    if (u.username && pw.toLowerCase().includes(String(u.username).toLowerCase())) return "Don't include your username in the password.";
    return null;
  }

  // ---------- route helpers ----------
  const R = (method, p, fn, opts = {}) => router.on(method, p, fn, opts);
  const err = (status, message, extra) => Object.assign(new Error(message), { status, extra });
  const need = (ctx, test, msg = "You don't have permission for this.") => { if (!test) throw err(403, msg); };
  function requireUser(ctx, { stage = "full", roles } = {}) {
    if (!ctx.user) throw err(401, "Please sign in.");
    if (stage === "full" && ctx.session.stage !== "full") throw err(401, "Finish signing in first.", { stage: ctx.session.stage });
    if (roles && !roles.includes(ctx.user.role)) throw err(403, "You don't have permission for this.");
    return ctx.user;
  }

  // ================= public =================
  R("GET", "/api/status", ctx => ({ setup: !hasSuper(), maintenance: S().maintenance === "1", signedIn: !!ctx.user, stage: ctx.session?.stage || null, live }));

  // check-in for hosts without a live connection: new notices for this person, whether plots changed, still signed in
  R("GET", "/api/poll", ctx => {
    requireUser(ctx); const after = +ctx.query.after, cid = scopeCompany(ctx);
    const lastId = db.prepare("SELECT MAX(id) v FROM events").get().v || 0;
    const events = isNaN(after) || after < 0 ? [] : db.prepare("SELECT id, kind, data FROM events WHERE id>? AND (session_id=? OR user_id=?) ORDER BY id LIMIT 50").all(after, ctx.session.id, ctx.user.id).map(e => ({ id: e.id, kind: e.kind, ...JSON.parse(e.data) }));
    const plotsVersion = cid ? (db.prepare("SELECT MAX(id) v FROM plot_history WHERE company_id=?").get(cid).v || 0) : 0;
    return { lastId, events, plotsVersion };
  });

  R("POST", "/api/setup", async ctx => {
    if (!lim.setup.hit(ctx.ip).ok) throw err(429, "Too many attempts. Try again later.");
    if (hasSuper()) throw err(409, "Setup is already complete.");
    const b = ctx.body, want = setupCode();
    const got = String(b.setupCode || "").toUpperCase().replace(/\s/g, "");
    if (!want || got.length !== want.length || !require("crypto").timingSafeEqual(Buffer.from(got), Buffer.from(want))) throw err(403, "Setup code is wrong. It is printed in the server window.");
    const username = slug(b.username) || "siddharth"; const p = passwordProblem(b.password, { username }); if (p) throw err(400, p);
    db.prepare("INSERT INTO users(company_id,username,first,last,role,pass_hash,created_at,pw_changed_at,terms_at) VALUES(NULL,?,?,?,?,?,?,?,?)")
      .run(username, clean(b.first || "Siddharth", 40), clean(b.last, 40), "superadmin", C.hashPassword(b.password), nowIso(), nowIso(), nowIso());
    const u = db.prepare("SELECT * FROM users WHERE username=?").get(username);
    D.setSetting(db, "setup_code", ""); if (tokenFile) fs.rmSync(tokenFile, { force: true });
    ctx.user = u; audit(ctx, "setup.superadmin", { username });
    newSession(ctx, u, "enroll", b.deviceId);
    return { ok: true, stage: "enroll", user: publicUser(u) };
  });

  R("POST", "/api/login", async ctx => {
    const b = ctx.body, uname = clean(b.username, 40), s = S();
    if (!lim.login.hit(ctx.ip).ok) throw err(429, "Too many sign-in attempts from this network. Wait a few minutes.");
    const u = db.prepare("SELECT * FROM users WHERE username=? AND status!='removed'").get(uname);
    const ok = C.verifyPassword(b.password, u ? u.pass_hash : C.DUMMY);
    const generic = "Username or password is wrong.";
    if (!u) { D.audit(db, { ip: ctx.ip, action: "login.fail", detail: { username: uname } }); throw err(401, generic); }
    if (u.locked_until > Date.now()) throw err(423, `Too many wrong passwords. Try again in ${Math.ceil((u.locked_until - Date.now()) / 60000)} minutes, or ask your admin.`);
    if (!ok) {
      const f = u.failed + 1, lock = f >= +s.lock_after;
      db.prepare("UPDATE users SET failed=?, locked_until=? WHERE id=?").run(lock ? 0 : f, lock ? Date.now() + (+s.lock_minutes) * 60e3 : 0, u.id);
      D.audit(db, { companyId: u.company_id, user: u, ip: ctx.ip, action: lock ? "login.locked" : "login.fail" });
      if (lock) notifyAdmins(u.company_id, `Account ${u.username} was locked after ${s.lock_after} wrong passwords.`);
      throw err(401, generic);
    }
    if (u.status !== "active") throw err(403, "This account is blocked. Contact your admin.");
    if (s.maintenance === "1" && u.role !== "superadmin") throw err(503, "The system is under maintenance. Please try again later.");
    if (u.role !== "superadmin") { const c = companyOf(u); if (!c || c.status !== "active") throw err(403, "Your company's access is suspended."); if (c.expires_at && Date.parse(c.expires_at) < Date.now()) throw err(403, "Your company's licence has expired."); }
    // device limit per seat
    if (u.role !== "superadmin") {
      const devs = db.prepare("SELECT DISTINCT device_id FROM sessions WHERE user_id=? AND revoked=0 AND stage='full' AND expires_at>? AND device_id IS NOT NULL").all(u.id, Date.now()).map(r => r.device_id);
      if (!devs.includes(clean(b.deviceId, 64)) && devs.length >= +s.devices_per_seat) throw err(403, `This account is already signed in on ${devs.length} devices. Sign out on one of them, or ask your admin.`);
    }
    db.prepare("UPDATE users SET failed=0 WHERE id=?").run(u.id);
    ctx.user = u;
    const stage = u.totp_enabled ? "totp" : needs2fa(u, s) ? "enroll" : "full";
    const sess = newSession(ctx, u, stage, b.deviceId);
    if (stage === "full") finishLogin(ctx, u, sess); else audit(ctx, "login.password_ok", { next: stage });
    return { ok: true, stage, mustChange: !!u.must_change, user: publicUser(u) };
  });
  function finishLogin(ctx, u, sess) {
    db.prepare("UPDATE users SET last_login_at=? WHERE id=?").run(nowIso(), u.id);
    audit(ctx, "login.ok", { device: sess.device_id, ua: sess.ua });
  }

  R("POST", "/api/login/totp", async ctx => {
    requireUser(ctx, { stage: "any" }); need(ctx, ctx.session.stage === "totp", "No code is needed now.");
    if (!lim.totp.hit("u" + ctx.user.id).ok) throw err(429, "Too many codes tried. Wait a few minutes.");
    const u = ctx.user, step = C.totpCheck(C.unseal(u.totp_secret), ctx.body.code);
    if (step < 0 || step <= u.totp_last_step) { audit(ctx, "login.totp_fail"); throw err(401, "That code is not right. Use the current 6-digit code from your authenticator app."); }
    db.prepare("UPDATE users SET totp_last_step=? WHERE id=?").run(step, u.id);
    db.prepare("UPDATE sessions SET stage='full' WHERE id=?").run(ctx.session.id);
    finishLogin(ctx, u, ctx.session);
    return { ok: true, stage: "full", mustChange: !!u.must_change };
  });

  R("POST", "/api/2fa/setup", async ctx => {
    requireUser(ctx, { stage: "any" }); need(ctx, ["enroll", "full"].includes(ctx.session.stage));
    const u = ctx.user; if (u.totp_enabled) throw err(409, "Two-factor sign-in is already on.");
    // keep the same key until two-factor is switched on, so a refresh doesn't invalidate a QR already scanned
    let secret = null; try { if (u.totp_secret) secret = C.unseal(u.totp_secret); } catch (_) {}
    if (!secret) { secret = C.newTotpSecret(); db.prepare("UPDATE users SET totp_secret=? WHERE id=?").run(C.seal(secret), u.id); }
    return { secret: secret.replace(/(.{4})/g, "$1 ").trim(), uri: C.otpauth(secret, u.username) };
  });
  R("POST", "/api/2fa/enable", async ctx => {
    requireUser(ctx, { stage: "any" }); need(ctx, ["enroll", "full"].includes(ctx.session.stage));
    if (!lim.totp.hit("u" + ctx.user.id).ok) throw err(429, "Too many codes tried. Wait a few minutes.");
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(ctx.user.id); if (!u.totp_secret) throw err(400, "Start the setup first.");
    const step = C.totpCheck(C.unseal(u.totp_secret), ctx.body.code); if (step < 0) throw err(401, "That code is not right. Check the time on your phone and try the newest code.");
    db.prepare("UPDATE users SET totp_enabled=1, totp_last_step=? WHERE id=?").run(step, u.id);
    if (ctx.session.stage === "enroll") { db.prepare("UPDATE sessions SET stage='full' WHERE id=?").run(ctx.session.id); finishLogin(ctx, u, ctx.session); }
    audit(ctx, "2fa.enabled");
    return { ok: true, stage: "full", mustChange: !!u.must_change };
  });

  R("POST", "/api/join", async ctx => {
    if (!lim.join.hit(ctx.ip).ok) throw err(429, "Too many attempts from this network. Wait a few minutes.");
    const b = ctx.body, s = S(), first = clean(b.first, 30), last = clean(b.last, 30), mobile = String(b.mobile || "").replace(/\D/g, "").slice(-10), email = clean(b.email, 80).toLowerCase();
    if (!slug(first)) throw err(400, "Enter your first name using letters.");
    if (mobile.length !== 10) throw err(400, "Enter a valid 10-digit mobile number.");
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw err(400, "Enter a valid email address.");
    if (!b.acceptTerms) throw err(400, "Please accept the terms of use.");
    const norm = C.normLicence(b.code); const lic = norm.length === 12 ? db.prepare("SELECT * FROM licences WHERE code_hash=?").get(C.sha256(norm)) : null;
    if (!lic || lic.status !== "unused") { D.audit(db, { ip: ctx.ip, action: "join.bad_code", detail: { hint: norm.slice(-4) } }); throw err(403, "That licence code is not valid or has already been used."); }
    if (lic.expires_at && Date.parse(lic.expires_at) < Date.now()) throw err(403, "That licence code has expired.");
    const co = db.prepare("SELECT * FROM companies WHERE id=?").get(lic.company_id);
    if (!co || co.status !== "active" || (co.expires_at && Date.parse(co.expires_at) < Date.now())) throw err(403, "This company's licence is not active.");
    if (s.maintenance === "1") throw err(503, "The system is under maintenance. Please try again later.");
    let base = `${slug(first)}${slug(last) ? "." + slug(last) : ""}`.slice(0, 24) + mobile.slice(-2), username = base, n = 2;
    while (db.prepare("SELECT 1 FROM users WHERE username=?").get(username)) username = base + (n++);
    const pw = C.genPassword();
    db.exec("BEGIN IMMEDIATE");
    try {
      const fresh = db.prepare("SELECT status FROM licences WHERE id=?").get(lic.id); if (fresh.status !== "unused") throw err(403, "That licence code has already been used.");
      db.prepare("INSERT INTO users(company_id,username,first,last,mobile,email,role,pass_hash,licence_id,terms_at,created_at,pw_changed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(co.id, username, first, last, mobile, email || null, lic.role, C.hashPassword(pw), lic.id, nowIso(), nowIso(), nowIso());
      const u = db.prepare("SELECT * FROM users WHERE username=?").get(username);
      db.prepare("UPDATE licences SET status='active', user_id=?, redeemed_at=? WHERE id=?").run(u.id, nowIso(), lic.id);
      db.exec("COMMIT");
      ctx.user = u; audit(ctx, "join", { licence: "…" + lic.hint, role: u.role }, co.id);
      notifyAdmins(co.id, `${first} ${last} joined as ${ROLE_LABEL[u.role]} (${username}).`);
      const stage = needs2fa(u, s) ? "enroll" : "full";
      const sess = newSession(ctx, u, stage, b.deviceId); if (stage === "full") finishLogin(ctx, u, sess);
      return { ok: true, stage, username, password: pw, user: publicUser(u) };
    } catch (e) { try { db.exec("ROLLBACK"); } catch (_) {} throw e; }
  });

  R("POST", "/api/password/forgot", async ctx => {
    if (!lim.forgot.hit(ctx.ip).ok) throw err(429, "Too many attempts. Wait a few minutes.");
    const b = ctx.body, u = db.prepare("SELECT * FROM users WHERE username=? AND status='active'").get(clean(b.username, 40));
    const generic = "Those details don't match. If you don't use an authenticator app, ask your admin to reset your password.";
    if (!u || !u.totp_enabled) { C.verifyPassword("x", C.DUMMY); throw err(401, generic); }
    const step = C.totpCheck(C.unseal(u.totp_secret), b.code); if (step < 0 || step <= u.totp_last_step) throw err(401, generic);
    const p = passwordProblem(b.password, u); if (p) throw err(400, p);
    db.prepare("UPDATE users SET pass_hash=?, must_change=0, failed=0, locked_until=0, totp_last_step=?, pw_changed_at=? WHERE id=?").run(C.hashPassword(b.password), step, nowIso(), u.id);
    ctx.user = u; revokeSessions("user_id=?", [u.id], "password reset"); audit(ctx, "password.reset_self");
    return { ok: true };
  });

  R("POST", "/api/logout", ctx => { if (ctx.session) { db.prepare("UPDATE sessions SET revoked=1, revoke_reason='logout' WHERE id=?").run(ctx.session.id); hub.close(c => c.sessionId === ctx.session.id, "kick", { reason: "logout" }); audit(ctx, "logout"); } setCookie(ctx.res, COOKIE, "", { maxAge: 0, secure }); return { ok: true }; });

  R("GET", "/api/me", ctx => {
    if (!ctx.user) return { signedIn: false };
    const s = S(), co = ctx.user.company_id ? companyOf(ctx.user) : (ctx.session.active_company ? db.prepare("SELECT * FROM companies WHERE id=?").get(ctx.session.active_company) : null);
    return { signedIn: true, stage: ctx.session.stage, mustChange: !!ctx.user.must_change, user: publicUser(ctx.user), company: co ? { id: co.id, name: co.name } : null,
      policy: { idleMinutes: +s.idle_minutes, approvalStatuses: s.approval_statuses.split(","), salesDirect: SALES_DIRECT }, statuses: STATUSES };
  });

  R("POST", "/api/password/change", async ctx => {
    const u = requireUser(ctx); const b = ctx.body;
    if (!C.verifyPassword(b.current, u.pass_hash)) { audit(ctx, "password.change_fail"); throw err(401, "Your current password is wrong."); }
    const p = passwordProblem(b.next, u); if (p) throw err(400, p);
    db.prepare("UPDATE users SET pass_hash=?, must_change=0, pw_changed_at=? WHERE id=?").run(C.hashPassword(b.next), nowIso(), u.id);
    revokeSessions("user_id=? AND id!=?", [u.id, ctx.session.id], "password changed"); audit(ctx, "password.changed");
    return { ok: true };
  });

  // live events
  R("GET", "/api/events", ctx => {
    requireUser(ctx);
    hub.add(ctx.res, { sessionId: ctx.session.id, userId: ctx.user.id, companyId: scopeCompany(ctx), role: ctx.user.role });
    return undefined;   // stream stays open
  }, { stream: true });

  // ================= plots =================
  function visibleData(data, role) {
    if (!data) return data; const d = JSON.parse(JSON.stringify(data));
    if (d.rec) { if (role === "viewer") { delete d.rec.owner; delete d.rec.amount; delete d.rec.notes; delete d.rec.date; } if (role === "sales") delete d.rec.amount; }
    return d;
  }
  function validData(x) {
    const out = {};
    if (x.rec) { const r = {}; if (x.rec.status != null && x.rec.status !== "") { if (!STATUSES.includes(x.rec.status)) throw err(400, "Unknown status."); r.status = x.rec.status; }
      ["owner", "size", "notes"].forEach(k => { if (x.rec[k]) r[k] = clean(x.rec[k], k === "notes" ? 400 : 80); });
      if (x.rec.amount) r.amount = clean(x.rec.amount, 30); if (x.rec.date) { if (!/^\d{4}-\d{2}-\d{2}$/.test(x.rec.date)) throw err(400, "Use a valid date."); r.date = x.rec.date; }
      out.rec = Object.keys(r).length ? r : null; } else out.rec = null;
    if (x.color && x.color.c) { if (!/^#[0-9a-f]{6}$/i.test(x.color.c)) throw err(400, "Invalid colour."); out.color = { c: x.color.c.toLowerCase(), o: Math.max(.1, Math.min(1, +x.color.o || .7)) }; } else out.color = null;
    out.label = x.label ? clean(x.label, 12) : null;
    out.amen = x.amen && x.amen.type ? { type: clean(x.amen.type, 24), name: clean(x.amen.name, 40) } : null;
    return out;
  }
  const getPlot = (cid, id) => { const r = db.prepare("SELECT data FROM plots WHERE company_id=? AND plot_id=?").get(cid, id); return r ? JSON.parse(r.data) : { rec: null, color: null, label: null, amen: null }; };
  function writePlot(ctx, cid, id, before, after, by) {
    const empty = !after.rec && !after.color && !after.label && !after.amen;
    if (empty) db.prepare("DELETE FROM plots WHERE company_id=? AND plot_id=?").run(cid, id);
    else db.prepare("INSERT INTO plots(company_id,plot_id,data,updated_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(company_id,plot_id) DO UPDATE SET data=excluded.data, version=version+1, updated_by=excluded.updated_by, updated_at=excluded.updated_at")
      .run(cid, id, JSON.stringify(after), by.id, nowIso());
    db.prepare("INSERT INTO plot_history(company_id,plot_id,user_id,username,before,after,at) VALUES(?,?,?,?,?,?,?)").run(cid, id, by.id, by.username, JSON.stringify(before), JSON.stringify(after), nowIso());
    for (const c of hub.clients) if (c.companyId === cid && c.sessionId !== ctx.session?.id) { try { c.res.write(`event: plot\ndata: ${JSON.stringify({ id, data: visibleData(after, c.role) })}\n\n`); } catch (_) {} }
  }
  R("GET", "/api/plots", ctx => {
    const u = requireUser(ctx), cid = scopeCompany(ctx); const out = {};
    if (cid) for (const r of db.prepare("SELECT plot_id, data FROM plots WHERE company_id=?").all(cid)) out[r.plot_id] = visibleData(JSON.parse(r.data), u.role);
    return { companyId: cid, plots: out };
  });
  R("PATCH", "/api/plots/:id", async ctx => {
    const u = requireUser(ctx), cid = scopeCompany(ctx), id = ctx.params.id;
    need(ctx, cid, "No company selected."); if (!PLOT_IDS.has(id)) throw err(404, "Unknown plot.");
    need(ctx, !["viewer", "auditor"].includes(u.role), "Your role can view the map but not change it.");
    const before = getPlot(cid, id), incoming = validData(ctx.body.data || {}), s = S(), final = s.approval_statuses.split(",");
    // merge: fields this role can't see stay as they were
    const after = JSON.parse(JSON.stringify(incoming));
    if (u.role === "sales") {
      after.color = before.color; after.label = before.label; after.amen = before.amen;
      const b = before.rec || {}, a = incoming.rec || {};
      const rec = { ...b, status: a.status, owner: a.owner }; if (!a.status) delete rec.status; if (!a.owner) delete rec.owner;
      after.rec = Object.values(rec).some(Boolean) ? rec : null;
    }
    const oldStatus = before.rec?.status || "", newStatus = after.rec?.status || "";
    // admins always save directly; editors too when "editors_need_approval" is off (the default); sales agents always ask
    const exempt = isAdmin(u) || (u.role === "editor" && s.editors_need_approval !== "1");
    const statusNeedsApproval = newStatus !== oldStatus && final.includes(newStatus) && !exempt;
    if (statusNeedsApproval) {
      db.prepare("INSERT INTO approvals(company_id,plot_id,requested_by,change,created_at) VALUES(?,?,?,?,?)").run(cid, id, u.id, JSON.stringify({ before, after }), nowIso());
      audit(ctx, "approval.requested", { plot: id, status: newStatus }, cid);
      notifyAdmins(cid, `${u.username} asks to mark ${id} as ${newStatus}.`, "approval");
      return { ok: true, pending: true, message: `Sent for approval: ${newStatus}` };
    }
    if (JSON.stringify(before) === JSON.stringify(after)) return { ok: true, data: visibleData(after, u.role) };
    writePlot(ctx, cid, id, before, after, u); audit(ctx, "plot.update", { plot: id }, cid);
    return { ok: true, data: visibleData(after, u.role) };
  });
  R("GET", "/api/plots/:id/history", ctx => {
    const u = requireUser(ctx), cid = scopeCompany(ctx); need(ctx, !["viewer"].includes(u.role));
    return db.prepare("SELECT username, before, after, at FROM plot_history WHERE company_id=? AND plot_id=? ORDER BY id DESC LIMIT 50").all(cid, ctx.params.id)
      .map(r => ({ by: r.username, at: r.at, before: visibleData(JSON.parse(r.before), u.role), after: visibleData(JSON.parse(r.after), u.role) }));
  });

  // ================= admin =================
  const adminRoles = ["superadmin", "admin"], readRoles = ["superadmin", "admin", "auditor"];
  const companyScope = (ctx, q) => ctx.user.role === "superadmin" ? (q != null && q !== "" ? +q : scopeCompany(ctx)) : ctx.user.company_id;
  function notifyAdmins(cid, text, kind = "info") { hub.emit(c => (c.role === "superadmin") || (c.role === "admin" && c.companyId === cid), "notify", { text, kind, at: nowIso() }); }
  const seatInfo = cid => { const co = db.prepare("SELECT * FROM companies WHERE id=?").get(cid); if (!co) return null;
    const q = st => db.prepare("SELECT COUNT(*) n FROM licences WHERE company_id=? AND status=?").get(cid, st).n;
    return { limit: co.seat_limit, active: q("active"), unused: q("unused"), revoked: q("revoked"), free: co.seat_limit - q("active") - q("unused") }; };

  R("GET", "/api/admin/overview", ctx => {
    requireUser(ctx, { roles: readRoles }); const cid = companyScope(ctx, ctx.query.company);
    const co = cid ? db.prepare("SELECT * FROM companies WHERE id=?").get(cid) : null;
    return { company: co, seats: cid ? seatInfo(cid) : null,
      users: cid ? db.prepare("SELECT COUNT(*) n FROM users WHERE company_id=? AND status='active'").get(cid).n : 0,
      online: [...hub.clients].filter(c => c.companyId === cid).length,
      sessions: db.prepare("SELECT COUNT(*) n FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.revoked=0 AND s.stage='full' AND s.expires_at>? AND (u.company_id=? OR ?)").get(Date.now(), cid, ctx.user.role === "superadmin" && !cid ? 1 : 0).n,
      approvals: cid ? db.prepare("SELECT COUNT(*) n FROM approvals WHERE company_id=? AND status='pending'").get(cid).n : 0,
      recent: db.prepare("SELECT at, username, action, detail FROM audit WHERE company_id IS ? OR company_id=? ORDER BY id DESC LIMIT 12").all(null, cid),
      companies: ctx.user.role === "superadmin" ? db.prepare("SELECT id, name FROM companies ORDER BY name").all() : [] };
  });

  R("GET", "/api/admin/companies", ctx => { requireUser(ctx, { roles: ["superadmin"] }); return db.prepare("SELECT * FROM companies ORDER BY name").all().map(c => ({ ...c, seats: seatInfo(c.id), users: db.prepare("SELECT COUNT(*) n FROM users WHERE company_id=? AND status='active'").get(c.id).n })); });
  R("POST", "/api/admin/companies", async ctx => {
    requireUser(ctx, { roles: ["superadmin"] }); const b = ctx.body, name = clean(b.name, 80); if (!name) throw err(400, "Enter a company name.");
    const seats = Math.max(1, Math.min(10000, +b.seats || 100)), exp = b.expires ? new Date(b.expires + "T23:59:59Z").toISOString() : new Date(Date.now() + 365 * 864e5).toISOString();
    try { db.prepare("INSERT INTO companies(name,seat_limit,expires_at,created_at) VALUES(?,?,?,?)").run(name, seats, exp, nowIso()); } catch (_) { throw err(409, "A company with that name exists."); }
    const co = db.prepare("SELECT * FROM companies WHERE name=?").get(name); audit(ctx, "company.create", { name, seats, expires: exp }, co.id);
    if (!ctx.session.active_company) db.prepare("UPDATE sessions SET active_company=? WHERE id=?").run(co.id, ctx.session.id);
    return co;
  });
  R("PATCH", "/api/admin/companies/:id", async ctx => {
    requireUser(ctx, { roles: ["superadmin"] }); const id = +ctx.params.id, b = ctx.body, co = db.prepare("SELECT * FROM companies WHERE id=?").get(id); if (!co) throw err(404, "No such company.");
    const seats = b.seats != null ? Math.max(1, Math.min(10000, +b.seats)) : co.seat_limit, status = ["active", "suspended"].includes(b.status) ? b.status : co.status;
    const exp = b.expires ? new Date(b.expires + "T23:59:59Z").toISOString() : co.expires_at;
    db.prepare("UPDATE companies SET seat_limit=?, status=?, expires_at=? WHERE id=?").run(seats, status, exp, id);
    if (status === "suspended") { const n = revokeSessions("user_id IN (SELECT id FROM users WHERE company_id=?)", [id], "company suspended"); audit(ctx, "company.suspend", { sessions: n }, id); }
    audit(ctx, "company.update", { seats, status, expires: exp }, id); return { ok: true };
  });
  R("POST", "/api/admin/companies/:id/open", ctx => { requireUser(ctx, { roles: ["superadmin"] }); const id = +ctx.params.id; if (!db.prepare("SELECT 1 FROM companies WHERE id=?").get(id)) throw err(404, "No such company.");
    db.prepare("UPDATE sessions SET active_company=? WHERE id=?").run(id, ctx.session.id); return { ok: true }; });

  // licence codes (seats)
  R("GET", "/api/admin/licences", ctx => { requireUser(ctx, { roles: readRoles }); const cid = companyScope(ctx, ctx.query.company);
    return { seats: seatInfo(cid), licences: db.prepare("SELECT l.id, l.hint, l.role, l.status, l.expires_at, l.redeemed_at, l.created_at, l.note, u.username, u.first, u.last FROM licences l LEFT JOIN users u ON u.id=l.user_id WHERE l.company_id=? ORDER BY l.id DESC").all(cid) }; });
  R("POST", "/api/admin/licences", async ctx => {
    requireUser(ctx, { roles: adminRoles }); const b = ctx.body, cid = companyScope(ctx, b.company); const si = seatInfo(cid); if (!si) throw err(400, "Choose a company first.");
    const count = Math.max(1, Math.min(500, +b.count || 1)); if (count > si.free) throw err(400, `Only ${si.free} free seats left. Raise the seat limit or revoke unused codes.`);
    const role = ASSIGNABLE.includes(b.role) ? b.role : "viewer";
    const days = Math.max(1, Math.min(3650, +b.days || 30)), exp = new Date(Date.now() + days * 864e5).toISOString(), label = clean(b.label, 60) || `${count} × ${ROLE_LABEL[role]}`;
    db.prepare("INSERT INTO licence_batches(company_id,label,count,role,expires_at,created_by,created_at) VALUES(?,?,?,?,?,?,?)").run(cid, label, count, role, exp, ctx.user.id, nowIso());
    const batch = db.prepare("SELECT last_insert_rowid() id").get().id, codes = [];
    const ins = db.prepare("INSERT INTO licences(company_id,batch_id,code_hash,hint,role,expires_at,created_at) VALUES(?,?,?,?,?,?,?)");
    db.exec("BEGIN"); try { for (let i = 0; i < count; i++) { const c = C.licenceCode(), n = C.normLicence(c); ins.run(cid, batch, C.sha256(n), n.slice(-4), role, exp, nowIso()); codes.push(c); } db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
    audit(ctx, "licences.create", { count, role, days, batch }, cid);
    return { batch, label, role, expires: exp, codes };   // shown once — only hashes are stored
  });
  R("POST", "/api/admin/licences/:id/revoke", ctx => {
    requireUser(ctx, { roles: adminRoles }); const l = db.prepare("SELECT * FROM licences WHERE id=?").get(+ctx.params.id); if (!l) throw err(404, "No such code.");
    need(ctx, ctx.user.role === "superadmin" || l.company_id === ctx.user.company_id);
    db.prepare("UPDATE licences SET status='revoked' WHERE id=?").run(l.id);
    if (l.user_id) { db.prepare("UPDATE users SET status='removed' WHERE id=?").run(l.user_id); revokeSessions("user_id=?", [l.user_id], "seat revoked"); }
    audit(ctx, "licence.revoke", { hint: l.hint, user: l.user_id }, l.company_id); return { ok: true };
  });

  // people
  const userInScope = (ctx, id) => { const u = db.prepare("SELECT * FROM users WHERE id=?").get(id); if (!u) throw err(404, "No such person.");
    need(ctx, ctx.user.role === "superadmin" || (u.company_id === ctx.user.company_id && u.role !== "superadmin")); need(ctx, u.id !== ctx.user.id || ctx.method === "GET", "Use your own account settings for this."); return u; };
  R("GET", "/api/admin/users", ctx => { requireUser(ctx, { roles: readRoles }); const cid = companyScope(ctx, ctx.query.company), now = Date.now();
    return db.prepare("SELECT id, username, first, last, mobile, email, role, status, totp_enabled, locked_until, created_at, last_login_at FROM users WHERE company_id IS ? OR company_id=? ORDER BY created_at DESC")
      .all(ctx.user.role === "superadmin" && !cid ? null : -1, cid).map(u => ({ ...u, locked: u.locked_until > now, devices: db.prepare("SELECT COUNT(DISTINCT device_id) n FROM sessions WHERE user_id=? AND revoked=0 AND stage='full' AND expires_at>?").get(u.id, now).n, online: [...hub.clients].some(c => c.userId === u.id) })); });
  R("PATCH", "/api/admin/users/:id", async ctx => {
    requireUser(ctx, { roles: adminRoles }); const u = userInScope(ctx, +ctx.params.id), b = ctx.body;
    if (b.role) { need(ctx, ASSIGNABLE.includes(b.role)); db.prepare("UPDATE users SET role=? WHERE id=?").run(b.role, u.id); revokeSessions("user_id=?", [u.id], "role changed"); audit(ctx, "user.role", { user: u.username, role: b.role }); }
    if (b.status) { need(ctx, ["active", "blocked"].includes(b.status)); db.prepare("UPDATE users SET status=?, failed=0, locked_until=0 WHERE id=?").run(b.status, u.id); if (b.status === "blocked") revokeSessions("user_id=?", [u.id], "blocked by admin"); audit(ctx, b.status === "blocked" ? "user.block" : "user.unblock", { user: u.username }); }
    return { ok: true };
  });
  R("POST", "/api/admin/users/:id/reset-password", ctx => { requireUser(ctx, { roles: adminRoles }); const u = userInScope(ctx, +ctx.params.id), temp = C.genPassword();
    db.prepare("UPDATE users SET pass_hash=?, must_change=1, failed=0, locked_until=0 WHERE id=?").run(C.hashPassword(temp), u.id); revokeSessions("user_id=?", [u.id], "password reset by admin");
    audit(ctx, "user.reset_password", { user: u.username }); return { temp }; });
  R("POST", "/api/admin/users/:id/reset-2fa", ctx => { requireUser(ctx, { roles: adminRoles }); const u = userInScope(ctx, +ctx.params.id);
    db.prepare("UPDATE users SET totp_enabled=0, totp_secret=NULL, totp_last_step=0 WHERE id=?").run(u.id); revokeSessions("user_id=?", [u.id], "2FA reset by admin"); audit(ctx, "user.reset_2fa", { user: u.username }); return { ok: true }; });
  R("POST", "/api/admin/users/:id/signout", ctx => { requireUser(ctx, { roles: adminRoles }); const u = userInScope(ctx, +ctx.params.id); const n = revokeSessions("user_id=?", [u.id], "signed out by admin"); audit(ctx, "user.signout", { user: u.username, sessions: n }); return { ok: true, sessions: n }; });
  R("POST", "/api/admin/users/:id/remove", ctx => { requireUser(ctx, { roles: adminRoles }); const u = userInScope(ctx, +ctx.params.id);
    db.prepare("UPDATE users SET status='removed' WHERE id=?").run(u.id); if (u.licence_id) db.prepare("UPDATE licences SET status='revoked' WHERE id=?").run(u.licence_id);
    revokeSessions("user_id=?", [u.id], "removed by admin"); audit(ctx, "user.remove", { user: u.username }); return { ok: true }; });

  // sessions
  R("GET", "/api/admin/sessions", ctx => { requireUser(ctx, { roles: readRoles }); const cid = companyScope(ctx, ctx.query.company), now = Date.now();
    return db.prepare("SELECT s.id, s.device_id, s.ua, s.ip, s.created_at, s.last_seen, u.username, u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.revoked=0 AND s.stage='full' AND s.expires_at>? AND (u.company_id=? OR (? AND u.company_id IS NULL)) ORDER BY s.last_seen DESC")
      .all(now, cid, ctx.user.role === "superadmin" ? 1 : 0).map(s => ({ ...s, current: s.id === ctx.session.id, online: [...hub.clients].some(c => c.sessionId === s.id) })); });
  R("POST", "/api/admin/sessions/:id/revoke", ctx => { requireUser(ctx, { roles: adminRoles }); const s = db.prepare("SELECT s.*, u.company_id, u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?").get(+ctx.params.id); if (!s) throw err(404, "No such session.");
    need(ctx, ctx.user.role === "superadmin" || s.company_id === ctx.user.company_id); revokeSessions("id=?", [s.id], "signed out by admin"); audit(ctx, "session.revoke", { user: s.username }); return { ok: true }; });
  R("POST", "/api/admin/sessions/revoke-all", ctx => { requireUser(ctx, { roles: adminRoles }); const cid = companyScope(ctx, ctx.body.company);
    const n = revokeSessions("user_id IN (SELECT id FROM users WHERE company_id=? AND role!='superadmin')", [cid], "everyone signed out by admin"); audit(ctx, "session.revoke_all", { sessions: n }, cid); return { ok: true, sessions: n }; });

  // approvals
  R("GET", "/api/admin/approvals", ctx => { requireUser(ctx, { roles: readRoles }); const cid = companyScope(ctx, ctx.query.company);
    return db.prepare("SELECT a.*, u.username FROM approvals a JOIN users u ON u.id=a.requested_by WHERE a.company_id=? ORDER BY a.status='pending' DESC, a.id DESC LIMIT 200").all(cid).map(a => ({ ...a, change: JSON.parse(a.change) })); });
  R("POST", "/api/admin/approvals/:id", async ctx => {
    requireUser(ctx, { roles: adminRoles }); const a = db.prepare("SELECT * FROM approvals WHERE id=?").get(+ctx.params.id); if (!a || a.status !== "pending") throw err(404, "Nothing to decide.");
    need(ctx, ctx.user.role === "superadmin" || a.company_id === ctx.user.company_id);
    const ok = ctx.body.decision === "approve", ch = JSON.parse(a.change);
    if (ok) { const before = getPlot(a.company_id, a.plot_id); writePlot(ctx, a.company_id, a.plot_id, before, ch.after, ctx.user); }
    db.prepare("UPDATE approvals SET status=?, decided_by=?, decided_at=?, note=? WHERE id=?").run(ok ? "approved" : "rejected", ctx.user.id, nowIso(), clean(ctx.body.note, 200), a.id);
    audit(ctx, ok ? "approval.approve" : "approval.reject", { plot: a.plot_id }, a.company_id);
    hub.emit(c => c.userId === a.requested_by, "notify", { text: `${a.plot_id}: your change was ${ok ? "approved" : "rejected"}.`, kind: ok ? "ok" : "warn" });
    return { ok: true };
  });

  // audit
  R("GET", "/api/admin/audit", ctx => { requireUser(ctx, { roles: readRoles }); const cid = companyScope(ctx, ctx.query.company), q = clean(ctx.query.q, 60), lim = Math.min(500, +ctx.query.limit || 200);
    const where = ctx.user.role === "superadmin" && ctx.query.all === "1" ? "1" : "(company_id=? OR (company_id IS NULL AND ?))";
    const args = where === "1" ? [] : [cid, ctx.user.role === "superadmin" ? 1 : 0];
    return db.prepare(`SELECT id, at, username, ip, action, detail FROM audit WHERE ${where} ${q ? "AND (action LIKE ? OR username LIKE ? OR detail LIKE ?)" : ""} ORDER BY id DESC LIMIT ${lim}`).all(...args, ...(q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [])); });
  R("GET", "/api/admin/audit.csv", ctx => { requireUser(ctx, { roles: readRoles }); const cid = companyScope(ctx, ctx.query.company);
    const rows = db.prepare("SELECT at, username, ip, action, detail, hash FROM audit WHERE company_id=? OR (company_id IS NULL AND ?) ORDER BY id").all(cid, ctx.user.role === "superadmin" ? 1 : 0);
    const cell = v => /[",\n]/.test(v = String(v ?? "")) ? `"${v.replace(/"/g, '""')}"` : v;
    audit(ctx, "audit.export", { rows: rows.length });
    send(ctx.res, 200, "﻿" + ["time,user,ip,action,detail,hash"].concat(rows.map(r => [r.at, r.username, r.ip, r.action, r.detail, r.hash].map(cell).join(","))).join("\n"),
      { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="vsf-audit-${new Date().toISOString().slice(0, 10)}.csv"` }); return undefined; }, { stream: true });
  R("GET", "/api/admin/audit/verify", ctx => { requireUser(ctx, { roles: readRoles }); return D.verifyAudit(db); });

  // settings, maintenance, backup (super admin)
  R("GET", "/api/admin/settings", ctx => { requireUser(ctx, { roles: ["superadmin", "admin"] }); const s = S(); delete s.setup_code; return s; });
  R("PATCH", "/api/admin/settings", async ctx => {
    requireUser(ctx, { roles: ["superadmin"] }); const b = ctx.body, s = S(), changed = {};
    const num = (k, lo, hi) => { if (b[k] != null) { const v = Math.max(lo, Math.min(hi, Math.round(+b[k]))); if (!isNaN(v)) { D.setSetting(db, k, v); changed[k] = v; } } };
    num("idle_minutes", 5, 480); num("absolute_hours", 1, 168); num("devices_per_seat", 1, 10); num("lock_after", 3, 20); num("lock_minutes", 1, 1440);
    if (["admins", "all", "none"].includes(b.require_2fa)) { D.setSetting(db, "require_2fa", b.require_2fa); changed.require_2fa = b.require_2fa; }
    if (b.maintenance != null) { const on = b.maintenance ? "1" : "0"; D.setSetting(db, "maintenance", on); changed.maintenance = on;
      if (on === "1") revokeSessions("user_id IN (SELECT id FROM users WHERE role!='superadmin')", [], "maintenance"); }
    if (b.editors_need_approval != null) { const v = b.editors_need_approval ? "1" : "0"; D.setSetting(db, "editors_need_approval", v); changed.editors_need_approval = v; }
    if (typeof b.approval_statuses === "string") { const v = b.approval_statuses.split(",").map(x => x.trim()).filter(x => STATUSES.includes(x)).join(","); D.setSetting(db, "approval_statuses", v); changed.approval_statuses = v; }
    audit(ctx, "settings.update", changed); const out = S(); delete out.setup_code; return out;
  });
  R("GET", "/api/admin/backup", ctx => {
    requireUser(ctx, { roles: ["superadmin"] }); const f = path.join(dataDir, `backup-${Date.now()}.db`);
    db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`); const buf = fs.readFileSync(f); fs.rmSync(f, { force: true });
    audit(ctx, "backup.download", { bytes: buf.length });
    send(ctx.res, 200, buf, { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="vsf-backup-${new Date().toISOString().slice(0, 10)}.db"` }); return undefined;
  }, { stream: true });

  return { loadSession, ROLES, revokeSessions, needs2fa };
}

module.exports = { makeApi, STATUSES, ROLE_LABEL };

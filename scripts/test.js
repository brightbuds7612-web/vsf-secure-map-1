"use strict";
/* End-to-end security tests. Starts a throw-away server with its own data folder and attacks it.
   Run: node scripts/test.js            (standalone server)
        node scripts/test.js netlify    (the Netlify version, via a local Netlify simulation) */
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const C = require("../lib/crypto");

const PORT = 8800 + Math.floor(Math.random() * 100);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "vsf-test-"));
const BASE = `http://127.0.0.1:${PORT}`;
const NETLIFY = process.argv[2] === "netlify";
const DBFILE = NETLIFY ? path.join(DATA, "blobs", "vsf", "db") : path.join(DATA, "vsf.db");
let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name); } };

class Client {
  constructor(name) { this.name = name; this.cookie = ""; this.device = "dev-" + name; }
  async req(method, url, body, { csrf = true } = {}) {
    const h = { "Content-Type": "application/json" }; if (csrf) h["X-VSF"] = "1"; if (this.cookie) h.Cookie = this.cookie;
    const r = await fetch(BASE + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
    const sc = r.headers.getSetCookie?.() || []; for (const c of sc) { const [kv] = c.split(";"); const [k, v] = kv.split("="); if (v === "" || /Max-Age=0/.test(c)) this.cookie = ""; else this.cookie = `${k}=${v}`; }
    let j = null; const t = await r.text(); try { j = JSON.parse(t); } catch (_) { j = t; }
    return { status: r.status, body: j, headers: r.headers };
  }
  get(u) { return this.req("GET", u); } post(u, b) { return this.req("POST", u, b || {}); } patch(u, b) { return this.req("PATCH", u, b); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const env = NETLIFY ? { ...process.env, PORT, VSF_LOCAL_BLOBS: path.join(DATA, "blobs"), VSF_SETUP_CODE: "TESTSETUP9" } : { ...process.env, PORT, VSF_DATA: DATA };
  const srv = spawn(process.execPath, [path.join(__dirname, "..", NETLIFY ? "scripts/netlify-sim.js" : "server.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; srv.stdout.on("data", d => out += d); srv.stderr.on("data", d => out += d);
  for (let i = 0; i < 50 && !out.includes("secure map"); i++) await sleep(100);
  console.log(NETLIFY ? "\n(Netlify version, local simulation)" : "\n(standalone server)");
  try {
    console.log("\nSetup & super admin");
    const dev = new Client("dev");
    ok((await dev.get("/api/status")).body.setup === true, "fresh install asks for setup");
    ok((await dev.get("/api/status")).body.live === (NETLIFY ? "poll" : "sse"), "live updates mode reported");
    const token = NETLIFY ? "TESTSETUP9" : fs.readFileSync(path.join(DATA, "setup.token"), "utf8").trim();
    ok((await dev.post("/api/setup", { setupCode: "WRONG12345", username: "siddharth", password: "Str0ngPassword!" })).status === 403, "wrong setup code refused");
    ok((await dev.post("/api/setup", { setupCode: token, username: "siddharth", password: "short1" })).status === 400, "weak password refused");
    let r = await dev.post("/api/setup", { setupCode: token, username: "siddharth", first: "Siddharth", password: "Str0ngPassword!", deviceId: "d-dev" });
    ok(r.status === 200 && r.body.stage === "enroll", "super admin created, must enrol 2FA");
    ok(NETLIFY ? (await dev.get("/api/status")).body.setup === false : !fs.existsSync(path.join(DATA, "setup.token")), "setup code destroyed after use");
    ok((await new Client("x").post("/api/setup", { setupCode: token, username: "evil", password: "Str0ngPassword!" })).status === 409, "setup cannot run twice");
    ok((await dev.get("/api/plots")).status === 401, "no map access before 2FA");
    r = await dev.post("/api/2fa/setup"); const secret = r.body.secret.replace(/\s/g, "");
    ok(/^otpauth:\/\/totp\//.test(r.body.uri), "authenticator setup returns otpauth link");
    ok((await dev.post("/api/2fa/enable", { code: "000000" })).status === 401, "wrong authenticator code refused");
    r = await dev.post("/api/2fa/enable", { code: C.totpNow(secret) }); ok(r.body.stage === "full", "2FA enabled, signed in");

    console.log("\nCompany & licence seats");
    r = await dev.post("/api/admin/companies", { name: "Vishwas Developers", seats: 100 }); const cid = r.body.id; ok(!!cid, "company created with 100 seats");
    r = await dev.post("/api/admin/licences", { company: cid, count: 3, role: "viewer", days: 30 }); const viewerCodes = r.body.codes;
    ok(viewerCodes.length === 3 && /^VSF-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(viewerCodes[0]), "licence codes generated (shown once)");
    const salesCode = (await dev.post("/api/admin/licences", { company: cid, count: 1, role: "sales", days: 30 })).body.codes[0];
    const adminCode = (await dev.post("/api/admin/licences", { company: cid, count: 1, role: "admin", days: 30 })).body.codes[0];
    r = await dev.get(`/api/admin/licences?company=${cid}`); ok(r.body.seats.unused === 5 && r.body.seats.free === 95, "seat counter: 5 issued, 95 free");
    ok((await dev.post("/api/admin/licences", { company: cid, count: 200 })).status === 400, "cannot issue more codes than free seats");
    const dbText = fs.readFileSync(DBFILE).toString("latin1"); ok(!dbText.includes(viewerCodes[0].replace(/-/g, "").slice(3)), "codes are not stored in plain text");

    console.log("\nJoining with a code");
    const v = new Client("viewer");
    ok((await v.post("/api/join", { code: "VSF-AAAA-BBBB-CCCC", first: "Ravi", last: "Kumar", mobile: "9876543210", acceptTerms: true })).status === 403, "invalid code refused");
    ok((await v.post("/api/join", { code: viewerCodes[0], first: "Ravi", last: "Kumar", mobile: "9876543210" })).status === 400, "terms must be accepted");
    r = await v.post("/api/join", { code: viewerCodes[0], first: "Ravi", last: "Kumar", mobile: "9876543210", acceptTerms: true, deviceId: "v1" });
    ok(r.status === 200 && r.body.username === "ravi.kumar10" && r.body.password.length >= 12, "account created: username from name, generated password");
    const vPass = r.body.password;
    ok((await new Client("v2").post("/api/join", { code: viewerCodes[0], first: "Eve", last: "X", mobile: "9999999999", acceptTerms: true })).status === 403, "a code works only once");

    console.log("\nRoles & approvals");
    ok((await v.get("/api/plots")).status === 200, "viewer can read the map");
    ok((await v.patch("/api/plots/75_1-5", { data: { color: { c: "#ff0000", o: .7 } } })).status === 403, "viewer cannot change plots");
    const s = new Client("sales"); await s.post("/api/join", { code: salesCode, first: "Asha", last: "Rao", mobile: "9000000011", acceptTerms: true, deviceId: "s1" });
    r = await s.patch("/api/plots/75_1-5", { data: { rec: { status: "Booked", owner: "Mr Buyer" } } }); ok(r.body.ok && !r.body.pending, "sales agent books a plot directly");
    r = await s.patch("/api/plots/75_1-5", { data: { rec: { status: "Sold", owner: "Mr Buyer" } } }); ok(r.body.pending === true, "sales 'Sold' goes to approval");
    const edCode = (await dev.post("/api/admin/licences", { company: cid, count: 1, role: "editor", days: 30 })).body.codes[0];
    const ed = new Client("editor"); await ed.post("/api/join", { code: edCode, first: "Meena", last: "Iyer", mobile: "9000000033", acceptTerms: true, deviceId: "e1" });
    r = await ed.patch("/api/plots/78_3-12", { data: { rec: { status: "Sold", owner: "Buyer B", amount: "25,00,000" }, color: { c: "#16a34a", o: .7 }, label: "12A" } });
    ok(r.body.ok && !r.body.pending && r.body.data.rec.status === "Sold" && r.body.data.label === "12A", "editor has full access: Sold, amount, colour and number save directly");
    await dev.patch("/api/admin/settings", { editors_need_approval: true });
    ok((await ed.patch("/api/plots/78_3-13", { data: { rec: { status: "Sold" } } })).body.pending === true, "optional setting: editors' final statuses can require approval");
    await dev.patch("/api/admin/settings", { editors_need_approval: false });
    ok((await s.patch("/api/plots/not-a-plot", { data: {} })).status === 404, "unknown plot id refused");
    ok((await s.patch("/api/plots/75_1-5", { data: { rec: { status: "Hacked" } } })).status === 400, "invalid status refused");
    const a = new Client("admin"); r = await a.post("/api/join", { code: adminCode, first: "Kiran", last: "Shah", mobile: "9000000022", acceptTerms: true, deviceId: "a1" });
    ok(r.body.stage === "enroll", "company admin must set up 2FA");
    const asec = (await a.post("/api/2fa/setup")).body.secret.replace(/\s/g, ""); await a.post("/api/2fa/enable", { code: C.totpNow(asec) });
    const ap = (await a.get("/api/admin/approvals")).body.filter(x => x.plot_id === "75_1-5"); ok(ap.length === 1 && ap[0].status === "pending", "admin sees the pending approval");
    ok((await s.post(`/api/admin/approvals/${ap[0].id}`, { decision: "approve" })).status === 403, "sales cannot approve");
    await a.post(`/api/admin/approvals/${ap[0].id}`, { decision: "approve" });
    r = await v.get("/api/plots"); ok(r.body.plots["75_1-5"].rec.status === "Sold" && !("owner" in r.body.plots["75_1-5"].rec), "approved; viewer sees status but not the buyer");
    ok((await v.get("/api/admin/users")).status === 403, "viewer cannot open admin");
    ok((await a.get(`/api/admin/companies`)).status === 403, "company admin cannot manage other companies");

    console.log("\nAttacks & protections");
    ok((await v.req("PATCH", "/api/plots/75_1-6", { data: {} }, { csrf: false })).status === 403, "cross-site (CSRF) request blocked");
    const brute = new Client("brute"); let last;
    for (let i = 0; i < 5; i++) last = await brute.post("/api/login", { username: "ravi.kumar10", password: "wrong-password-" + i, deviceId: "b" });
    r = await brute.post("/api/login", { username: "ravi.kumar10", password: vPass, deviceId: "b" }); ok(r.status === 423, "account locked after 5 wrong passwords (even with the right one)");
    ok((await brute.post("/api/login", { username: "nobody", password: "x" })).body.error === "Username or password is wrong.", "unknown usernames give the same answer (no probing)");
    const lockedUser = (await a.get("/api/admin/users")).body.find(u => u.username === "ravi.kumar10"); ok(lockedUser.locked, "admin sees the lock");
    await a.patch(`/api/admin/users/${lockedUser.id}`, { status: "active" });   // unlock
    const v2 = new Client("v-second"); ok((await v2.post("/api/login", { username: "ravi.kumar10", password: vPass, deviceId: "v2" })).status === 200, "second device allowed");
    ok((await new Client("v3").post("/api/login", { username: "ravi.kumar10", password: vPass, deviceId: "v3" })).status === 403, "third device refused (2 devices per seat)");

    console.log("\nInstant removal");
    const events = []; const ctrl = new AbortController(); let es = Promise.resolve();
    if (!NETLIFY) es = fetch(BASE + "/api/events", { headers: { Cookie: v.cookie }, signal: ctrl.signal }).then(async res => { const rd = res.body.getReader(); for (;;) { const { value, done } = await rd.read(); if (done) break; events.push(Buffer.from(value).toString()); } }).catch(() => {});
    else ok((await v.get("/api/poll?after=-1")).status === 200, "check-in works while allowed");
    await sleep(300);
    await a.patch(`/api/admin/users/${lockedUser.id}`, { status: "blocked" });
    await sleep(300);
    ok(NETLIFY ? (await v.get("/api/poll?after=0")).status === 401 : events.join("").includes("event: kick"), NETLIFY ? "blocked person's next check-in signs them out" : "blocked person is kicked out instantly (live)");
    ok((await v.get("/api/plots")).status === 401, "blocked person's session no longer works");
    ok((await v.post("/api/login", { username: "ravi.kumar10", password: vPass, deviceId: "v1" })).status === 403, "blocked person cannot sign in again");
    ctrl.abort(); await es;

    console.log("\nAccount recovery & sessions");
    await a.patch(`/api/admin/users/${lockedUser.id}`, { status: "active" });
    r = await a.post(`/api/admin/users/${lockedUser.id}/reset-password`); const temp = r.body.temp; ok(!!temp, "admin reset gives a temporary password");
    const v4 = new Client("v4"); r = await v4.post("/api/login", { username: "ravi.kumar10", password: temp, deviceId: "v1" }); ok(r.body.mustChange === true, "temporary password must be changed");
    ok((await v4.post("/api/password/change", { current: temp, next: "abc" })).status === 400, "weak new password refused");
    ok((await v4.post("/api/password/change", { current: temp, next: "NewSecure2026x" })).status === 200, "password changed");
    r = await a.post("/api/admin/sessions/revoke-all", { company: cid }); ok(r.body.sessions >= 1, "admin can sign everyone out at once");
    ok((await v4.get("/api/plots")).status === 401, "…and their sessions stop working");

    console.log("\nLicence revoke, maintenance, audit");
    const licList = (await dev.get(`/api/admin/licences?company=${cid}`)).body.licences; const salesLic = licList.find(l => l.username === "asha.rao11");
    await dev.post(`/api/admin/licences/${salesLic.id}/revoke`);
    ok((await s.get("/api/plots")).status === 401, "revoking a seat removes that person immediately");
    await dev.patch("/api/admin/settings", { maintenance: true });
    ok((await new Client("m").post("/api/login", { username: "ravi.kumar10", password: "NewSecure2026x", deviceId: "v1" })).status === 503, "maintenance mode locks everyone except super admin");
    await dev.patch("/api/admin/settings", { maintenance: false });
    ok((await dev.get("/api/admin/audit/verify")).body.ok === true, "audit log chain is intact");
    const { DatabaseSync } = require("node:sqlite"); const raw = new DatabaseSync(DBFILE);
    raw.prepare("UPDATE audit SET action='nothing happened' WHERE id=3").run(); raw.close();
    ok((await dev.get("/api/admin/audit/verify")).body.ok === false, "tampering with the audit log is detected");

    console.log("\nWeb hardening");
    r = await new Client("h").get("/");
    ok(/default-src 'self'/.test(r.headers.get("content-security-policy") || "") && r.headers.get("x-frame-options") === "DENY", "security headers present");
    ok((await new Client("h").get("/..%2f..%2fserver.js")).status === 404, "path traversal blocked");
    ok((await new Client("h").get("/data/vsf.db")).status === 404, "database file is not downloadable");
  } catch (e) { fail++; console.error(e); }
  finally { srv.kill(); console.log(`\n${pass} passed, ${fail} failed\n`); try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) {} process.exit(fail ? 1 : 0); }
})();

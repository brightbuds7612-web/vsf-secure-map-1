"use strict";
/* Vishwas Sandalwood Farms — secure digital map server.
   Zero third-party dependencies: Node 22.13+ (built-in node:sqlite, crypto, http).

   Run:        node server.js                  (http://localhost:8790)
   Options:    PORT=8790  HOST=0.0.0.0  VSF_DATA=./data  VSF_SECURE=1 (behind HTTPS)  VSF_SECRET_KEY=...  VSF_TRUST_PROXY=1
   Recovery:   node server.js --recover <username>   → new temporary password, 2FA reset, all sessions ended */
const http = require("http");
const path = require("path");
const fs = require("fs");
const C = require("./lib/crypto");
const D = require("./lib/db");
const { securityHeaders, parseCookies, readJson, send, serveStatic, Router, Hub } = require("./lib/http");
const { makeApi } = require("./lib/api");

const ROOT = __dirname;
// Railway: listens publicly, sits behind Railway's HTTPS proxy, and keeps data on the attached volume automatically
const RAILWAY = !!process.env.RAILWAY_ENVIRONMENT || !!process.env.RAILWAY_PROJECT_ID;
const env1 = (k, d) => process.env[k] != null && process.env[k] !== "" ? process.env[k] : d;
const DATA = path.resolve(env1("VSF_DATA", process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(ROOT, "data")));
const PUBLIC = path.join(ROOT, "public");
const PORT = +process.env.PORT || 8790, HOST = env1("HOST", RAILWAY ? "0.0.0.0" : "127.0.0.1");
const SECURE = env1("VSF_SECURE", RAILWAY ? "1" : "0") === "1", TRUST_PROXY = env1("VSF_TRUST_PROXY", RAILWAY ? "1" : "0") === "1";
if (RAILWAY && !process.env.RAILWAY_VOLUME_MOUNT_PATH && !process.env.VSF_DATA)
  console.warn("\n  WARNING: no Railway volume attached. Accounts and codes will be LOST on the next deploy. Add a volume (mount path /data).\n");

fs.mkdirSync(DATA, { recursive: true });
C.loadKey(DATA);
const db = D.open(DATA);

// ---------- CLI recovery (needs access to the server itself) ----------
const ri = process.argv.indexOf("--recover");
if (ri > 0) {
  const name = process.argv[ri + 1], u = name && db.prepare("SELECT * FROM users WHERE username=?").get(name);
  if (!u) { console.error("No such user."); process.exit(1); }
  const temp = C.genPassword();
  db.prepare("UPDATE users SET pass_hash=?, must_change=1, totp_enabled=0, totp_secret=NULL, totp_last_step=0, failed=0, locked_until=0, status='active' WHERE id=?").run(C.hashPassword(temp), u.id);
  db.prepare("UPDATE sessions SET revoked=1, revoke_reason='recovery' WHERE user_id=?").run(u.id);
  D.audit(db, { companyId: u.company_id, user: u, ip: "console", action: "recovery.cli" });
  console.log(`\nUser ${u.username}: temporary password  ${temp}\nTwo-factor sign-in was reset; set it up again at the next sign-in.\n`);
  process.exit(0);
}

const router = new Router(), hub = new Hub();
const api = makeApi({ db, hub, router, dataDir: DATA, publicDir: PUBLIC, secure: SECURE });

const server = http.createServer(async (req, res) => {
  securityHeaders(res, SECURE);
  const url = new URL(req.url, "http://localhost"), method = req.method;
  const ip = (TRUST_PROXY && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress;
  if (!url.pathname.startsWith("/api/")) {
    if (method !== "GET" && method !== "HEAD") return send(res, 405, { error: "Method not allowed" });
    if (url.pathname === "/admin") { res.writeHead(302, { Location: "/admin/" }); return res.end(); }
    if (!serveStatic(PUBLIC, req, res)) send(res, 404, "Not found");
    return;
  }
  const ctx = { req, res, ip, method, query: Object.fromEntries(url.searchParams), cookies: parseCookies(req), user: null, session: null };
  try {
    // CSRF: state-changing calls must come from this site's own scripts
    if (method !== "GET") {
      if (req.headers["x-vsf"] !== "1") throw Object.assign(new Error("Blocked request."), { status: 403 });
      const origin = req.headers.origin; if (origin && new URL(origin).host !== req.headers.host) throw Object.assign(new Error("Blocked cross-site request."), { status: 403 });
    }
    const m = router.match(method, url.pathname); if (!m) return send(res, 404, { error: "Not found" });
    const live = api.loadSession(ctx); if (live) { ctx.session = live.s; ctx.user = live.u; }
    ctx.params = m.params; ctx.body = method === "GET" ? {} : await readJson(req);
    const out = await m.handler(ctx);
    if (m.opts.stream) return;           // handler wrote the response itself
    send(res, 200, out ?? { ok: true });
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: status === 500 ? "Something went wrong on the server." : e.message, ...(e.extra || {}) });
  }
});

// daily automatic backup (keeps the last 14)
function dailyBackup() {
  try {
    const dir = path.join(DATA, "backups"); fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `vsf-${new Date().toISOString().slice(0, 10)}.db`);
    if (!fs.existsSync(f)) db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
    fs.readdirSync(dir).filter(x => x.endsWith(".db")).sort().slice(0, -14).forEach(x => fs.rmSync(path.join(dir, x)));
  } catch (e) { console.error("backup failed:", e.message); }
}
setInterval(dailyBackup, 6 * 3600e3).unref(); dailyBackup();
// tidy expired sessions
setInterval(() => db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now() - 7 * 864e5), 3600e3).unref();

server.listen(PORT, HOST, () => console.log(`Vishwas Sandalwood Farms secure map → http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}  (data: ${DATA})`));

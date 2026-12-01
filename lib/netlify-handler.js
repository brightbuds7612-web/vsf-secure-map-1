"use strict";
/* Serverless request handler (Netlify Functions, Web Request → Response).
   Runs the exact same API rules as server.js, on a database kept in Netlify Blobs. */
const C = require("./crypto");
const { securityHeaders, parseCookies, send, Router } = require("./http");
const { makeApi } = require("./api");
const { PollHub, dbLimiter } = require("./pollhub");
const { BlobDb, ensureSecretKey } = require("./blobdb");

const bdb = new BlobDb();
let built = { gen: -1, api: null, router: null };
function apiFor(db) {
  if (built.gen === bdb.gen) return built;
  const router = new Router();
  const api = makeApi({ db, hub: new PollHub(db), router, dataDir: null, publicDir: null, secure: true, live: "poll", limiter: dbLimiter(db), touchMs: 120e3, files: false, quiet: built.gen !== -1 });
  built = { gen: bdb.gen, api, router }; return built;
}

class FakeRes {
  constructor() { this.statusCode = 200; this.h = {}; this.body = ""; this.headersSent = false; }
  setHeader(k, v) { this.h[k.toLowerCase()] = v; } getHeader(k) { return this.h[k.toLowerCase()]; }
  writeHead(s, hs = {}) { this.statusCode = s; for (const [k, v] of Object.entries(hs)) this.setHeader(k, v); this.headersSent = true; }
  write() {} end(b) { if (b != null) this.body = b; }
}

let keyReady = false;
async function handle(request, context = {}) {
  if (!keyReady) { await ensureSecretKey(); C.loadKey(null); keyReady = true; }
  const url = new URL(request.url), method = request.method;
  const headers = {}; request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  const ip = context.ip || headers["x-nf-client-connection-ip"] || "";
  const raw = method === "GET" || method === "HEAD" ? "" : await request.text();
  if (raw.length > 64 * 1024) return new Response(JSON.stringify({ error: "Request too large" }), { status: 413 });

  for (let attempt = 0; attempt < 12; attempt++) {
    let db; try { db = await bdb.open(); } catch (e) { console.error("load failed:", e.message); bdb.close(); await new Promise(r => setTimeout(r, 100)); continue; }
    const { api, router } = apiFor(db), before = bdb.changes();
    const res = new FakeRes(); securityHeaders(res, true);
    const ctx = { req: { headers }, res, ip, method, query: Object.fromEntries(url.searchParams), cookies: parseCookies({ headers }), user: null, session: null };
    try {
      if (method !== "GET") {
        if (headers["x-vsf"] !== "1") throw Object.assign(new Error("Blocked request."), { status: 403 });
        if (headers.origin && new URL(headers.origin).host !== (headers.host || url.host)) throw Object.assign(new Error("Blocked cross-site request."), { status: 403 });
      }
      const m = router.match(method, url.pathname);
      if (!m) send(res, 404, { error: "Not found" });
      else {
        const live = api.loadSession(ctx); if (live) { ctx.session = live.s; ctx.user = live.u; }
        ctx.params = m.params;
        if (method === "GET") ctx.body = {};
        else { try { const v = raw ? JSON.parse(raw) : {}; ctx.body = v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch (_) { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); } }
        const out = await m.handler(ctx);
        if (!m.opts.stream) send(res, 200, out ?? { ok: true });
      }
    } catch (e) {
      const status = e.status || 500; if (status === 500) console.error(e);
      send(res, status, { error: status === 500 ? "Something went wrong on the server." : e.message, ...(e.extra || {}) });
    }
    // persist anything this request changed (failed sign-ins count too); re-run if someone else saved first
    if (bdb.changes() !== before) {
      let saved = false; try { saved = await bdb.save(); } catch (e) { console.error("save failed:", e.message); bdb.close(); }
      if (!saved) { await new Promise(r => setTimeout(r, 40 + Math.random() * 160 * (attempt + 1))); continue; }
    }
    const h = new Headers();
    for (const [k, v] of Object.entries(res.h)) [].concat(v).forEach(x => h.append(k, String(x)));
    return new Response(method === "HEAD" ? null : res.body, { status: res.statusCode, headers: h });
  }
  return new Response(JSON.stringify({ error: "The server is busy. Please try again." }), { status: 503, headers: { "Content-Type": "application/json" } });
}

module.exports = { handle };

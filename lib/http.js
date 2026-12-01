"use strict";
/* Minimal, hardened HTTP layer: router, JSON bodies, cookies, security headers, static files, rate limits, live events. */
const fs = require("fs");
const path = require("path");

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8" };

function securityHeaders(res, secure) {
  res.setHeader("Content-Security-Policy", [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'"].join("; "));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
}

function parseCookies(req) {
  const out = {}; (req.headers.cookie || "").split(";").forEach(p => { const i = p.indexOf("="); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
function setCookie(res, name, value, { maxAge, secure }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Strict"];
  if (maxAge != null) parts.push(`Max-Age=${Math.floor(maxAge)}`);
  if (secure) parts.push("Secure");
  const prev = res.getHeader("Set-Cookie"); res.setHeader("Set-Cookie", [].concat(prev || [], parts.join("; ")));
}

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(Object.assign(new Error("Request too large"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { if (!chunks.length) return resolve({}); try { const v = JSON.parse(Buffer.concat(chunks).toString("utf8")); resolve(v && typeof v === "object" && !Array.isArray(v) ? v : {}); } catch (_) { reject(Object.assign(new Error("Invalid JSON"), { status: 400 })); } });
    req.on("error", reject);
  });
}

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body), json = !isBuf && typeof body !== "string";
  res.writeHead(status, { "Content-Type": json ? "application/json; charset=utf-8" : (headers["Content-Type"] || "text/plain; charset=utf-8"), "Cache-Control": "no-store", ...headers });
  res.end(json ? JSON.stringify(body) : body);
}

function serveStatic(root, req, res) {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const file = path.normalize(path.join(root, p));
  if (!file.startsWith(path.normalize(root + path.sep))) return false;                 // no path traversal
  if (path.basename(file).startsWith(".")) return false;
  let st; try { st = fs.statSync(file); } catch (_) { return false; }
  if (!st.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  // code and pages are revalidated on every load (so updates and security fixes reach people at once); images may be cached
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const headers = { "Content-Type": TYPES[ext] || "application/octet-stream", ETag: etag, "Cache-Control": [".html", ".js", ".css", ".json"].includes(ext) ? "no-cache" : "public, max-age=86400" };
  if (req.headers["if-none-match"] === etag) { res.writeHead(304, headers); res.end(); return true; }
  res.writeHead(200, { ...headers, "Content-Length": st.size });
  if (req.method === "HEAD") { res.end(); return true; }
  fs.createReadStream(file).pipe(res); return true;
}

// fixed-window rate limiter (per key)
class Limiter {
  constructor(max, windowMs) { this.max = max; this.win = windowMs; this.m = new Map(); setInterval(() => { const now = Date.now(); for (const [k, v] of this.m) if (v.reset < now) this.m.delete(k); }, 60000).unref(); }
  hit(key) { const now = Date.now(); let v = this.m.get(key); if (!v || v.reset < now) { v = { n: 0, reset: now + this.win }; this.m.set(key, v); } v.n++; return { ok: v.n <= this.max, retry: Math.ceil((v.reset - now) / 1000) }; }
}

// tiny router
class Router {
  constructor() { this.routes = []; }
  on(method, pattern, handler, opts = {}) { const keys = []; const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "$"); this.routes.push({ method, re, keys, handler, opts }); }
  match(method, pathname) { for (const r of this.routes) { if (r.method !== method) continue; const m = r.re.exec(pathname); if (m) { const params = {}; r.keys.forEach((k, i) => params[k] = decodeURIComponent(m[i + 1])); return { ...r, params }; } } return null; }
}

// live events (Server-Sent Events): instant sign-out, plot updates, admin alerts
class Hub {
  constructor() { this.clients = new Set(); setInterval(() => this.clients.forEach(c => c.res.write(": ping\n\n")), 25000).unref(); }
  add(res, info) { res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" }); res.write("retry: 4000\n\n"); const c = { res, ...info }; this.clients.add(c); res.on("close", () => this.clients.delete(c)); return c; }
  emit(filter, event, data) { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of this.clients) if (filter(c)) { try { c.res.write(msg); } catch (_) {} } }
  close(filter, event, data) { for (const c of [...this.clients]) if (filter(c)) { try { c.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); c.res.end(); } catch (_) {} this.clients.delete(c); } }
}

module.exports = { securityHeaders, parseCookies, setCookie, readJson, send, serveStatic, Limiter, Router, Hub };

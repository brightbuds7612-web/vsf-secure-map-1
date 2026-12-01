"use strict";
/* SQLite schema (Node's built-in node:sqlite). One file: data/vsf.db */
const { DatabaseSync } = require("node:sqlite");
const path = require("path");
const fs = require("fs");
const { sha256 } = require("./crypto");

function open(dataDir, { wal = true } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, "vsf.db"));
  db.exec(`
  PRAGMA journal_mode = ${wal ? "WAL" : "DELETE"};
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, seat_limit INTEGER NOT NULL DEFAULT 100,
    expires_at TEXT, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, company_id INTEGER REFERENCES companies(id), username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    first TEXT, last TEXT, mobile TEXT, email TEXT, role TEXT NOT NULL, pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0,
    totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0, totp_last_step INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active', failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
    licence_id INTEGER, terms_at TEXT, created_at TEXT NOT NULL, last_login_at TEXT, pw_changed_at TEXT);
  CREATE TABLE IF NOT EXISTS licence_batches (
    id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id), label TEXT, count INTEGER NOT NULL,
    role TEXT NOT NULL, expires_at TEXT, created_by INTEGER, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS licences (
    id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id), batch_id INTEGER REFERENCES licence_batches(id),
    code_hash TEXT NOT NULL UNIQUE, hint TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unused',
    expires_at TEXT, user_id INTEGER, redeemed_at TEXT, created_at TEXT NOT NULL, note TEXT);
  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id),
    device_id TEXT, ua TEXT, ip TEXT, stage TEXT NOT NULL, active_company INTEGER,
    created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, revoke_reason TEXT);
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS plots (
    company_id INTEGER NOT NULL REFERENCES companies(id), plot_id TEXT NOT NULL, data TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1, updated_by INTEGER, updated_at TEXT, PRIMARY KEY (company_id, plot_id));
  CREATE TABLE IF NOT EXISTS plot_history (
    id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, plot_id TEXT NOT NULL, user_id INTEGER, username TEXT,
    before TEXT, after TEXT, at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS plot_history_p ON plot_history(company_id, plot_id);
  CREATE TABLE IF NOT EXISTS approvals (
    id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, plot_id TEXT NOT NULL, requested_by INTEGER NOT NULL, change TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', decided_by INTEGER, decided_at TEXT, created_at TEXT NOT NULL, note TEXT);
  CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY, at TEXT NOT NULL, company_id INTEGER, user_id INTEGER, username TEXT, ip TEXT,
    action TEXT NOT NULL, detail TEXT, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, session_id INTEGER, user_id INTEGER, kind TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ratelimit (key TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL);
  `);
  return db;
}

const DEFAULT_SETTINGS = {
  maintenance: "0",            // 1 = only super admins can sign in
  require_2fa: "admins",       // "admins" | "all" | "none"
  idle_minutes: "30",          // sign out after this much inactivity
  absolute_hours: "12",        // session hard limit
  devices_per_seat: "2",
  lock_after: "5",             // failed passwords before lockout
  lock_minutes: "15",
  approval_statuses: "Agreement Done,Registered,Sold,Sold Back,Resale,Cancelled",
  editors_need_approval: "0",  // 0 = editors have full direct access; sales agents always need approval for the statuses above
  terms_version: "1",
};
function settings(db) {
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const s = { ...DEFAULT_SETTINGS }; rows.forEach(r => s[r.key] = r.value); return s;
}
function setSetting(db, k, v) { db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k, String(v)); }

// tamper-evident audit log: each row's hash covers the previous row's hash
function audit(db, { companyId = null, user = null, ip = null, action, detail = null }) {
  const prev = db.prepare("SELECT hash FROM audit ORDER BY id DESC LIMIT 1").get();
  const at = new Date().toISOString(), prev_hash = prev ? prev.hash : "GENESIS";
  const d = detail == null ? null : (typeof detail === "string" ? detail : JSON.stringify(detail));
  const hash = sha256([prev_hash, at, companyId, user?.id ?? null, user?.username ?? null, ip, action, d].join("|"));
  db.prepare("INSERT INTO audit(at,company_id,user_id,username,ip,action,detail,prev_hash,hash) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(at, companyId, user?.id ?? null, user?.username ?? null, ip, action, d, prev_hash, hash);
}
function verifyAudit(db) {
  let prev = "GENESIS", n = 0;
  for (const r of db.prepare("SELECT * FROM audit ORDER BY id").iterate()) {
    const h = sha256([prev, r.at, r.company_id, r.user_id, r.username, r.ip, r.action, r.detail].join("|"));
    if (r.prev_hash !== prev || r.hash !== h) return { ok: false, brokenAt: r.id, checked: n };
    prev = r.hash; n++;
  }
  return { ok: true, checked: n };
}

module.exports = { open, settings, setSetting, audit, verifyAudit, DEFAULT_SETTINGS };

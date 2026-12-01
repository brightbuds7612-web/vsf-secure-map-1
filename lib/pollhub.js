"use strict";
/* For hosts without long-lived connections (Netlify): the same interface as the live Hub, backed by the database.
   - clients: devices seen in the last 3 minutes (used for "online now" and for delivering notices)
   - emit(): stores a notice for each matching device; pages pick it up at their next check-in
   - close(): nothing to do — the session is already revoked in the database, so the next check-in signs the page out */
class PollHub {
  constructor(db) { this.db = db; }
  get clients() {
    const since = Date.now() - 3 * 60e3;
    const rows = this.db.prepare(`SELECT s.id AS sessionId, s.user_id AS userId, u.role AS role, COALESCE(s.active_company, u.company_id) AS companyId
      FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.revoked=0 AND s.stage='full' AND s.last_seen>?`).all(since);
    return new Set(rows.map(r => ({ ...r, res: { write() {}, end() {} } })));
  }
  add() { throw Object.assign(new Error("Live connection not available on this host."), { status: 404 }); }
  emit(filter, kind, data) {
    const now = Date.now(), ins = this.db.prepare("INSERT INTO events(at,session_id,user_id,kind,data) VALUES(?,?,?,?,?)");
    for (const c of this.clients) if (filter(c)) ins.run(now, c.sessionId, c.userId, kind, JSON.stringify(data));
    this.db.prepare("DELETE FROM events WHERE at<?").run(now - 864e5);
  }
  close() {}
}

// rate limits shared by every server instance (stored in the database)
function dbLimiter(db) {
  return (max, windowMs, name) => ({
    hit(key) {
      const k = `${name}:${key}`, now = Date.now();
      let r = db.prepare("SELECT n, reset FROM ratelimit WHERE key=?").get(k);
      if (!r || r.reset < now) { r = { n: 0, reset: now + windowMs }; }
      r.n++;
      db.prepare("INSERT INTO ratelimit(key,n,reset) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET n=excluded.n, reset=excluded.reset").run(k, r.n, r.reset);
      if (Math.random() < 0.02) db.prepare("DELETE FROM ratelimit WHERE reset<?").run(now);
      return { ok: r.n <= max, retry: Math.ceil((r.reset - now) / 1000) };
    },
  });
}

module.exports = { PollHub, dbLimiter };

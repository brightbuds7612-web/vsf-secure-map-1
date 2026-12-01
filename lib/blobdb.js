"use strict";
/* The whole database lives in one blob. Each server instance keeps a working copy in /tmp and:
   - re-downloads it only when the blob has changed (cheap metadata check per request)
   - after a request that changed anything, saves it back ONLY IF nobody else saved in between
     (conditional write on the blob's ETag). If someone did, the request is re-run on the fresh copy.
   That gives the same "one change at a time" guarantee as the single-server version. */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const D = require("./db");
const { getStore } = require("./blobs");

const KEY = "db";
// Netlify Blobs takes string | ArrayBuffer | Blob, not Node's Buffer
const ab = buf => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
class BlobDb {
  constructor() { this.db = null; this.etag = null; this.dir = null; this.gen = 0; }
  store() { return getStore("vsf"); }
  async open() {
    const st = this.store(), meta = await st.getMetadata(KEY);
    if (this.db && ((meta && meta.etag === this.etag) || (!meta && this.etag === null))) return this.db;
    this.close();
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), "vsf-"));
    if (meta) {
      const r = await st.getWithMetadata(KEY, { type: "arrayBuffer" });
      fs.writeFileSync(path.join(this.dir, "vsf.db"), Buffer.from(r.data)); this.etag = r.etag;
    } else this.etag = null;
    this.db = D.open(this.dir, { wal: false }); this.gen++;
    return this.db;
  }
  changes() { return this.db.prepare("SELECT total_changes() AS c").get().c; }
  /** true when saved; false when someone else saved first (caller re-runs the request) */
  async save() {
    const st = this.store(), bytes = fs.readFileSync(path.join(this.dir, "vsf.db"));
    const r = await st.set(KEY, ab(bytes), this.etag ? { onlyIfMatch: this.etag } : { onlyIfNew: true });
    if (r && r.modified === false) { this.close(); return false; }
    this.etag = (r && r.etag) || (await st.getMetadata(KEY))?.etag || null;
    this.dailyBackup(bytes).catch(() => {});
    return true;
  }
  async dailyBackup(bytes) {
    const b = getStore("vsf-backups"), day = new Date().toISOString().slice(0, 10);
    await b.set(`vsf-${day}.db`, ab(bytes), { onlyIfNew: true });
    if (Math.random() < 0.1) { const { blobs } = await b.list(); blobs.map(x => x.key).sort().slice(0, -14).forEach(k => b.delete(k)); }
  }
  close() { try { this.db && this.db.close(); } catch (_) {} this.db = null; this.etag = null; if (this.dir) try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch (_) {} this.dir = null; }
}

// the encryption key for authenticator secrets: VSF_SECRET_KEY, else one random key kept in the store
async function ensureSecretKey() {
  if (process.env.VSF_SECRET_KEY) return;
  const st = getStore("vsf-keys"); let k = await st.get("secret-key");
  if (!k) { const fresh = crypto.randomBytes(32).toString("base64"); await st.set("secret-key", fresh, { onlyIfNew: true }); k = await st.get("secret-key"); }
  process.env.VSF_SECRET_KEY = String(k);
}

module.exports = { BlobDb, ensureSecretKey };

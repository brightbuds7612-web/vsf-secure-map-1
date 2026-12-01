"use strict";
/* Storage for hosts without a permanent disk.
   On Netlify: Netlify Blobs with strong consistency.
   For local testing (VSF_LOCAL_BLOBS=<folder>): a file-based store with the same calls, including conditional writes. */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function localStore(root, name) {
  const dir = path.join(root, name); fs.mkdirSync(dir, { recursive: true });
  const file = key => path.join(dir, encodeURIComponent(key));
  const etagOf = buf => `"${crypto.createHash("sha1").update(buf).digest("hex")}"`;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // reads/writes retry briefly (Windows briefly locks a file another process is touching)
  async function read(key) { for (let i = 0; i < 50; i++) { try { return fs.readFileSync(file(key)); } catch (e) { if (e.code === "ENOENT") return null; await sleep(10); } } throw new Error("store busy"); }
  // an exclusive lock file makes compare-and-write atomic across processes (Netlify Blobs does this server-side)
  async function locked(key, fn) {
    const lk = file(key) + ".lock";
    for (let i = 0; i < 500; i++) {
      let fd; try { fd = fs.openSync(lk, "wx"); } catch (_) { if (i % 100 === 99) { try { if (Date.now() - fs.statSync(lk).mtimeMs > 5000) fs.rmSync(lk, { force: true }); } catch (_) {} } await sleep(5 + Math.random() * 10); continue; }
      try { return await fn(); } finally { fs.closeSync(fd); fs.rmSync(lk, { force: true }); }
    }
    throw new Error("store busy");
  }
  return {
    async getMetadata(key) { const b = await read(key); return b ? { etag: etagOf(b), metadata: {} } : null; },
    async getWithMetadata(key) { const b = await read(key); return b ? { data: b.buffer.slice(b.byteOffset, b.byteOffset + b.length), etag: etagOf(b), metadata: {} } : null; },
    async get(key, opts = {}) { const b = await read(key); if (!b) return null; return opts.type === "arrayBuffer" ? b.buffer.slice(b.byteOffset, b.byteOffset + b.length) : b.toString("utf8"); },
    async set(key, value, opts = {}) {
      const buf = Buffer.isBuffer(value) ? value : Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : String(value));
      return locked(key, async () => {
        const curBuf = await read(key), cur = curBuf ? etagOf(curBuf) : null;
        if (opts.onlyIfNew && cur) return { modified: false, etag: cur };
        if (opts.onlyIfMatch && cur !== opts.onlyIfMatch) return { modified: false, etag: cur };
        const tmp = file(key) + ".tmp" + process.pid; fs.writeFileSync(tmp, buf);
        for (let i = 0; ; i++) { try { fs.renameSync(tmp, file(key)); break; } catch (e) { if (i > 100) throw e; await sleep(10); } }
        return { modified: true, etag: etagOf(buf) };
      });
    },
    async delete(key) { fs.rmSync(file(key), { force: true }); },
    async list() { return { blobs: fs.readdirSync(dir).filter(f => !f.includes(".tmp") && !f.endsWith(".lock")).map(f => ({ key: decodeURIComponent(f) })) }; },
  };
}

function getStore(name) {
  if (process.env.VSF_LOCAL_BLOBS) return localStore(process.env.VSF_LOCAL_BLOBS, name);
  const { getStore: gs } = require("@netlify/blobs");
  return gs({ name, consistency: "strong" });
}

module.exports = { getStore };

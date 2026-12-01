"use strict";
/* Security primitives — Node's built-in crypto only (no third-party packages).
   - Passwords: scrypt (N=2^15, r=8, p=1, 64-byte key) with a per-password random salt.
   - Session / licence tokens: 256-bit random values; only their SHA-256 hashes are stored.
   - TOTP (RFC 6238, 30 s, 6 digits) for authenticator apps; secrets encrypted at rest with AES-256-GCM. */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(pw).normalize("NFKC"), salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}
function verifyPassword(pw, stored) {
  try {
    const [alg, N, r, p, s, k] = String(stored).split("$");
    if (alg !== "scrypt") return false;
    const want = Buffer.from(k, "base64");
    const got = crypto.scryptSync(String(pw).normalize("NFKC"), Buffer.from(s, "base64"), want.length, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
    return crypto.timingSafeEqual(want, got);
  } catch (_) { return false; }
}
// a dummy hash so failed lookups take the same time as real checks (no username probing by timing)
const DUMMY = hashPassword(crypto.randomBytes(12).toString("hex"));

const sha256 = s => crypto.createHash("sha256").update(String(s)).digest("hex");
const token = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no 0/O/1/I
function code(n) { const b = crypto.randomBytes(n); let s = ""; for (let i = 0; i < n; i++) s += ABC[b[i] % 32]; return s; }
function licenceCode() { const c = code(12); return `VSF-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`; }   // ~60 bits
const normLicence = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^VSF/, "");
function genPassword() {
  const up = "ABCDEFGHJKLMNPQRSTUVWXYZ", lo = "abcdefghijkmnpqrstuvwxyz", dg = "23456789", sy = "@#$%&*!";
  const pick = (set, n) => { const b = crypto.randomBytes(n); let s = ""; for (let i = 0; i < n; i++) s += set[b[i] % set.length]; return s; };
  return pick(up, 3) + pick(lo, 4) + pick(sy, 1) + pick(dg, 4) + pick(lo, 2);
}

// ---------- server key (AES-256-GCM for TOTP secrets) ----------
let KEY = null;
function loadKey(dataDir) {
  if (process.env.VSF_SECRET_KEY) { KEY = crypto.createHash("sha256").update(process.env.VSF_SECRET_KEY).digest(); return; }
  const f = path.join(dataDir, "secret.key");
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString("base64"), { mode: 0o600 });
  KEY = Buffer.from(fs.readFileSync(f, "utf8").trim(), "base64");
}
function seal(plain) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const ct = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return `gcm$${iv.toString("base64")}$${c.getAuthTag().toString("base64")}$${ct.toString("base64")}`;
}
function unseal(s) {
  const [, iv, tag, ct] = String(s).split("$");
  const d = crypto.createDecipheriv("aes-256-gcm", KEY, Buffer.from(iv, "base64")); d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}

// ---------- TOTP ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(buf) { let bits = 0, val = 0, out = ""; for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; }
function unbase32(s) { let bits = 0, val = 0; const out = []; for (const ch of String(s).toUpperCase().replace(/=+$/, "")) { const i = B32.indexOf(ch); if (i < 0) continue; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); }
const newTotpSecret = () => base32(crypto.randomBytes(20));
function hotp(secret, counter) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", unbase32(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, "0");
}
/** returns the matched time-step (for replay protection) or -1 */
function totpCheck(secret, codeStr, now = Date.now(), window = 1) {
  const c = String(codeStr || "").replace(/\D/g, ""); if (c.length !== 6) return -1;
  const step = Math.floor(now / 30000);
  for (let w = -window; w <= window; w++) {
    const cand = hotp(secret, step + w);
    if (crypto.timingSafeEqual(Buffer.from(cand), Buffer.from(c))) return step + w;
  }
  return -1;
}
const totpNow = (secret, now = Date.now()) => hotp(secret, Math.floor(now / 30000));
const otpauth = (secret, account, issuer = "Vishwas Sandalwood Farms") =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

module.exports = { hashPassword, verifyPassword, DUMMY, sha256, token, code, licenceCode, normLicence, genPassword, loadKey, seal, unseal, newTotpSecret, totpCheck, totpNow, otpauth, hotp };

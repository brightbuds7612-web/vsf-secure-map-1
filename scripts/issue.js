"use strict";
/* Issue licence codes from the server console (recorded in the audit log).
   node scripts/issue.js [count=1] [role=viewer] [company="Vishwas Sandalwood Farms"] [days=30]
   Roles: admin, editor, sales, viewer, auditor. The company is created (100 seats, 1 year) if it doesn't exist. */
const path = require("path");
const C = require("../lib/crypto");
const D = require("../lib/db");
const DATA = path.resolve(process.env.VSF_DATA || path.join(__dirname, "..", "data"));
const [count = "1", role = "viewer", company = "Vishwas Sandalwood Farms", days = "30"] = process.argv.slice(2);
const ROLES = ["admin", "editor", "sales", "viewer", "auditor"];
if (!ROLES.includes(role)) { console.error("Role must be one of: " + ROLES.join(", ")); process.exit(1); }
const n = Math.max(1, Math.min(500, +count || 1)), d = Math.max(1, Math.min(3650, +days || 30));
const db = D.open(DATA), now = new Date().toISOString();
let co = db.prepare("SELECT * FROM companies WHERE name=?").get(company);
if (!co) {
  db.prepare("INSERT INTO companies(name,seat_limit,expires_at,created_at) VALUES(?,?,?,?)").run(company, 100, new Date(Date.now() + 365 * 864e5).toISOString(), now);
  co = db.prepare("SELECT * FROM companies WHERE name=?").get(company);
  D.audit(db, { companyId: co.id, ip: "console", action: "company.create", detail: { name: company, seats: 100 } });
  console.log(`Created company "${company}" (100 seats, licence for 1 year).`);
}
const used = db.prepare("SELECT COUNT(*) n FROM licences WHERE company_id=? AND status IN ('active','unused')").get(co.id).n;
if (used + n > co.seat_limit) { console.error(`Only ${co.seat_limit - used} free seats left.`); process.exit(1); }
const exp = new Date(Date.now() + d * 864e5).toISOString(), codes = [];
db.prepare("INSERT INTO licence_batches(company_id,label,count,role,expires_at,created_by,created_at) VALUES(?,?,?,?,?,?,?)").run(co.id, `console: ${n} x ${role}`, n, role, exp, null, now);
const batch = db.prepare("SELECT last_insert_rowid() id").get().id;
const ins = db.prepare("INSERT INTO licences(company_id,batch_id,code_hash,hint,role,expires_at,created_at) VALUES(?,?,?,?,?,?,?)");
for (let i = 0; i < n; i++) { const c = C.licenceCode(), k = C.normLicence(c); ins.run(co.id, batch, C.sha256(k), k.slice(-4), role, exp, now); codes.push(c); }
D.audit(db, { companyId: co.id, ip: "console", action: "licences.create", detail: { count: n, role, days: d, batch } });
// also save a CSV in the private data folder (never published; listed in .gitignore)
const fs = require("fs"), dir = path.join(DATA, "exports"); fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `licence-codes-${now.slice(0, 10)}-batch${batch}.csv`);
fs.writeFileSync(file, "﻿no,licence_code,role,company,valid_until\n" + codes.map((c, i) => `${i + 1},${c},${role},"${company}",${exp.slice(0, 10)}`).join("\n") + "\n");
console.log(`\n${n} ${role} code(s) for "${company}", valid until ${exp.slice(0, 10)}. Shown only now:\n\n  ${codes.join("\n  ")}\n\nSaved: ${file}\n`);

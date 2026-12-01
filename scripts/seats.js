"use strict";
/* Change a company's seat limit from the server console (recorded in the audit log).
   node scripts/seats.js <seats> [company="Vishwas Sandalwood Farms"] */
const path = require("path");
const D = require("../lib/db");
const DATA = path.resolve(process.env.VSF_DATA || path.join(__dirname, "..", "data"));
const [seats, company = "Vishwas Sandalwood Farms"] = process.argv.slice(2);
const n = Math.max(1, Math.min(10000, +seats || 0)); if (!n) { console.error("Give the number of seats."); process.exit(1); }
const db = D.open(DATA), co = db.prepare("SELECT * FROM companies WHERE name=?").get(company);
if (!co) { console.error(`No company "${company}".`); process.exit(1); }
db.prepare("UPDATE companies SET seat_limit=? WHERE id=?").run(n, co.id);
D.audit(db, { companyId: co.id, ip: "console", action: "company.update", detail: { seats: n, before: co.seat_limit } });
console.log(`"${company}": seats ${co.seat_limit} → ${n}`);

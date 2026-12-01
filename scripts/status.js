"use strict";
/* Read-only summary of the server's data: node scripts/status.js */
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const DATA = path.resolve(process.env.VSF_DATA || path.join(__dirname, "..", "data"));
const db = new DatabaseSync(path.join(DATA, "vsf.db"), { readOnly: true });
console.log("Users:", db.prepare("SELECT username, role, status, totp_enabled AS twoFactor FROM users").all());
console.log("Companies:", db.prepare("SELECT id, name, seat_limit, status, substr(expires_at,1,10) AS expires FROM companies").all());
console.log("Licence codes:", db.prepare("SELECT company_id, role, status, COUNT(*) AS n FROM licences GROUP BY company_id, role, status").all());

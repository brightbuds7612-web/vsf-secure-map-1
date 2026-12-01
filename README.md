# Vishwas Sandalwood Farms: Secure Digital Map

This is the version you sell to companies. It runs on its own server, and every access decision is made there.
It has **no third-party packages**: only Node.js 22.13 or newer is needed.

## Run it on this computer
```
cd 06_Secure_App
node server.js
```
Open http://localhost:8790. On the very first start, the server window prints a **setup code**:
1. Tap the switch. The computer screen shows **Set up the developer account**.
2. Enter the setup code, the username `siddharth` and a strong password.
3. Scan the QR code with **Google Authenticator** or **Microsoft Authenticator** and enter the 6-digit code.
4. Open the **Admin console**, using the button at the top of the map or `/admin/`. Create your first company, then issue licence codes.

## What each role can do
| Role | Map | Change plots | Final sale statuses* | Buyer and amount | Admin console |
|---|---|---|---|---|---|
| Super admin (you) | ✓ | ✓ | direct | ✓ | everything, all companies |
| Company admin | ✓ | ✓ | direct | ✓ | their company: people, codes, devices, approvals, audit |
| Editor | ✓ | ✓ | needs approval | ✓ | no |
| Sales agent | ✓ | book / hold / available, buyer name | needs approval | buyer only | no |
| Viewer | ✓ | no | no | hidden | no |
| Auditor | ✓ | no | no | ✓ | read-only, including the audit log |

\* By default the final sale statuses are Agreement Done, Registered, Sold, Sold Back, Resale and Cancelled. You can change the list in Security settings.

## Security built in
- **Licence seats:** each company gets a seat limit (100 by default) and a licence end date. Each licence code works once and is tied to the person who uses it. Codes are shown only when created; the database keeps only a fingerprint. Revoking a code frees the seat and removes that person immediately.
- **Two-factor sign-in** with an authenticator app. It's required for admins; you can require it for everyone. Codes can't be reused.
- **Instant removal:** blocking, removing, revoking a seat, changing a role, resetting a password or suspending a company signs that person out on every device within a second.
- **Lockout:** 5 wrong passwords lock the account for 15 minutes, and admins are alerted. Unknown usernames get the same answer as wrong passwords, so nobody can probe for names. Each network has its own sign-in rate limit.
- **Passwords** use scrypt hashing, need at least 10 characters with letters and numbers, and common passwords are refused. Temporary passwords must be changed at first use.
- **Sessions:** cookies the page's scripts can't read; signed out after 30 minutes idle and after 12 hours at most; at most 2 devices per seat. Admins can see every device and sign any of them out.
- **Approvals:** final sale statuses set by editors and sales agents wait for an admin.
- **Audit log:** every sign-in, change and admin action is recorded with time, person and IP address. Entries are hash-chained, so any edit to the past is detected ("Check integrity"). The log exports to CSV.
- **Field privacy:** viewers never receive buyer names or amounts from the server, and sales agents never receive amounts.
- **Watermark** on the map: the viewer's username and date, to discourage screenshot leaks.
- **Maintenance mode:** one switch signs everyone out except you.
- **Backups:** automatic daily copies (the last 14 are kept in `data/backups/`), plus a one-click full backup from Security settings.
- **Web hardening:** strict Content-Security-Policy, framing blocked, cross-site requests blocked, path tricks blocked, the database not downloadable.

The automated test suite attacks all of the above (53 checks):
```
node scripts/test.js
```

## Put it online (for your customers)
You need a small server running Node 22.13+ and **HTTPS**. Any of these works:
- **A VPS** such as DigitalOcean, Hostinger or AWS Lightsail, about ₹400–800 a month: install Node, copy this folder, and run it behind **Caddy**, which provides free automatic HTTPS:
  ```
  # Caddyfile
  map.yourdomain.com {
      reverse_proxy 127.0.0.1:8790
  }
  ```
  Start it with: `VSF_SECURE=1 VSF_TRUST_PROXY=1 node server.js`, kept running with `pm2` or a systemd service.
- **Render or Railway:** deploy this folder as a Node web service with start command `node server.js`, set the environment variables below, and attach a **persistent disk** mounted at `/data` with `VSF_DATA=/data`.

| Variable | Meaning |
|---|---|
| `PORT` | port to listen on (default 8790) |
| `HOST` | `0.0.0.0` to accept outside connections (default 127.0.0.1) |
| `VSF_DATA` | where the database, key and backups live (default `./data`) |
| `VSF_SECURE=1` | the site is served over HTTPS (secure cookies, HSTS) |
| `VSF_TRUST_PROXY=1` | behind Caddy or Nginx, so the real visitor IP comes from `X-Forwarded-For` |
| `VSF_SECRET_KEY` | optional; otherwise a random key is created in `data/secret.key` |

**Keep the `data/` folder private and backed up.** It holds the database and the encryption key for authenticator secrets.

## If you lose your phone (developer account)
On the server itself:
```
node server.js --recover siddharth
```
This prints a temporary password, turns two-factor off for that account and signs it out everywhere. Sign in, change the password, and scan the new QR code. Only someone with access to the server can do this.

## Files
- `server.js`: web server and request handling
- `lib/api.js`: every rule (sign-in, seats, roles, approvals, audit)
- `lib/crypto.js`: password hashing, tokens, authenticator codes, encryption
- `lib/db.js`: database tables and the audit chain
- `lib/http.js`: security headers, rate limits, live events
- `public/`: the website (dark-room entry, lamp welcome, map, assistant); `public/admin/` is the admin console
- `scripts/test.js`: security tests

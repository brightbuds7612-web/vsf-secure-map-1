# Deploying on Railway

Railway runs this app as it is: a real server with a **volume** (permanent disk) for your data.
Everything works as tested: instant removal, two-factor sign-in, licence seats, approvals and the audit log.

## 1. Put the files on GitHub (no software needed)
1. Unzip `VSF_Railway_deploy.zip`.
2. Go to **https://github.com/new**, name it `vsf-secure-map`, choose **Private**, then **Create repository**.
3. Click **"uploading an existing file"** and drag **everything inside** the unzipped folder onto the page. That includes the hidden-looking `.nvmrc` and `.gitignore` files and the `lib`, `public` and `scripts` folders. Then click **Commit changes**.

## 2. Create the service on Railway
1. Go to **https://railway.com/new**, choose **Deploy from GitHub repo**, allow Railway to see your repositories, and pick `vsf-secure-map`.
2. Railway builds it automatically. It reads `railway.json`, so the start command and health check are already set.

## 3. Add the volume (important: this keeps your data)
1. Open the project. **Right-click the service box**, or press `Ctrl/Cmd + K`, and choose **Add Volume**.
2. **Mount path: `/data`**. Create it, and Railway redeploys.

Without a volume, all accounts and codes would be deleted on every redeploy. The server warns about this in its logs.

## 4. Set the variables
Open the service, go to **Variables → New Variable**, and add:

| Name | Value |
|---|---|
| `VSF_SETUP_CODE` | a one-time code you choose, for example `SIDDHARTH2026` |
| `VSF_SECRET_KEY` | a long random value; the encryption key for authenticator secrets. Keep it private and never change it. |

You don't need anything else. On Railway the server switches on HTTPS mode, listens publicly, and stores data on the volume by itself.

## 5. Get your web address
Open the service, go to **Settings → Networking → Generate Domain**. You get an address like `vsf-secure-map-production.up.railway.app`.
You can also add your own domain there under **Custom Domain**.

## 6. First start
1. Open your address and tap the switch. You'll see **Set up the developer account**.
2. Enter your `VSF_SETUP_CODE`, keep the username `siddharth`, choose a password, and scan the QR code with Google or Microsoft Authenticator.
3. Open the **Admin console**, then **Companies**, and create your company.
4. Go to **Licence codes**, create the **Editor** codes (full access) and **Viewer** codes, and download the CSV.

The 200 codes made on your computer's test server **don't exist on Railway**. Create fresh ones in step 4.

## Lost your phone? (developer account)
In Railway, open the service and go to **⋯ → Shell**, or use `railway ssh`. Then run:
```
node server.js --recover siddharth
```
It prints a temporary password and resets two-factor sign-in.

## Issue codes from the Railway shell (optional)
```
node scripts/issue.js 100 editor
node scripts/seats.js 300
```

## Backups
- **Automatic:** a daily copy is saved on the volume in `/data/backups` (the last 14 are kept).
- **Manual:** **Admin console → Security settings → Download full backup**. Do this weekly and keep the file somewhere safe.

## Cost
Railway charges by usage. One small service plus a 1 GB volume usually fits in the **Hobby plan ($5/month)**. Check **Usage** in Railway.

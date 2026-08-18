# Deploying My Shelves to your Cloudflare domain

A quick note on what Cloudflare actually does here: Cloudflare manages your domain's DNS, and can proxy/protect traffic to it — but it doesn't run a persistent Node.js process with a writable SQLite file for you (Cloudflare Workers/Pages are edge/serverless and don't support native modules like `better-sqlite3` or a persistent disk). So this app still needs a real server somewhere; Cloudflare's job is to point your domain at it and (optionally) sit in front of it for HTTPS and protection.

This app is a good fit for that setup because it's simple: one Node process, one SQLite file (`library.db`) for everything — no separate uploads folder, since cover images are stored as data URLs directly in the database.

**Before you go live: this app has no login/authentication.** Every route is open — anyone with the URL can add, edit, or delete books. Section 5 below includes a free, 10-minute way to put a login wall in front of it using Cloudflare Access. Strongly recommend doing that before pointing a public domain at it.

---

## Overview of the path

1. Get a small server (VPS) to run the app on.
2. Get the code + a Node runtime onto it, install dependencies.
3. Keep the app running permanently with a process manager.
4. Connect your Cloudflare domain to it via **Cloudflare Tunnel** (recommended — no ports to open, automatic HTTPS, origin IP stays hidden).
5. (Strongly recommended) Lock it behind Cloudflare Access so only you can reach it.
6. Ongoing: deploying updates and backing up `library.db`.

An alternative to steps 1–4 (a managed platform instead of a VPS) is covered at the end, since `better-sqlite3` needs a platform with a real writable disk — that rules out most "serverless" hosts.

---

## 1. Get a server

Any small Linux VPS works — this app is lightweight. Cheap, reliable options: DigitalOcean, Hetzner, Linode/Akamai, Vultr. The smallest tier (1 vCPU / 512MB–1GB RAM) is plenty.

- Spin up a droplet/instance with **Ubuntu 22.04 or 24.04 LTS**.
- Note its IP address and make sure you can SSH into it:
  ```bash
  ssh root@YOUR_SERVER_IP
  ```

## 2. Install Node.js on the server

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs build-essential python3
```

`build-essential` + `python3` are there as a fallback in case `better-sqlite3` needs to compile from source on your server's architecture — usually it just downloads a prebuilt binary and these aren't needed, but it's cheap insurance.

## 3. Get the app onto the server

This project isn't in a git repo yet. Easiest path — from your own machine:

```bash
cd /home/claude/book-scanner-library
git init
git add server.js package.json package-lock.json public README.md
git commit -m "Initial commit"
```

Then push it to a **private** GitHub repo (recommended, so `git pull` handles future updates cleanly), or just copy the folder directly to the server:

```bash
# Option A: clone from GitHub (after pushing there)
ssh root@YOUR_SERVER_IP
git clone https://github.com/YOUR_USERNAME/book-scanner-library.git
cd book-scanner-library

# Option B: copy directly, no GitHub needed
rsync -avz --exclude node_modules --exclude '.git' \
  /home/claude/book-scanner-library/ root@YOUR_SERVER_IP:/opt/my-shelves/
```

Either way, add a `.gitignore` (if using git) so `node_modules` and the SQLite journal files aren't tracked:

```
node_modules/
library.db-shm
library.db-wal
```

Leave `library.db` itself out of git too if you don't want your personal book data in the repo history — just create a fresh one on the server (the app creates the tables automatically on first run).

## 4. Install dependencies and do a test run

```bash
cd /opt/my-shelves   # or wherever you put it
npm install --omit=dev
PORT=3000 node server.js
```

Confirm you see `📚 Personal library server running at http://localhost:3000`, then `curl http://localhost:3000/` from the server to check it responds. Ctrl+C to stop — next we make it permanent.

## 5. Keep it running with PM2

```bash
sudo npm install -g pm2
cd /opt/my-shelves
pm2 start server.js --name my-shelves --env production
pm2 save
pm2 startup   # run the command it prints, so it survives a reboot
```

Useful commands going forward: `pm2 logs my-shelves`, `pm2 restart my-shelves`, `pm2 status`.

## 6. Connect your Cloudflare domain — Cloudflare Tunnel (recommended)

This avoids opening any firewall ports on your server and Cloudflare handles HTTPS automatically — no certificates to manage.

1. In the Cloudflare dashboard, go to **Zero Trust → Networking → Tunnels** (or **Networking → Tunnels** depending on your dashboard layout).
2. **Create a tunnel**, give it a name (e.g. `my-shelves`), and select **Cloudflared** as the connector.
3. Cloudflare shows you an install command for your OS — copy and run it on your server. It installs `cloudflared` and registers it to this tunnel in one step.
4. Confirm the dashboard shows the connector as healthy, then continue.
5. Under the tunnel's **Public Hostname** (or **Routes**) tab, select **Add a public hostname**:
   - Domain: pick your Cloudflare-managed domain.
   - Subdomain: whatever you want (e.g. `library`, or leave blank for the bare domain).
   - Service: `HTTP` → `localhost:3000`
6. Save. `cloudflared` runs as a background service on your server (the install script sets this up), so it stays connected across reboots.

That's it — your domain should now serve the app, over HTTPS, without your server needing a public-facing open port at all.

## 7. Lock it down with Cloudflare Access (strongly recommended)

Since the app has no login of its own:

1. In the Cloudflare dashboard, go to **Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Point it at the same hostname you just set up (e.g. `library.yourdomain.com`).
3. Add a policy — simplest option is "Allow" for a specific list of email addresses (yours, and anyone else you want to have access). Cloudflare emails a one-time login code to anyone on the list when they visit the site.
4. Save.

Now visiting the site prompts for an email + one-time code before it loads the app itself — a real login wall, with no code changes needed.

---

## Ongoing maintenance

**Deploying updates:**
```bash
cd /opt/my-shelves
git pull            # or re-rsync if you're not using git
npm install --omit=dev
pm2 restart my-shelves
```

**Backing up your data** — the entire library lives in one file, so backup is simple. From your own machine:
```bash
scp root@YOUR_SERVER_IP:/opt/my-shelves/library.db ./library-backup-$(date +%F).db
```
Worth putting this in a weekly cron job, or syncing it to cloud storage.

---

## Alternative: a managed platform instead of a VPS

If you'd rather not manage a Linux server yourself, platforms like **Render**, **Railway**, or **Fly.io** can run this app — but you specifically need one with a **persistent disk/volume**, not just "serverless," since `better-sqlite3` writes a real file to disk that has to survive restarts and redeploys.

- **Render**: supports persistent disks, but only on paid instance plans (not the free tier) — mount one at a path like `/var/data`, and change `DB_PATH` in `server.js` to point there.
- **Railway** / **Fly.io**: both support attaching a persistent volume to a service similarly.

In any of these, you'd still point your Cloudflare domain at the app via a `CNAME` DNS record to the hostname the platform gives you (with the Cloudflare proxy toggle on for HTTPS), rather than using Cloudflare Tunnel — Tunnel is specifically for exposing something running on a server you control.

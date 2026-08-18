# Deploying My Shelves to Cloudflare Workers + D1

This is the path we migrated the app to: instead of running a Node server on a VPS with a local SQLite file, the app now runs entirely on Cloudflare's edge as a Worker, backed by **D1** (Cloudflare's serverless SQLite). No server to manage, no ports to open, and connecting your domain is a couple of clicks in the dashboard — no separate DNS record or tunnel needed, since the Worker already lives on Cloudflare's network.

**What changed:** `worker.js` is a new file — a Workers-compatible build of the app (same routes, same behavior). `server.js` (the original Node/Express + better-sqlite3 version) is untouched, in case you ever want to run this on a plain VPS instead — see `DEPLOYMENT.md` for that path.

I built and tested this migration locally end-to-end using `wrangler dev` with D1's local emulation before handing it off — every route (adding/scanning books, checkout, ratings, tags, shelves, reading stats, checkout stats) round-tripped correctly. The steps below are what's left to take it from "tested locally" to "live on your domain."

**No login/authentication reminder:** same as before — this app has no login system, so anyone with the URL can add/edit/delete books. Step 5 below covers locking it down with Cloudflare Access, same as it would for the VPS path.

---

## 1. Log in to Cloudflare from the CLI

From the project folder:
```bash
npx wrangler login
```
This opens a browser tab to authorize Wrangler against your Cloudflare account — the same account your domain is on.

## 2. Create the D1 database

```bash
npx wrangler d1 create my-shelves-db
```
This prints a `database_id` (a UUID). Copy it, then open `wrangler.jsonc` and replace `REPLACE_WITH_YOUR_D1_DATABASE_ID` with that value:

```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "my-shelves-db",
    "database_id": "your-actual-id-here"
  }
]
```

## 3. Apply the schema to your real D1 database

The schema lives in `migrations/0001_init.sql` (already applied locally while I was testing — this applies it to your actual Cloudflare D1 database):

```bash
npm run db:migrate:remote
```

This also seeds the "Personal" and "School" libraries, same as a fresh install of the Node version would.

## 4. Deploy

```bash
npm run deploy
```

Wrangler bundles `worker.js` + the `public/` folder and publishes it. You'll get a working URL immediately at `https://my-shelves.<your-subdomain>.workers.dev` — worth a quick sanity check there before connecting your real domain.

## 5. Connect your Cloudflare domain

1. In the Cloudflare dashboard, go to **Workers & Pages**, open your `my-shelves` worker.
2. **Settings → Domains & Routes → Add → Custom Domain**.
3. Pick your domain (or a subdomain, e.g. `library.yourdomain.com`).

Cloudflare provisions the DNS record and HTTPS certificate for you automatically — nothing else to configure.

## 6. Lock it down with Cloudflare Access (strongly recommended)

Since there's still no login built into the app:

1. **Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Point it at the custom domain/hostname you just added.
3. Add a policy allowing specific email addresses (yours, and anyone else who should have access) — Cloudflare emails a one-time code to sign in.
4. Save.

---

## Ongoing

**Deploying updates** — after editing `worker.js` or anything in `public/`:
```bash
npm run deploy
```
No server to SSH into, no process to restart.

**Schema changes** — add a new migration rather than editing `0001_init.sql`:
```bash
npx wrangler d1 migrations create my-shelves-db "describe the change"
# edit the new file it creates in migrations/
npm run db:migrate:remote
```

**Backing up your data:**
```bash
npx wrangler d1 export DB --remote --output library-backup-$(date +%F).sql
```
Worth doing this periodically, same as you would with the `library.db` file on the VPS path.

**Testing locally before deploying** — `wrangler dev` runs the Worker (and a local D1 emulation) on your own machine, no live traffic affected:
```bash
npm run dev
# in another terminal, apply migrations to the *local* emulated database first if you haven't:
npm run db:migrate:local
```

---

## A note on the iconv-lite fix

You'll notice `wrangler.jsonc` has an `alias` entry pointing `iconv-lite` at `iconv-lite-stub.js`. Express unconditionally loads `body-parser` (and therefore `iconv-lite`) the moment you `require('express')`, even if you never call `express.json()` — and iconv-lite's real implementation currently crashes on Cloudflare's Workers runtime with `require_streams(...) is not a function` (a known compatibility gap, [tracked here](https://github.com/cloudflare/workers-sdk/issues/9309)). Since this app only ever needs to read UTF-8 JSON bodies, the stub swaps in a minimal decoder instead of pulling in the real (and much heavier) multi-charset library. This is already wired up and working — nothing you need to do, just flagging it in case you're curious why that file exists.

Sources:
- [Bringing Node.js HTTP servers to Cloudflare Workers | Cloudflare Blog](https://blog.cloudflare.com/bringing-node-js-http-servers-to-cloudflare-workers/)
- [Run Express.js on Cloudflare Workers](https://jross.me/run-express-js-on-cloudflare-workers/)
- [D1 Prepared Statement API](https://developers.cloudflare.com/d1/worker-api/prepared-statements/)
- [Wrangler D1 commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/)
- [wrangler dev: require_streams(...) is not a function · Issue #9309](https://github.com/cloudflare/workers-sdk/issues/9309)

# IronWill backlog

Work planned for the IronWill fork. Upstream openGym's own plans are in [ROADMAP.md](ROADMAP.md);
this file is ours, kept apart so pulling upstream never conflicts with it.

## Scaling the storage

**Status:** not needed yet. One small VPS with today's JSON files is comfortable up to a few
thousand users. Start when one of the triggers below is real.

**Today:** `data/db.json` holds every account, passkey and connector token. It is kept in memory and
rewritten whole on every change, including frequent ones such as a token's last use or a profile's
last sync. Each profile's training data is its own `data/state-<uid>.json`, read only when that user
is active (short cache, `readStateCached` in `api/server.js`). Users don't share data, except for
trainers and gyms (`org.json`, `share/<uid>.json`, both small).

**Limits, in the order they bite:**
1. `db.json`: about 1 KB per user, rewritten in full. Around tens of thousands of users the rewrites
   start to show.
2. One Node process with synchronous file reads: each sync parses and rewrites the user's whole
   document.
3. One machine: no failover.

**Rough capacity on one small VPS:** comfortable up to ~5,000 users; workable to ~50,000; beyond
that, step 1 below is required.

**Upstream's own plan:** ROADMAP.md "Later: database storage" (#191) moves *all* storage to a
database (embedded by default, Postgres optional), with a migration on first start. No version or
date yet. Prefer waiting for it over our own layer, which would conflict with it.

**Cheaper step first, if limits show before upstream ships: batch the saves.** Each `saveDb()`
writes `db.json` and `db.json.bak`, each with two fsyncs, so about four slow disk confirmations per
change while the server waits. (The frequent fields are already throttled upstream: a profile's
last sync at most every 10 minutes, a token's last use at most once a minute.)
- Important changes (account, passkey, password, token created or revoked, roles) save at once;
  everything else coalesces into one write within about a second.
- Write `db.json.bak` at most every few minutes. Keep it: `loadDb` falls back to it if `db.json`
  is damaged, instead of starting empty and locking everyone out.
- About half a day with tests (each of the ~54 save points classified); several times fewer
  writes under load. It buys time; the real fix is the database move.

**Plan, cheapest first:**
1. **Accounts into a database.** Move users, passkeys, tokens, invites and device links from
   `db.json` to SQLite (single server) or Postgres. Per-user state files stay as they are. About
   1–2 days; keep it behind the existing `db` accessors to stay close to upstream.
2. **Shard by user.** Users are independent, so route each user (by id) to one of several
   servers, each with its own data folder. Needs step 1's shared accounts database.
3. **Optional:** each profile's state document into Postgres, one row per user (JSON column), for
   backups, replication and queries.

**Triggers:**
- About 5,000 active users, or a sync slower than ~200 ms at the 95th percentile.
- Needing a second server (failover, or more load than one machine can take).
- Cross-user features (gym analytics, benchmarks). For these, start with a nightly anonymised
  export into a separate analytics database (Postgres or DuckDB), not by changing the app's
  storage.

## Hosting

- **Production is on AWS Lightsail** since 2026-11-29: `ironwill-1`, Singapore, $12/month (2 GB,
  2 burstable vCPUs, 60 GB SSD), Docker Compose behind the `ironwill-app` Cloudflare tunnel. Beta
  runs on the Mac at `beta.ironwill.fit`. Details: [docs/IRONWILL_ARCHITECTURE.md](docs/IRONWILL_ARCHITECTURE.md).
  - Next size: $24 (4 GB) by snapshot-and-recreate. The limit is disk write latency (every save
    is a synchronous fsync); Lightsail's disk is very likely network-attached, so a local-NVMe
    VPS (e.g. Hetzner) goes further for the money.
- **Backups** (in place): daily Lightsail snapshots (7 kept) and hourly restic to Cloudflare R2.
  - To do: a monthly restore test onto a scratch server.
  - Optional: run the backup at the lowest CPU/disk priority (`nice`, `ionice`) and prune once a
    day instead of hourly; worth it as data grows.

## Done

- 2026-11-29: production moved to Lightsail, with hourly encrypted backups to R2.

- 2026-11-29: fork committed and pushed (AGPL source availability).
- 2026-11-29: log page requires a weight for loaded lifts (`needs_weight` from `preview_session`).
- 2026-11-29: chat-logged workouts link to their routine (`log_workout` `routine_id`).
- 2026-11-29: an in-progress workout continues on another device (`get_log_draft` /
  `save_log_draft`, stored under `data/drafts/`).
- 2026-11-29: frontend tests pass after the rebrand (data-marker tests restored, seasonal icons
  removed from the native projects too).
- 2026-11-29: the finished workout's results go to the coach as context with the review message.

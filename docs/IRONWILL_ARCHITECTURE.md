# IronWill architecture

How IronWill runs in production: the components, where data lives, how it is read and written,
and how it is backed up. Upstream openGym's own, deeper description is
[ARCHITECTURE.md](ARCHITECTURE.md); this page covers our deployment and the parts we added.
Diagrams are Mermaid (GitHub renders them).

## 1. Components

```mermaid
flowchart LR
  subgraph Users
    B[Browser / phone app<br/>full IronWill app]
    C[ChatGPT or Claude<br/>+ in-chat log page]
  end
  subgraph CF[Cloudflare]
    W[Worker ironwill-site<br/>www.ironwill.fit, ironwill.fit<br/>landing page]
    E[Edge, HTTPS<br/>app.ironwill.fit]
    R2[(R2 bucket<br/>ironwill-backup)]
  end
  subgraph LS[AWS Lightsail ironwill-1, Singapore]
    T[cloudflared<br/>systemd service]
    subgraph D[Docker Compose]
      N[web<br/>nginx + built frontend<br/>127.0.0.1:8080]
      A[api<br/>Node, port 3000]
      M[mcp<br/>Node, port 3100]
    end
    F[(/opt/ironwill/data)]
    K[restic<br/>hourly cron]
  end
  B --> E
  C -->|MCP over HTTPS| E
  B -.-> W
  E <-->|tunnel ironwill-app<br/>outbound only| T
  T --> N
  N -->|/api, /.well-known| A
  N -->|/mcp| M
  M -->|HTTP with the user's token| A
  A <--> F
  M <-->|drafts only| F
  K -->|encrypted| R2
  F --> K
```

| Component | What it does | Runs as |
|---|---|---|
| **Landing page** | `www.ironwill.fit` and `ironwill.fit`, static files from `ironwill-app/site/` | Cloudflare Worker `ironwill-site` (`npx wrangler deploy`) |
| **Cloudflare edge** | HTTPS certificate, caching, DDoS protection for `app.ironwill.fit` | Cloudflare |
| **cloudflared** | Outbound tunnel `ironwill-app` from the server to Cloudflare; the only way in. No web port is open | systemd service, `/etc/cloudflared/config.yml` |
| **web** | nginx: serves the app, the exercise media, the security headers; routes `/api` and `/.well-known` to api, `/mcp` to mcp | container, loopback port 8080 only |
| **api** | Accounts, passkeys, passwords, tokens, OAuth for chat apps, and every read and write of user data | container, mounts `data/` |
| **mcp** | The tools ChatGPT and Claude call, and the in-chat log page (IronWill addition: `mcp/src/ui-tools.js`, `mcp/src/ui/log.html`). Reads and writes through the api with the user's own token; sees no other user's data | container, mounts only `data/drafts/` |
| **restic** | Hourly encrypted backup of `data/` to R2 | cron, `/etc/cron.d/ironwill-backup` |

Beta: the same stack runs on the Mac without Docker (`contrib/run-local.sh`) behind tunnel
`ironwill-beta` at `beta.ironwill.fit`, with its own copy of the data.

## 2. Storage

All user data is plain JSON files in one folder, `/opt/ironwill/data` on the server (mounted at
`/data` in the api container). No database.

```
data/
├── db.json                 every account: users, passkeys, password hashes, API/connector tokens,
│                           invites, device links, push subscriptions, roles (admin, owner)
├── db.json.bak             a second copy of the last good db.json (used if db.json is damaged)
├── state-<uid>.json        one per user: that user's whole training document
│                           (routines, weekly plan, workouts, body weight, settings)
├── share/<uid>.json        what a user shares with a trainer or gym
├── shared/items.json       shared library items (+ .bak)
├── org.json                trainers, gyms and their members (+ .bak)
├── drafts/<uid>.json       IronWill: the log page's workout in progress (mcp container; ≤ 2 days)
├── vapid.json, secret      push-notification keys, session-signing secret
└── audit.log               security events (sign-ins, admin actions)
```

| File | Size per user | Rewritten | Read |
|---|---|---|---|
| `db.json` | ~1 KB | whole file on every account change | once at start-up, then kept in memory |
| `state-<uid>.json` | tens of KB to a few MB | whole file on each sync that changed something | on demand; last 64 users cached in memory (10 min) |
| `drafts/<uid>.json` | < 10 KB | about once a second while logging | when the log page opens or comes back to the foreground |

Every write is atomic and durable: write a temporary file → fsync → rename over the old one →
fsync the folder. A crash leaves either the old or the new file, never half of one.

## 3. Read and write paths

### Full app (browser / phone)

The app is local-first: the whole document is on the device (`localStorage`, key `gym_state_v1`)
and works offline. The server copy is the meeting point between devices.

```mermaid
sequenceDiagram
  participant D as Device (local copy)
  participant A as api
  participant F as state file (per user)
  Note over D: user ticks a set: saved on the device at once
  D->>A: PUT /api/data (document + the revision it read), ~1.5 s later
  A->>F: read current, merge stamps, _rev + 1, atomic write
  A-->>D: ok, new revision
  Note over D,A: failure (offline, server down): status "pending", retried
  loop every 30 s while open
    D->>A: GET /api/data/rev
    A-->>D: revision
    opt revision moved (another device wrote)
      D->>A: GET /api/data
      D->>D: merge into the local copy
    end
  end
```

- A write over an old revision is a conflict: the device merges the server's copy and pushes again.
- The server never overwrites a device's newer or unsent changes (`restoredStateFor` in
  `frontend/src/store/useStore.js`). After an outage, devices push their copy back.

### Chat (ChatGPT / Claude through MCP)

```mermaid
sequenceDiagram
  participant AI as ChatGPT / Claude
  participant P as Log page (in the chat)
  participant M as mcp
  participant A as api
  AI->>M: tool call, e.g. list_workouts, create_routine (user's OAuth token)
  M->>A: GET /api/token/data/rev (re-read only if changed)
  M->>A: PUT /api/token/data (writes, with baseRev)
  A-->>M: result
  AI->>M: show_workout
  M-->>P: page + today's session
  loop while logging
    P->>P: sets saved in the page (chat app's storage)
    P->>M: save_log_draft (~1 s after a change)
  end
  P->>M: log_workout (on Finish)
  M->>A: PUT /api/token/data
  P->>M: save_log_draft clear
  P->>AI: results as context + "review my workout" message
```

- The token decides what the AI may see and change (workouts, plans, body weight; view or apply).
- Writes go only through the api, which compares and writes each document in one step, so a
  phone's push and a chat write can't overwrite each other.
- Chat-only users have no full copy on any device: for them the server (and its backups) is the
  only copy.

## 4. Backups

```mermaid
flowchart LR
  F[(data/ on the<br/>server disk)] -->|daily 02:00 Vietnam time| S[Lightsail snapshot<br/>whole disk, last 7 kept]
  F -->|hourly at :17<br/>restic, encrypted on the server| R[(Cloudflare R2<br/>ironwill-backup)]
  R --> K[keeps 48 hourly,<br/>30 daily, 12 monthly]
```

| | Lightsail snapshots | restic → R2 |
|---|---|---|
| Covers | Disk or instance failure | Losing the server, the AWS account or the region |
| How often | Daily | Hourly (at most about an hour lost) |
| Where | Same AWS account and region | Another provider |
| Encrypted | By AWS | On the server, before upload; Cloudflare can't read it |
| Restore | New instance from the snapshot | `restic restore latest --target <dir>` |

- restic uploads only new chunks; every backup is still a complete point-in-time copy.
- Credentials: `/etc/ironwill-backup.env` on the server (root only). **The restic password is
  needed for any restore and can't be recovered: it must be kept in a password manager.**
- Restore tested on 2026-11-29 (restored copy identical to the live data). Repeat monthly.
- Script: `contrib/lightsail/backup.sh`; log: `/var/log/ironwill-backup.log`.

## 5. Operations

| Task | Command |
|---|---|
| Log in to the server | `ssh ironwill` (key `~/.ssh/ironwill-lightsail.pem`) |
| Status | `cd /opt/ironwill && docker compose -f docker-compose.yml -f contrib/lightsail/compose.ironwill.yml ps` |
| Update | `git pull`, then the same compose command with `up -d --build` |
| Logs | the same compose command with `logs -f api` (or `mcp`, `web`) |
| Tunnel | `systemctl status cloudflared` |
| Backups | `sudo tail /var/log/ironwill-backup.log` |
| AWS access | profile `ironwill` (Lightsail only) |

Full setup and switch-over steps: [contrib/lightsail/README.md](../contrib/lightsail/README.md).
Scaling limits and plans: [IRONWILL_BACKLOG.md](../IRONWILL_BACKLOG.md).

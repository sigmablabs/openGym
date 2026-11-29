# IronWill on AWS Lightsail

One server runs the api, the web front and the MCP server (Docker Compose, built from this fork).
cloudflared on the server carries `app.ironwill.fit` through the existing `ironwill-app` tunnel, so
no web port is open to the internet. All user data is `/opt/ironwill/data`.

## 1. Create the server (Lightsail console)
- Region **Singapore (ap-southeast-1)**, closest to Vietnam.
- Platform Linux/Unix, blueprint **OS only → Ubuntu 24.04 LTS**.
- Plan **$12/month** (2 GB, 2 vCPUs, 60 GB SSD); dual-stack.
- Name `ironwill-1`. Download the SSH key Lightsail offers.
- Instance → **Snapshots → Enable automatic snapshots** (daily; Lightsail keeps the last 7).
- Instance → **Networking**: delete the HTTP (80) rule, keep only SSH (22), and restrict SSH to
  your own IP if it is stable.
- A static IP is optional: nothing points at the server's address (the tunnel dials out).

## 2. Prepare it
```sh
ssh -i <key>.pem ubuntu@<server-ip>
sudo mkdir -p /opt/ironwill && sudo chown ubuntu: /opt/ironwill
git clone -b ironwill https://github.com/sigmablabs/openGym.git /opt/ironwill
sh /opt/ironwill/contrib/lightsail/setup.sh
exit   # and ssh in again, for the docker group
```

## 3. Configuration (from the Mac; secrets never go through git)
```sh
scp -i <key>.pem opengym/.env ubuntu@<server-ip>:/opt/ironwill/.env
```
On the server, edit `/opt/ironwill/.env`: delete the `DATA_DIR=` line (compose sets `/data`), and add
```
COMPOSE_PROFILES=mcp
```
Build the images (first build is about 10 minutes):
```sh
cd /opt/ironwill
docker compose -f docker-compose.yml -f contrib/lightsail/compose.ironwill.yml build
```

## 4. Switch over (a few minutes of downtime)
1. **On the Mac**, stop the servers and the tunnel (so nothing writes data any more):
   stop `contrib/run-local.sh` and `cloudflared tunnel run ironwill-app`.
2. Copy the data and the tunnel credentials:
   ```sh
   rsync -a -e "ssh -i <key>.pem" --exclude 'db.json.before-*' opengym/data/ ubuntu@<server-ip>:/opt/ironwill/data/
   scp -i <key>.pem ~/.cloudflared/76a9f648-d514-40f7-938e-8b6d71f0bd5a.json ubuntu@<server-ip>:/tmp/tunnel.json
   ```
3. **On the server:**
   ```sh
   sudo mkdir -p /etc/cloudflared
   sudo mv /tmp/tunnel.json /etc/cloudflared/tunnel.json && sudo chmod 600 /etc/cloudflared/tunnel.json
   sudo cp /opt/ironwill/contrib/lightsail/cloudflared.yml /etc/cloudflared/config.yml
   cd /opt/ironwill
   mkdir -p data/drafts && sudo chown -R 1000:1000 data/drafts
   docker compose -f docker-compose.yml -f contrib/lightsail/compose.ironwill.yml up -d
   docker compose -f docker-compose.yml -f contrib/lightsail/compose.ironwill.yml ps   # all healthy
   sudo cloudflared service install && sudo systemctl enable --now cloudflared
   ```
4. Check: https://app.ironwill.fit opens and signs in; in a new chat, ask the coach for your
   workout (the log page opens) and log a test set.

Rollback: stop cloudflared on the server and start the tunnel and servers on the Mac again
(the Mac still has the data as it was at the switch).

## 5. Backups
- Daily: Lightsail automatic snapshots (step 1).
- Hourly off-server: `backup.sh` (restic, encrypted) to a Cloudflare R2 bucket. Create the bucket
  and a token limited to it, write `/etc/ironwill-backup.env` as the script's header says, then
  `sudo sh -c 'set -a; . /etc/ironwill-backup.env; restic init'` once, and schedule it:
  `echo "17 * * * * root /opt/ironwill/contrib/lightsail/backup.sh >> /var/log/ironwill-backup.log 2>&1" | sudo tee /etc/cron.d/ironwill-backup`
- Monthly: restore the latest backup onto a scratch server and open the app.

## Updating
```sh
cd /opt/ironwill && git pull
docker compose -f docker-compose.yml -f contrib/lightsail/compose.ironwill.yml up -d --build
```

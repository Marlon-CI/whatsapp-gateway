# Deploying ChatShout on A2 Hosting (hosting.com)

A2 Hosting now trades as hosting.com. ChatShout needs three things running all the time: the Node.js API, a background worker that sends messages, and PostgreSQL plus Redis. That decides which plan works.

| A2 / hosting.com plan | Works for ChatShout? | Why |
|---|---|---|
| Shared or reseller hosting (cPanel) | **No** | Node apps run on demand, there is no place for the always-on worker, and Redis and a full PostgreSQL are not offered. |
| Unmanaged VPS (root access) | **Yes, recommended** | Install Docker and run everything with one command. |
| Managed VPS (cPanel) | Possible, harder | Ask support to allow Docker, or install Node 22, PostgreSQL 16 and Redis 7 by hand (see "Without Docker"). |
| Dedicated server | Yes | Same steps as the unmanaged VPS. |

**Size:** start with 2 vCPU, 4 GB RAM and 80 GB SSD. That is plenty for today's five clients (about 15,000 messages a month) and for growth to roughly 500,000 messages a month.

**Location:** choose a US East or Amsterdam data centre. Both are close enough to Suriname and to Meta.

## 1. Prepare the server (Ubuntu 24.04)

```sh
ssh root@YOUR_SERVER_IP
apt update && apt upgrade -y
adduser chatshout && usermod -aG sudo chatshout
# Docker from Docker's own repository
curl -fsSL https://get.docker.com | sh
usermod -aG docker chatshout
# Firewall: only SSH and the website
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw enable
```

## 2. Point your domain

Create an `A` record for the dashboard domain, for example `app.chatshout.sr`, pointing to the VPS IP address. Wait until `ping app.chatshout.sr` shows the IP.

## 3. Get the code and settings

```sh
su - chatshout
git clone https://github.com/Marlon-CI/whatsapp-gateway.git /opt/chatshout   # needs a GitHub deploy key or token
cd /opt/chatshout
cp .env.example .env
```

Fill in `.env`:

| Setting | Value |
|---|---|
| `DOMAIN` | `app.chatshout.sr` |
| `PUBLIC_BASE_URL` | `https://app.chatshout.sr` |
| `POSTGRES_PASSWORD` | a long random password: `openssl rand -base64 24` |
| `ADMIN_TOKEN` | `openssl rand -hex 32` |
| `ENCRYPTION_KEY` | `openssl rand -base64 32` (keep a copy offline: without it, stored Meta tokens cannot be read) |
| `META_APP_ID`, `META_APP_SECRET`, `META_ES_CONFIG_ID`, `META_WEBHOOK_VERIFY_TOKEN` | from the Meta app (Tech Provider) |
| `BRAND_NAME` | `ChatShout` |

## 4. Start

```sh
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml up -d --build
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml logs -f api
```

Caddy gets the HTTPS certificate on its own. Open `https://app.chatshout.sr/app/`.

Create the first Lucelence operator login:

```sh
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml exec api node dist/create-operator.js you@lucelence.sr "Your Name"
```

## 5. Connect Meta

In the Meta app, set the webhook URL to `https://app.chatshout.sr/webhooks/meta` with the verify token from `.env`, and subscribe to the `messages` field.

## 6. Backups and updates

```sh
crontab -e
15 3 * * * /opt/chatshout/deploy/backup.sh
```

Copy the `backups/` folder off the server regularly, for example to A2's backup space or a cloud bucket.

To update after a pull request is merged:

```sh
cd /opt/chatshout && git pull
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml up -d --build
```

Database changes run automatically before the API starts.

## Without Docker (managed VPS)

1. Install Node.js 22, PostgreSQL 16 and Redis 7, for example through support or with `apt`.
2. `npm ci && npm run build`, then `node dist/migrate.js`.
3. Run `node dist/index.js` (the API) and `node dist/worker.js` (the worker) as two services with systemd or PM2, so both restart after a reboot.
4. Put the API behind the server's Apache or Nginx as a reverse proxy to `localhost:3000`, with an SSL certificate (AutoSSL or Let's Encrypt).

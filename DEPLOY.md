# Deploying the Guandan platform on one cloud server

This guide runs the platform on one Linux server with Docker, at any cloud provider (AWS, Google Cloud, Azure,
DigitalOcean, Hetzner, Alibaba Cloud, Tencent Cloud and so on). It uses the same `compose.yaml` and image as
`docker compose up` on a laptop: two copies of the game server, the proxy in front of them, and Postgres 16.

```
internet ──HTTPS──▶ Caddy (ports 80, 443) ──▶ proxy (127.0.0.1:8080) ──▶ server copies (port 3000 each) ──▶ Postgres 16
```

## 1. The server

- A virtual machine with **2 CPUs and 4 GB of memory** carries a few hundred tables. Each copy of the server uses one
  CPU at most, so add CPUs when you add copies.
- **Ubuntu 24.04 LTS or Debian 12**, 64-bit (x86-64 or ARM64). Any Linux that runs Docker works.
- **20 GB of disk** or more: the images take about 1 GB, Postgres the rest.
- A **domain name** whose `A` record (and `AAAA` for IPv6) points at the server's public address, such as
  `play.example.com`. Browsers allow the microphone of room voice only on `https://` pages, so the platform needs one.
- In the provider's firewall (security group), open **TCP 22** (SSH), **80** and **443**. Nothing else: the proxy, the
  copies and Postgres are only reached through Caddy and Docker's own network.

## 2. Install

Sign in with SSH, then install Docker Engine with its Compose plugin, Git and Caddy:

```sh
curl -fsSL https://get.docker.com | sudo sh            # Docker Engine and the Compose plugin
sudo usermod -aG docker $USER && newgrp docker          # use docker without sudo
sudo apt-get install -y git caddy                       # Caddy is in Debian 12 and Ubuntu 24.04
docker compose version                                  # needs v2.24 or later
```

Get the code:

```sh
sudo mkdir -p /opt/guandan && sudo chown $USER /opt/guandan
git clone https://github.com/<you>/<this repository>.git /opt/guandan
cd /opt/guandan
```

## 3. Settings

Compose reads a file `.env` next to `compose.yaml`. Every setting has a default; set at least the first two.
Keep the file private (`chmod 600 .env`); it is not in Git.

```sh
# /opt/guandan/.env
POSTGRES_PASSWORD=<a long random password: openssl rand -hex 24>
PUBLIC_URL=https://play.example.com

# Email codes for sign-up and password reset, and invitation emails (R37, R39). Without them, sign-up needs no
# code and there is no password reset.
EMAIL_PROVIDER=smtp
SMTP_URL=smtps://<user>:<password>@smtp.example.com:465
EMAIL_FROM=Guandan <no-reply@play.example.com>

# Cloudflare Turnstile, the check that a visitor is a person (R38). Make a widget for your domain in Cloudflare.
TURNSTILE_SITE_KEY=<site key>
TURNSTILE_SECRET_KEY=<secret key>

# AI players (R40). Without a key, AI players play like the test model "fake".
AI_MODEL=claude-haiku-5-5
ANTHROPIC_API_KEY=<key>
```

| Setting | Meaning | Default |
|---|---|---|
| `POSTGRES_PASSWORD` | The password of the database user `guandan` | `guandan` |
| `PUBLIC_URL` | The address people use, for the links in invitation emails | taken from each request |
| `EMAIL_PROVIDER`, `SMTP_URL`, `EMAIL_FROM` | Email through an SMTP server | no email |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile | off |
| `AI_MODEL`, `ANTHROPIC_API_KEY` | The model of AI players, and the key for Anthropic's Messages API | `fake` |

Never set `TEST_MODE` on a public server: it opens the test setup interface.

Then keep the proxy's port off the internet, so only Caddy reaches it. Make `compose.override.yaml`, which Compose reads
with `compose.yaml`:

```yaml
# /opt/guandan/compose.override.yaml
services:
  proxy:
    ports: !override
      - "127.0.0.1:8080:8080"
  server:
    restart: unless-stopped
```

(Docker's published ports pass by `ufw`, so binding to `127.0.0.1` is the safe way. `restart` brings a copy back
after a crash or a reboot; `compose.yaml` leaves it out so that a test can kill a copy and watch another take over.)

## 4. The database

The `db` service is Postgres 16, with its data in the Docker volume `guandan_db-data` on the server's disk. The copies
set the database up themselves when they start, and bring it up to date after an upgrade, once, however many start
together. There is nothing to run by hand.

- **Backups:** dump the database every night, and copy the file off the server:

  ```sh
  docker compose exec -T db pg_dump -U guandan -Fc guandan > /var/backups/guandan-$(date +%F).dump
  ```

  To restore into an empty database: `docker compose exec -T db pg_restore -U guandan -d guandan --clean < file.dump`.
- **A managed database instead** (Amazon RDS, Cloud SQL, Azure Database for PostgreSQL, and so on): create a Postgres
  16 database, then point the copies at it in `compose.override.yaml` and leave `db` unused:

  ```yaml
  services:
    server:
      environment:
        DATABASE_URL: postgresql://<user>:<password>@<host>:5432/<database>?sslmode=require
      depends_on: !reset []
  ```

  Start only the copies and the proxy: `docker compose up -d server proxy`. Each copy opens at most 10 connections to
  Postgres, so the database must allow `10 × copies` plus a few.

## 5. HTTPS

Caddy gets a certificate from Let's Encrypt by itself and renews it. Replace `/etc/caddy/Caddyfile` with:

```
play.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

and run `sudo systemctl reload caddy`. Caddy passes WebSocket connections on by itself, which the seat protocol and room
voice use, and keeps quiet ones open. Any other HTTPS proxy or a cloud load balancer works too, as long as it passes
WebSocket upgrades and doesn't close connections that stay quiet for less than a few minutes (the server pings each
one every 15 seconds).

## 6. Start

```sh
cd /opt/guandan
docker compose up -d --build
docker compose ps                         # db healthy, two server copies healthy, proxy up
curl -s http://127.0.0.1:8080/health      # {"ok":true,"copy":"...","cpu":...,"memory":...,"tables":0}
```

Then open `https://play.example.com`. The logs: `docker compose logs -f server proxy`.

**More copies:** `docker compose up -d --scale server=4`. The proxy finds new copies within a second, and new tables go
to the copies that aren't busy. Scaling down (`--scale server=2`) stops copies with SIGTERM; each hands its tables to
the others, and the players' pages reconnect by themselves. To keep a number, set `deploy.replicas` in
`compose.override.yaml`.

## 7. A new version

```sh
cd /opt/guandan
docker compose exec -T db pg_dump -U guandan -Fc guandan > /var/backups/guandan-before-upgrade.dump
git pull
docker compose build
docker compose up -d
```

`up -d` replaces the copies with the new image. Each old copy gets SIGTERM, answers `503` at `/health`, hands its
tables over and stops; the new copies take the tables, set the database up to date and go on with every table where
it was. Pages reconnect by themselves, so players see a pause of a few seconds and lose nothing. Old and new versions
don't run side by side, so expect that short pause on every upgrade.

To go back, check out the previous version (`git checkout <tag>`) and run the same `build` and `up -d`; restore the dump
taken before the upgrade if the new version changed the database.

## 8. Kubernetes

Nothing here needs Kubernetes, but the same image runs there: a Deployment of the server (container port 3000,
`readinessProbe` on `/health`, `terminationGracePeriodSeconds: 15`), a headless Service for it, and a Deployment of the
proxy with `command: ["node", "dist/proxy/main.js"]` and `UPSTREAMS=dns:<headless service>:3000`, behind an Ingress that
passes WebSockets. Set `COPY_NAME` from the pod's name (`fieldRef: metadata.name`).

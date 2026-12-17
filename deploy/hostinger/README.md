# Deploying Webnion on a Hostinger VPS

This folder puts the whole Webnion platform on one Hostinger VPS: the website, the admin panel, the API, the AI service
and the MySQL database, behind Nginx with free HTTPS certificates from Let's Encrypt.

```mermaid
flowchart LR
  Internet((Internet)) -- 443 --> Nginx
  subgraph VPS [Hostinger VPS, Ubuntu 24.04]
    Nginx -- example.com --> Web[Website :3000]
    Nginx -- api.example.com --> API[API :5000]
    Web --> API
    API --> MySQL[(MySQL :3306)]
    API --> Agent[AI service :8000]
    API --> Uploads[/uploads folder/]
  end
  Agent --> AI[AI providers, Pinecone]
```

Only Nginx is reachable from the internet. The apps listen on `127.0.0.1`, and the AI service is never exposed.

| File | Purpose |
| --- | --- |
| `setup-server.sh` | One-time setup: packages, MySQL, `.env` files, Nginx, first build, start on boot, nightly job, HTTPS |
| `deploy.sh` | Build and restart after every update (`--pull` fetches the latest code first) |
| `copy-database.sh` | Copy the current database (for example from Aiven) into the server's MySQL |
| `ecosystem.config.cjs` | PM2 settings for the three apps |
| `nginx.conf.template` | Nginx sites for the website and the API |

## What You Need

- A Hostinger **VPS** (KVM 1 works for a small site; KVM 2 gives room for traffic and AI Studio) with the plain
  **Ubuntu 24.04** template. Shared "Web Hosting" plans cannot run the Python AI service or a long-running Node server.
- A domain, with access to its DNS records.
- A GitHub account that can read the three repositories under the `webnion` organisation.

## 1. Point the Domain to the Server

In hPanel, open the VPS and copy its IPv4 address. In the domain's DNS, add:

| Type | Name | Points to |
| --- | --- | --- |
| A | `@` | the VPS address |
| A | `api` | the VPS address |
| A | `www` (optional) | the VPS address |

DNS changes can take a few minutes to an hour. HTTPS certificates are issued only once the names resolve to the server.

## 2. Sign In and Clone the Code

In hPanel → VPS → **Browser terminal**, or from your computer with `ssh root@<VPS address>`:

```bash
apt-get update && apt-get install -y git
mkdir -p /var/www/webnion && cd /var/www/webnion
```

The repositories are private, so GitHub asks for a user name and a password. Use your GitHub user name and, as the
password, a **fine-grained personal access token** (GitHub → Settings → Developer settings → Fine-grained tokens) with
read access to *Contents* of the three repositories:

```bash
git clone https://github.com/webnion/webnionfrontend.git frontend
git clone https://github.com/webnion/webnionbackend.git backend
git clone https://github.com/webnion/webnion_rag_agent.git agent
git config --global credential.helper store   # remembers the token for later updates
```

The folder names `frontend`, `backend` and `agent` matter: the scripts look for them.

## 3. Run the Setup

Replace the domain and email with your own:

```bash
bash /var/www/webnion/backend/deploy/hostinger/setup-server.sh \
  --domain example.com --api-domain api.example.com --email you@example.com --with-www
```

| Option | Meaning |
| --- | --- |
| `--domain` | The website's address, without `https://` |
| `--api-domain` | The API's address, usually `api.` plus the domain |
| `--email` | For Let's Encrypt notices about the certificates |
| `--with-www` | Also serve `www.example.com` (needs its DNS record) |
| `--no-ssl` | Skip HTTPS for now, for example while DNS is still updating |
| `--firewall` | Turn on Ubuntu's firewall, allowing only SSH, HTTP and HTTPS |

It takes 5 to 10 minutes. At the end it prints the addresses and the first admin's email and password. It:

1. Installs Nginx, MySQL 8, Node.js 22, PM2, uv and Certbot.
2. Creates a `webnion` system user; the apps run as this user, never as root.
3. Creates the `webnion` database and a MySQL user with a random password (saved in `/root/webnion-mysql.txt`).
4. Writes `backend/.env`, `frontend/.env.production.local` and `agent/.env` with new random secrets. Existing files are
   never replaced, so the script is safe to run again.
5. Builds the apps, applies the database migrations, fills the empty database with starter content and the first admin,
   and starts everything with PM2.
6. Starts the apps again whenever the server reboots, and schedules the nightly AI search index check.
7. Configures Nginx and gets HTTPS certificates that renew automatically.

Open `https://example.com/admin`, sign in, and change the admin password under **Users**.

## 4. Bring Over the Current Data (Optional)

To move the existing site instead of starting from the starter content, copy the database from its current host:

```bash
bash /var/www/webnion/backend/deploy/hostinger/copy-database.sh 'mysql://USER:PASSWORD@HOST:PORT/DATABASE' /root/ca.pem
```

The CA file is optional; Aiven offers it as "CA certificate" on the service page. The script reads the old database only,
saves a backup of the server's database first, then replaces it and applies any newer migrations. Afterwards:

1. Put the old server's `AI_SECRETS_KEY` into `/var/www/webnion/backend/.env`. Saved AI keys and the email password are
   encrypted with it and cannot be read with a new one.
2. `sudo -u webnion pm2 restart webnion-api`
3. Sign in with the old admin account.

Pictures and videos uploaded before the move keep loading from where they are (Vercel Blob or Cloudinary). New uploads are
stored in `/var/www/webnion/uploads` unless Cloudinary is set under **Settings → Email & Storage**.
If the old site used local disk, copy its uploads directory as well as its database. Git does not contain these files.
Use `npm run media:audit` from the backend folder or **Email & Storage → Media Health** to locate missing files,
and use `npm run media:restore -- /path/to/backup/uploads --apply` to recover matching originals without overwriting existing files.

## 5. Finish in the Admin Panel

- **Settings → Email & Storage**: the email server for inquiry emails (Gmail with an app password works), and optionally
  Cloudinary.
- **Website → Contact & Links**: where inquiry emails go.
- **Settings → AI Settings**: AI providers and keys, if the assistant should be on.

## Updating

After new code is pushed to GitHub:

```bash
sudo bash /var/www/webnion/backend/deploy/hostinger/deploy.sh --pull
```

It pulls all three repositories, builds them, migrates the database and restarts the apps one by one. If a build fails,
the running version keeps serving.

## Everyday Commands

| Task | Command |
| --- | --- |
| App status | `sudo -u webnion pm2 status` |
| Live logs | `sudo -u webnion pm2 logs` |
| Restart one app | `sudo -u webnion pm2 restart webnion-api` (or `webnion-web`, `webnion-agent`) |
| Log files | `/var/www/webnion/logs/` |
| Renew certificates by hand | `certbot renew` |
| Add HTTPS later | `certbot --nginx -d example.com -d api.example.com --redirect` |

## Backups

The database stores only the paths of uploaded files, so back up both together, for example every night from cron:

```bash
mysqldump --single-transaction webnion | gzip > /root/backup/webnion-$(date +%F).sql.gz
tar -czf /root/backup/uploads-$(date +%F).tgz -C /var/www/webnion uploads
```

Hostinger's VPS snapshots (hPanel → VPS → Snapshots & Backups) are a good extra layer before big changes.

## Troubleshooting

| Problem | Check |
| --- | --- |
| The site shows "502 Bad Gateway" | `sudo -u webnion pm2 status`; an app may be restarting. Then `pm2 logs` |
| Certificates were not issued | DNS must point to the server: `dig +short example.com`. Then run the certbot line above |
| The inquiry form fails | `CORS_ORIGINS` in `backend/.env` must hold the site's exact address, with `https://` |
| Uploads fail with "413" | Nginx's `client_max_body_size` is 300 MB in `/etc/nginx/sites-available/webnion.conf` |
| The chat assistant does not answer | `curl http://127.0.0.1:8000/health`, and AI Settings in the admin panel |
| Saved AI keys say they cannot be read | `AI_SECRETS_KEY` differs from the one they were saved with |


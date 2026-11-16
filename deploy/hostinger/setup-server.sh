#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 22.04 or 24.04 server (a Hostinger VPS) for the whole Webnion platform: the website,
# the API, the AI service and MySQL, behind Nginx with free HTTPS certificates. Safe to run again: anything already done
# is left as it is, and existing .env files and database passwords are never replaced.
#
# Before running it, clone the three repositories (see README.md in this folder):
#   /var/www/webnion/frontend   webnionfrontend
#   /var/www/webnion/backend    webnionbackend
#   /var/www/webnion/agent      webnion_rag_agent
#
# Usage, as root:
#   bash setup-server.sh --domain webnion.com --api-domain api.webnion.com --email you@webnion.com [--with-www] [--no-ssl] [--firewall]

set -euo pipefail

ROOT=/var/www/webnion
APP_USER=webnion
DOMAIN=''
API_DOMAIN=''
EMAIL=''
WITH_WWW=0
SSL=1
FIREWALL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --api-domain) API_DOMAIN="$2"; shift 2 ;;
    --email) EMAIL="$2"; shift 2 ;;
    --with-www) WITH_WWW=1; shift ;;
    --no-ssl) SSL=0; shift ;;
    --firewall) FIREWALL=1; shift ;;
    --root) ROOT="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || fail 'Run this as root, for example: sudo bash setup-server.sh ...'
[[ -n "$DOMAIN" && -n "$API_DOMAIN" ]] || fail 'Give --domain and --api-domain, for example --domain webnion.com --api-domain api.webnion.com'
[[ $SSL -eq 0 || -n "$EMAIL" ]] || fail 'Give --email for the HTTPS certificate notices, or --no-ssl to add HTTPS later'
[[ "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ && "$API_DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || fail 'Domains must be plain names such as webnion.com, without https:// or a slash'
for app in frontend backend agent; do
  [[ -d "$ROOT/$app/.git" ]] || fail "$ROOT/$app is missing. Clone the repositories first (README.md, step 2)."
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Hostinger's VPS runs systemd; containers used for testing do not
has_systemd() { [[ -d /run/systemd/system ]]; }
service_up() {
  if has_systemd; then systemctl enable --now "$1"; else service "$1" start; fi
}

say 'Installing system packages'
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q curl git ca-certificates gnupg build-essential nginx mysql-server openssl cron
[[ $SSL -eq 1 ]] && apt-get install -y -q certbot python3-certbot-nginx

say 'Installing Node.js 22'
if ! command -v node >/dev/null || [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
fi
node --version
command -v pm2 >/dev/null || npm install -g pm2@latest --silent

say 'Installing uv for the Python AI service'
if ! command -v uv >/dev/null; then
  curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh
fi
uv --version

say "Creating the $APP_USER user and folders"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /bin/bash "$APP_USER"
mkdir -p "$ROOT/uploads" "$ROOT/logs"
chown -R "$APP_USER:$APP_USER" "$ROOT"
# Git refuses to work in folders owned by another user unless told they are safe
sudo -u "$APP_USER" git config --global --add safe.directory '*' 2>/dev/null || true

say 'Setting up MySQL'
service_up mysql
DB_FILE=/root/webnion-mysql.txt
if mysql -N -e "SELECT 1 FROM mysql.user WHERE user='webnion' AND host='localhost'" | grep -q 1; then
  echo "The webnion MySQL user already exists; its password is in $DB_FILE"
  DB_PASSWORD="$(sed -n 's/^password=//p' "$DB_FILE" 2>/dev/null || true)"
else
  DB_PASSWORD="$(openssl rand -hex 24)"
  mysql -e "CREATE DATABASE IF NOT EXISTS webnion CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
            CREATE USER 'webnion'@'localhost' IDENTIFIED BY '$DB_PASSWORD';
            GRANT ALL PRIVILEGES ON webnion.* TO 'webnion'@'localhost';
            FLUSH PRIVILEGES;"
  umask 077
  printf 'user=webnion\npassword=%s\ndatabase=webnion\n' "$DB_PASSWORD" > "$DB_FILE"
  umask 022
  echo "Created the webnion database and user. The password is saved in $DB_FILE (root only)."
fi

say 'Writing the .env files (existing ones are kept)'
secret() { openssl rand -hex 32; }
AGENT_SECRET="$(sed -n 's/^AGENT_SHARED_SECRET=//p' "$ROOT/backend/.env" 2>/dev/null || true)"
[[ -n "$AGENT_SECRET" ]] || AGENT_SECRET="$(secret)"

CORS="https://${DOMAIN}"
if [[ $WITH_WWW -eq 1 ]]; then CORS="$CORS,https://www.${DOMAIN}"; fi

if [[ ! -f "$ROOT/backend/.env" ]]; then
  [[ -n "$DB_PASSWORD" ]] || fail "No database password found in $DB_FILE, so backend/.env cannot be written"
  cat > "$ROOT/backend/.env" <<EOF
NODE_ENV=production
PORT=5000
DATABASE_URL=mysql://webnion:${DB_PASSWORD}@127.0.0.1:3306/webnion
DATABASE_CONNECTION_LIMIT=10
CORS_ORIGINS=${CORS}
TRUST_PROXY_HOPS=1
JWT_SECRET=$(secret)
JWT_EXPIRES_IN=1d
UPLOAD_DIR=${ROOT}/uploads
# Used once by npm run db:seed when the database starts empty
ADMIN_EMAIL=${EMAIL:-admin@${DOMAIN}}
ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=')
# The AI service runs on this same server and is never exposed to the internet
AGENT_URL=http://127.0.0.1:8000
AGENT_SHARED_SECRET=${AGENT_SECRET}
# When copying the database from the old server, replace this with the old AI_SECRETS_KEY, or the saved AI keys and
# email password cannot be read
AI_SECRETS_KEY=$(secret)
CRON_SECRET=$(secret)
EOF
  echo "Wrote backend/.env"
fi

if [[ ! -f "$ROOT/frontend/.env.production.local" ]]; then
  cat > "$ROOT/frontend/.env.production.local" <<EOF
# The website's server talks to the API on this machine; browsers use the public address
API_URL=http://127.0.0.1:5000/api/v1
NEXT_PUBLIC_API_URL=https://${API_DOMAIN}/api/v1
NEXT_PUBLIC_SITE_URL=https://${DOMAIN}
EOF
  echo "Wrote frontend/.env.production.local"
fi

if [[ ! -f "$ROOT/agent/.env" ]]; then
  cat > "$ROOT/agent/.env" <<EOF
AGENT_SHARED_SECRET=${AGENT_SECRET}
ALLOWED_CLOCK_SKEW_SECONDS=300
AGENT_ALLOW_FAKE_PROVIDER=0
EOF
  echo "Wrote agent/.env"
fi
chown "$APP_USER:$APP_USER" "$ROOT/backend/.env" "$ROOT/frontend/.env.production.local" "$ROOT/agent/.env"
chmod 600 "$ROOT/backend/.env" "$ROOT/frontend/.env.production.local" "$ROOT/agent/.env"

say 'Configuring Nginx'
SITE_NAMES="$DOMAIN"
if [[ $WITH_WWW -eq 1 ]]; then SITE_NAMES="$DOMAIN www.$DOMAIN"; fi
sed -e "s/__SITE_NAMES__/$SITE_NAMES/g" -e "s/__API_DOMAIN__/$API_DOMAIN/g" "$HERE/nginx.conf.template" > /etc/nginx/sites-available/webnion.conf
ln -sf /etc/nginx/sites-available/webnion.conf /etc/nginx/sites-enabled/webnion.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t
if has_systemd; then systemctl enable --now nginx && systemctl reload nginx; else (service nginx status >/dev/null && service nginx reload) || service nginx start; fi

if [[ $FIREWALL -eq 1 ]]; then
  say 'Turning on the firewall (SSH, HTTP and HTTPS only)'
  apt-get install -y -q ufw
  ufw allow OpenSSH
  ufw allow 'Nginx Full'
  ufw --force enable
fi

say 'Building and starting the apps'
FIRST_RUN=()
[[ -f "$ROOT/.deployed" ]] || FIRST_RUN=(--seed)
bash "$HERE/deploy.sh" --root "$ROOT" "${FIRST_RUN[@]}"
touch "$ROOT/.deployed"

say 'Starting the apps when the server boots'
if has_systemd; then
  pm2 startup systemd -u "$APP_USER" --hp "$(getent passwd "$APP_USER" | cut -d: -f6)" >/dev/null
  systemctl enable "pm2-$APP_USER" >/dev/null 2>&1 || true
fi

say 'Scheduling the nightly AI search index check'
CRON_LINE="0 20 * * * curl -fsS -H \"Authorization: Bearer \$(sed -n 's/^CRON_SECRET=//p' $ROOT/backend/.env)\" http://127.0.0.1:5000/api/v1/ai/index/cron >> $ROOT/logs/cron.log 2>&1"
# A new user has no crontab yet, and grep finds nothing to keep; neither is an error here
{ { crontab -u "$APP_USER" -l 2>/dev/null || true; } | { grep -v '/ai/index/cron' || true; }; echo "$CRON_LINE"; } | crontab -u "$APP_USER" -
service_up cron

if [[ $SSL -eq 1 ]]; then
  say 'Getting HTTPS certificates'
  CERT_NAMES=(-d "$DOMAIN" -d "$API_DOMAIN")
  [[ $WITH_WWW -eq 1 ]] && CERT_NAMES+=(-d "www.$DOMAIN")
  certbot --nginx "${CERT_NAMES[@]}" --non-interactive --agree-tos -m "$EMAIL" --redirect \
    || echo 'Certificates could not be issued yet. Check that the DNS records point to this server, then run the certbot line in README.md.'
fi

say 'Done'
cat <<EOF
Website:  https://$DOMAIN
API:      https://$API_DOMAIN/health
Admin:    https://$DOMAIN/admin

First admin sign-in (change the password under Users after signing in):
  $(sed -n 's/^ADMIN_EMAIL=/email:    /p' "$ROOT/backend/.env")
  $(sed -n 's/^ADMIN_PASSWORD=/password: /p' "$ROOT/backend/.env")

Apps:     sudo -u $APP_USER pm2 status
Logs:     sudo -u $APP_USER pm2 logs
Update:   sudo bash $HERE/deploy.sh --pull
EOF

#!/usr/bin/env bash
# Builds and (re)starts the Webnion apps on the server. Run it after every update:
#   sudo bash /var/www/webnion/backend/deploy/hostinger/deploy.sh --pull
#
#   --pull   fetch the latest code of all three repositories first
#   --seed   fill an empty database with the starter content and the first admin (setup-server.sh does this once)
#
# Order matters: the API is migrated and restarted before the website is built, because the build reads content from it.
# If any step fails, the apps that are running keep running.

set -euo pipefail

ROOT=/var/www/webnion
APP_USER=webnion
PULL=0
SEED=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --pull) PULL=1; shift ;;
    --seed) SEED=1; shift ;;
    --root) ROOT="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

# Everything runs as the app user, never as root
as_app() {
  if [[ "$(id -un)" == "$APP_USER" ]]; then bash -lc "$*"; else sudo -u "$APP_USER" -H bash -lc "$*"; fi
}

# Waits until an address answers, so the next step does not start against an app that is still booting
wait_for() {
  local url="$1" name="$2"
  for _ in $(seq 1 60); do
    curl -fs -o /dev/null --max-time 5 "$url" && { echo "$name is up"; return 0; }
    sleep 2
  done
  as_app "pm2 logs --nostream --lines 40" || true
  fail "$name did not start. Its latest log lines are above."
}

for app in frontend backend agent; do
  [[ -d "$ROOT/$app" ]] || fail "$ROOT/$app is missing"
done
[[ -f "$ROOT/backend/.env" ]] || fail 'backend/.env is missing. Run setup-server.sh first.'

if [[ $PULL -eq 1 ]]; then
  say 'Fetching the latest code'
  for app in backend frontend agent; do
    as_app "cd $ROOT/$app && git pull --ff-only"
  done
fi

say 'API: installing, building and migrating the database'
as_app "cd $ROOT/backend && npm ci --no-audit --no-fund && npm run build && npx prisma migrate deploy"
if [[ $SEED -eq 1 ]]; then
  as_app "cd $ROOT/backend && npm run db:seed"
fi

say 'AI service: installing'
as_app "cd $ROOT/agent && uv sync --frozen --no-dev"

say 'Starting the API and the AI service'
as_app "cd $HERE && WEBNION_ROOT=$ROOT pm2 startOrReload ecosystem.config.cjs --only webnion-api,webnion-agent --update-env"
wait_for http://127.0.0.1:5000/health 'The API'
wait_for http://127.0.0.1:8000/health 'The AI service'

say 'Website: installing and building'
as_app "cd $ROOT/frontend && npm ci --no-audit --no-fund && npm run build"

say 'Starting the website'
as_app "cd $HERE && WEBNION_ROOT=$ROOT pm2 startOrReload ecosystem.config.cjs --only webnion-web --update-env"
wait_for http://127.0.0.1:3000/en 'The website'
as_app "pm2 save" >/dev/null

say 'Checking the whole chain'
curl -fsS -o /dev/null http://127.0.0.1:5000/api/v1/home?locale=en && echo 'API answers with content'
curl -fsS -o /dev/null http://127.0.0.1:3000/bn && echo 'Bangla website answers'
as_app "pm2 status"

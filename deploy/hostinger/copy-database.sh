#!/usr/bin/env bash
# Copies every table and row from the current database (for example Aiven) into this server's MySQL, replacing what is
# there. Run it once when moving to the server, as root:
#
#   bash copy-database.sh 'mysql://USER:PASSWORD@HOST:PORT/DATABASE' [/path/to/ca.pem]
#
# The source is only read. A copy of this server's database is saved first, so the step can be undone.
# Afterwards, set AI_SECRETS_KEY in backend/.env to the old server's value, or saved AI keys and the email password
# cannot be read, then restart the API: sudo -u webnion pm2 restart webnion-api

set -euo pipefail

SOURCE="${1:-}"
CA_FILE="${2:-}"
ROOT="${WEBNION_ROOT:-/var/www/webnion}"
say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || fail 'Run this as root'
[[ "$SOURCE" == mysql://* ]] || fail "Give the old database's address: bash copy-database.sh 'mysql://user:password@host:port/database'"
[[ -z "$CA_FILE" || -f "$CA_FILE" ]] || fail "$CA_FILE does not exist"

# Splits a mysql:// address into its parts, decoding any %-escaped characters in the password
IFS=$'\x1f' read -r SRC_USER SRC_PASS SRC_HOST SRC_PORT SRC_DB < <(python3 - "$SOURCE" <<'PY'
import sys
from urllib.parse import urlparse, unquote
u = urlparse(sys.argv[1])
print('\x1f'.join([unquote(u.username or ''), unquote(u.password or ''), u.hostname or '', str(u.port or 3306), (u.path or '/').lstrip('/').split('?')[0]]))
PY
)
[[ -n "$SRC_HOST" && -n "$SRC_DB" ]] || fail 'The address needs a host and a database name'

TARGET_URL="$(sed -n 's/^DATABASE_URL=//p' "$ROOT/backend/.env")"
IFS=$'\x1f' read -r DST_USER DST_PASS DST_HOST DST_PORT DST_DB < <(python3 - "$TARGET_URL" <<'PY'
import sys
from urllib.parse import urlparse, unquote
u = urlparse(sys.argv[1])
print('\x1f'.join([unquote(u.username or ''), unquote(u.password or ''), u.hostname or '', str(u.port or 3306), (u.path or '/').lstrip('/').split('?')[0]]))
PY
)

# Passwords go in temporary option files, never on the command line where other users could see them
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"
SSL_LINES="ssl-mode=REQUIRED"
[[ -n "$CA_FILE" ]] && SSL_LINES=$'ssl-mode=VERIFY_IDENTITY\nssl-ca='"$CA_FILE"
printf '[client]\nuser=%s\npassword=%s\nhost=%s\nport=%s\n%s\n' "$SRC_USER" "$SRC_PASS" "$SRC_HOST" "$SRC_PORT" "$SSL_LINES" > "$WORK/source.cnf"
printf '[client]\nuser=%s\npassword=%s\nhost=%s\nport=%s\n' "$DST_USER" "$DST_PASS" "$DST_HOST" "$DST_PORT" > "$WORK/target.cnf"

say "Reading from $SRC_HOST/$SRC_DB"
mysqldump --defaults-extra-file="$WORK/source.cnf" --single-transaction --routines --triggers --no-tablespaces \
  --set-gtid-purged=OFF --default-character-set=utf8mb4 "$SRC_DB" > "$WORK/source.sql"
echo "$(grep -c '^INSERT' "$WORK/source.sql" || true) insert statements read"

BACKUP="/root/webnion-before-copy-$(date +%Y%m%d-%H%M%S).sql"
say "Saving this server's database to $BACKUP"
mysqldump --defaults-extra-file="$WORK/target.cnf" --single-transaction --no-tablespaces --set-gtid-purged=OFF "$DST_DB" > "$BACKUP"
chmod 600 "$BACKUP"

say 'Replacing this server’s tables with the copy'
TABLES="$(mysql --defaults-extra-file="$WORK/target.cnf" -N -e "SELECT GROUP_CONCAT(CONCAT('\`', table_name, '\`')) FROM information_schema.tables WHERE table_schema='$DST_DB'")"
if [[ -n "$TABLES" && "$TABLES" != NULL ]]; then
  mysql --defaults-extra-file="$WORK/target.cnf" "$DST_DB" -e "SET FOREIGN_KEY_CHECKS=0; DROP TABLE $TABLES; SET FOREIGN_KEY_CHECKS=1;"
fi
mysql --defaults-extra-file="$WORK/target.cnf" --default-character-set=utf8mb4 "$DST_DB" < "$WORK/source.sql"

say 'Applying any newer migrations from this code'
sudo -u webnion -H bash -lc "cd $ROOT/backend && npx prisma migrate deploy"

say 'Checking'
for table in users projects testimonials inquiries site_settings; do
  printf '%-15s %s rows\n' "$table" "$(mysql --defaults-extra-file="$WORK/target.cnf" -N "$DST_DB" -e "SELECT COUNT(*) FROM \`$table\`" 2>/dev/null || echo '?')"
done

cat <<EOF

Copied. Next:
  1. Put the old server's AI_SECRETS_KEY in $ROOT/backend/.env
  2. sudo -u webnion pm2 restart webnion-api
  3. Sign in to the admin panel with the old server's admin account
  4. Pictures uploaded on the old server keep loading from where they are (Vercel Blob or Cloudinary)
To undo: mysql $DST_DB < $BACKUP
EOF

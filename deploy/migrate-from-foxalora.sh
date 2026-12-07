#!/usr/bin/env bash
# One-time move of an install made before the project was renamed from Foxalora to Mintmail (2026-12).
# install.sh runs it when the old database volume exists and the new one does not. By hand: ./deploy/migrate-from-foxalora.sh
#
# 1. Removes the old foxalora-* containers (data lives in volumes, not containers).
# 2. Copies the database volume foxalora_pgdata to mintmail_pgdata. The old volume is kept as a backup:
#    delete it with `docker volume rm foxalora_pgdata` once Mintmail works.
# 3. Renames the database and its roles (foxalora -> mintmail, foxalora_app -> mintmail_app) and sets
#    their passwords again from deploy/.env. Grants, policies and function owners follow the rename.
set -euo pipefail
cd "$(dirname "$0")"

OLD_PROJECT="${OLD_PROJECT:-foxalora}"
NEW_PROJECT="${NEW_PROJECT:-mintmail}"
OLD_VOL="${OLD_PROJECT}_pgdata"
NEW_VOL="${NEW_PROJECT}_pgdata"

[ -f .env ] || { echo "deploy/.env not found." >&2; exit 1; }
docker volume inspect "$OLD_VOL" >/dev/null 2>&1 || { echo "No volume $OLD_VOL: nothing to move."; exit 0; }
if docker volume inspect "$NEW_VOL" >/dev/null 2>&1; then
  echo "Volume $NEW_VOL already exists; not touching it." >&2; exit 1
fi

PG_IMAGE=$(sed -n 's/^ *image: *\(postgres:[^ ]*\).*$/\1/p' docker-compose.prod.yml | head -1)
POSTGRES_PASSWORD=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
APP_DB_PASSWORD=$(sed -n 's/^APP_DB_PASSWORD=//p' .env)
[ -n "$PG_IMAGE" ] && [ -n "$POSTGRES_PASSWORD" ] && [ -n "$APP_DB_PASSWORD" ] \
  || { echo "Could not read the Postgres image or passwords (deploy/docker-compose.prod.yml, deploy/.env)." >&2; exit 1; }

TMP=""
done_ok=0
cleanup() {
  [ -z "$TMP" ] || docker rm -f "$TMP" >/dev/null 2>&1 || true
  # A half-copied or half-renamed volume must not be mistaken for a finished move on the next run.
  if [ "$done_ok" != 1 ]; then
    docker volume rm "$NEW_VOL" >/dev/null 2>&1 || true
    echo "Move failed; $OLD_VOL is untouched. Start the old install again with the previous commit." >&2
  fi
}
trap cleanup EXIT

echo "Stopping the old ${OLD_PROJECT} containers"
ids=$(docker ps -aq --filter "label=com.docker.compose.project=${OLD_PROJECT}")
[ -z "$ids" ] || docker rm -f $ids >/dev/null

echo "Copying $OLD_VOL to $NEW_VOL"
docker volume create \
  --label "com.docker.compose.project=${NEW_PROJECT}" \
  --label "com.docker.compose.volume=pgdata" \
  "$NEW_VOL" >/dev/null
docker run --rm -v "$OLD_VOL:/from:ro" -v "$NEW_VOL:/to" "$PG_IMAGE" sh -c 'cp -a /from/. /to/'

echo "Renaming the database and its roles"
TMP=$(docker run -d -v "$NEW_VOL:/var/lib/postgresql" "$PG_IMAGE")
for _ in $(seq 1 60); do
  docker exec "$TMP" pg_isready -q -U "$OLD_PROJECT" -d postgres 2>/dev/null && break
  sleep 1
done
docker exec "$TMP" pg_isready -q -U "$OLD_PROJECT" -d postgres

# A session user cannot rename itself, so a short-lived helper superuser does the renames.
# Inside the container the local socket uses trust authentication (the image's default).
docker exec -i "$TMP" psql -q -v ON_ERROR_STOP=1 -U "$OLD_PROJECT" -d postgres \
  -c "CREATE ROLE ${NEW_PROJECT}_rename SUPERUSER LOGIN"
docker exec -i "$TMP" psql -q -v ON_ERROR_STOP=1 -U "${NEW_PROJECT}_rename" -d postgres \
  -v old="$OLD_PROJECT" -v new="$NEW_PROJECT" -v old_app="${OLD_PROJECT}_app" -v new_app="${NEW_PROJECT}_app" \
  -v pw="$POSTGRES_PASSWORD" -v app_pw="$APP_DB_PASSWORD" <<'SQL'
ALTER DATABASE :"old" RENAME TO :"new";
ALTER ROLE :"old" RENAME TO :"new";
ALTER ROLE :"new" PASSWORD :'pw';
ALTER ROLE :"old_app" RENAME TO :"new_app";
ALTER ROLE :"new_app" PASSWORD :'app_pw';
SQL
docker exec -i "$TMP" psql -q -v ON_ERROR_STOP=1 -U "$NEW_PROJECT" -d "$NEW_PROJECT" \
  -c "DROP ROLE ${NEW_PROJECT}_rename"
docker stop "$TMP" >/dev/null

done_ok=1
echo "Moved to Mintmail. The old volume $OLD_VOL is kept as a backup; remove it later with: docker volume rm $OLD_VOL"

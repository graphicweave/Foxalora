# Development environment for Mintmail. Source it:  . dev/env.sh
# Dev-only values: production uses generated secrets (deploy/install.sh), never these.
DEV_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"

export NODE_ENV=development
export DATABASE_OWNER_URL="postgres://mintmail:${MINTMAIL_DB_PASSWORD:-mintmail-dev-owner}@127.0.0.1:${MINTMAIL_PG_PORT:-55432}/mintmail"
export DATABASE_URL="postgres://mintmail_app:${MINTMAIL_APP_DB_PASSWORD:-mintmail-dev-app}@127.0.0.1:${MINTMAIL_PG_PORT:-55432}/mintmail"
export VALKEY_URL="redis://:${MINTMAIL_VALKEY_PASSWORD:-mintmail-dev-valkey}@127.0.0.1:${MINTMAIL_VALKEY_PORT:-6379}"

# Vault key: generated once per machine and kept (git-ignored), so sessions survive restarts.
if [ ! -s "$DEV_DIR/.vault-key" ]; then
  (umask 077 && openssl rand -base64 32 > "$DEV_DIR/.vault-key")
fi
export MINTMAIL_VAULT_KEYS="dev1:$(cat "$DEV_DIR/.vault-key")"
# Envelope key for stored secrets (admin two-step keys), kept per machine like the vault key.
if [ ! -s "$DEV_DIR/.master-key" ]; then
  (umask 077 && openssl rand -base64 32 > "$DEV_DIR/.master-key")
fi
export MINTMAIL_MASTER_KEYS="devm1:$(cat "$DEV_DIR/.master-key")"

# Trust the private test CA of the local mail servers; certificate checks stay on.
export NODE_EXTRA_CA_CERTS="$DEV_DIR/mailservers/certs/ca.pem"

# Integration tests use the same services.
export MINTMAIL_TEST_PG_OWNER_URL="$DATABASE_OWNER_URL"
export MINTMAIL_TEST_VALKEY_URL="$VALKEY_URL"

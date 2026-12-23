#!/usr/bin/env bash
# Starts an olliefms-server from source for the integration tests, on port 3001 behind the proxy the tests run
# on port 3000, with an owner to sign in as, and an agent and an app registered.
#   SERVER_DIR    a checkout of olliefms-server with its packages installed
#   DATABASE_URL  an empty Postgres database with pgvector
set -euo pipefail
: "${SERVER_DIR:=../olliefms-server}" "${DATABASE_URL:=postgres://olliefms:olliefms@localhost:5432/olliefms}"
work=$(mktemp -d)
printf 'mcp-integration-owner' > "$work/password"
chmod 600 "$work/password"
cat > "$work/clients.json" <<'J'
{
  "clients": [
    {
      "clientId": "agent",
      "name": "Test agent",
      "authMethod": "none",
      "redirectUris": ["http://localhost:8765/callback", "http://127.0.0.1:8765/callback"],
      "firstParty": true
    },
    {
      "clientId": "app",
      "name": "Test app",
      "authMethod": "none",
      "redirectUris": ["http://localhost:8765/callback"],
      "firstParty": true
    }
  ]
}
J
cd "$SERVER_DIR"
export DATABASE_URL PORT=3001 PUBLIC_BASE_URL=http://localhost:3000 RP_ID=localhost RATE_LIMIT=off
export AUTH_SECRET=integration-tests-only-integration-tests-only BLOB_DIR="$work/blobs"
export IDP_CLIENTS_FILE="$work/clients.json"
export IDP_BOOTSTRAP_OWNER_USERNAME=owner IDP_BOOTSTRAP_OWNER_PASSWORD_FILE="$work/password"
exec node --import tsx src/index.ts

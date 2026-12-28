#!/usr/bin/env bash
# Runs the auth service e2e tests against a throwaway postgres:15.
# Usage: bash apps/auth/test/run-e2e.sh [jest args, e.g. a test name pattern]
# Everything runs in docker; node_modules live in the auth_check_node_modules volume.
# AUTH_JWKS_URL is set per app boot by test/helpers.ts (bootApp); a test file
# may override BETTER_AUTH_URL / PUBLIC_API_URL before booting (see
# production-url.e2e-spec.ts).
set -euo pipefail

AUTH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ID="auth-e2e-$$"
NET="$ID-net"
DB="$ID-db"
NODE="$ID-node"

cleanup() {
  docker rm -f "$NODE" >/dev/null 2>&1 || true
  docker rm -f "$DB" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap "exit 130" INT TERM

docker network create "$NET" >/dev/null
docker run -d --name "$DB" --network "$NET" \
  -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test -e POSTGRES_DB=auth_test \
  postgres:15 >/dev/null

# The image's init runs a socket-only server first; wait for TCP.
for _ in $(seq 1 60); do
  if docker exec "$DB" pg_isready -h 127.0.0.1 -U test -d auth_test >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
docker exec "$DB" pg_isready -h 127.0.0.1 -U test -d auth_test >/dev/null

# Hide the developer's .env so tests never load real secrets.
ENV_MOUNT=()
if [ -f "$AUTH_DIR/.env" ]; then
  ENV_MOUNT=(-v /dev/null:/app/.env:ro)
fi

docker run --rm --name "$NODE" --network "$NET" \
  -v "$AUTH_DIR":/app \
  -v auth_check_node_modules:/app/node_modules \
  ${ENV_MOUNT[@]+"${ENV_MOUNT[@]}"} \
  -w /app \
  -e NODE_ENV=test \
  -e DATABASE_URL="postgresql://test:test@$DB:5432/auth_test" \
  -e BETTER_AUTH_SECRET="e2e-only-secret-0123456789abcdef0123456789abcdef" \
  -e BETTER_AUTH_URL="http://localhost:8081" \
  -e PUBLIC_API_URL="http://localhost:8081" \
  -e FRONTEND_URL="http://localhost:8000" \
  -e RABBITMQ_URL="amqp://guest:guest@127.0.0.1:5672" \
  -e GOOGLE_CLIENT_ID="e2e-client-id" \
  -e GOOGLE_CLIENT_SECRET="e2e-client-secret" \
  node:22-alpine sh -c '
    set -e
    npm ci --no-audit --no-fund --loglevel=error
    npx prisma migrate deploy
    npx prisma generate
    npx jest --config test/jest-e2e.json --runInBand "$@"
  ' sh "$@"

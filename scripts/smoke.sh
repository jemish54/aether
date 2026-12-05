#!/usr/bin/env sh
# Smoke test a running Aether: health, settings (secrets masked), provider refresh.
# Usage: scripts/smoke.sh [base-url]     (default http://127.0.0.1:3000)
set -eu

BASE="${1:-http://127.0.0.1:3000}"
fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok   $*"; }

# Wait up to 30 s for the server.
i=0
until curl -fsS "$BASE/api/health" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 30 ] && fail "server not healthy at $BASE"
  sleep 1
done

health=$(curl -fsS "$BASE/api/health")
echo "$health" | grep -q '"status":"ok"' || fail "health: $health"
ok "GET /api/health -> $health"

settings=$(curl -fsS "$BASE/api/settings")
echo "$settings" | grep -q '"moviesRoot"' || fail "settings missing fields"
# Every non-empty secret must come back masked.
for key in tmdbApiKey gopeedToken siloApiKey; do
  val=$(echo "$settings" | sed -n "s/.*\"$key\":\"\([^\"]*\)\".*/\1/p")
  case "$val" in ""|•*) ;; *) fail "$key is not masked" ;; esac
done
ok "GET /api/settings (secrets masked)"

code=$(curl -sS -o /dev/null -w '%{http_code}' -X PUT -H 'content-type: application/json' -d '{"bogus":1}' "$BASE/api/settings")
[ "$code" = "400" ] || fail "unknown settings key returned $code"
ok "PUT /api/settings rejects unknown keys"

refresh=$(curl -sS -X POST --max-time 120 "$BASE/api/plugins/refresh")
echo "$refresh" | grep -q '"durationMs"' || fail "refresh: $refresh"
ready=$(echo "$refresh" | sed -n 's/.*"ready":\([0-9]*\).*/\1/p')
ok "POST /api/plugins/refresh -> ${ready:-?} providers ready"

code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = "200" ] || fail "web UI returned $code"
ok "GET / serves the web UI"

echo "smoke test passed"

#!/usr/bin/env sh
# Checks docker-compose.yml without pulling or starting anything:
#   1. It validates with no .env file and no variables set.
#   2. It runs Aether and Gopeed only. Silo is the user's own server.
#   3. Gopeed mounts the media where Aether's movie and series roots point, so every path
#      Aether hands Gopeed is one Silo can scan, with the defaults and with overrides.
#   4. Gopeed's web UI is bound to the host's loopback only.
# Usage: scripts/compose-check.sh        (needs Docker with Compose, and python3)
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT INT TERM
fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok   $*"; }

# A copy in an empty folder, so no .env is picked up.
cp "$ROOT/docker-compose.yml" "$WORK/"
VARS="MEDIA_ROOT MEDIA_CONTAINER_ROOT PUID PGID AETHER_PORT GOPEED_PORT TMDB_API_KEY SILO_URL \
SILO_JELLYFIN_URL SILO_API_KEY GOPEED_API_TOKEN GOPEED_USERNAME GOPEED_PASSWORD LOG_LEVEL"

# config_json [VAR=value ...]: the resolved compose file, with only the given variables set.
config_json() {
  (
    for v in $VARS; do unset "$v"; done
    for kv in "$@"; do export "$kv"; done
    cd "$WORK" && docker compose -p aether-check config --format json
  )
}

# check JSON HOST_MEDIA CONTAINER_MEDIA
check() {
  printf '%s' "$1" | python3 -c '
import json, sys
host, root = sys.argv[1], sys.argv[2]
c = json.load(sys.stdin)
s = c["services"]
def die(msg):
    print(msg, file=sys.stderr); sys.exit(1)
if set(s) != {"aether", "gopeed"}:
    die(f"expected only aether and gopeed, got {sorted(s)}")
mounts = [v for v in s["gopeed"].get("volumes", []) if v.get("target") == root]
if len(mounts) != 1: die(f"gopeed does not mount the media at {root}")
src = mounts[0].get("source")
if src != host: die(f"gopeed mounts {src}, not {host}")
if mounts[0].get("read_only"): die("gopeed must be able to write to the media")
env = s["aether"].get("environment") or {}
for k, sub in (("MOVIES_ROOT", "movies"), ("SERIES_ROOT", "series")):
    if env.get(k) != f"{root}/{sub}": die(f"aether {k} is {env.get(k)}, expected {root}/{sub}")
for p in s["gopeed"].get("ports", []):
    if p.get("host_ip") != "127.0.0.1": die("gopeed publishes its UI beyond the host loopback")
' "$2" "$3"
}

json=$(config_json) || fail "compose config needs variables"
ok "compose validates with no .env"
check "$json" /mnt/hdd/media /mnt/media || fail "default wiring"
ok "defaults: aether and gopeed only; gopeed writes /mnt/hdd/media at /mnt/media, where Aether's roots point"
json=$(config_json MEDIA_ROOT=/srv/media MEDIA_CONTAINER_ROOT=/data/media) || fail "compose config with overrides"
check "$json" /srv/media /data/media || fail "override wiring"
ok "overrides: MEDIA_ROOT and MEDIA_CONTAINER_ROOT move Gopeed's mount and Aether's roots together"
ok "gopeed UI bound to 127.0.0.1 only"
echo "compose check passed"

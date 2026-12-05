#!/usr/bin/env sh
# Checks docker-compose.yml without pulling the Silo or Gopeed images:
#   1. It validates with no .env file and no variables set.
#   2. Its wiring matches what Silo's image expects for FILE__SECRET_KEY.
#   3. The init job creates the media folders and a Silo key, and a second run keeps the key.
#   4. The key file passes the checks Silo runs before loading it: trusted_source() from the
#      omnibus init-envfile script, envutil.ReadSecretFile, and minSecretKeyLen (32). They run
#      in debian:trixie-slim, the base of Silo's runtime image.
# The key is never printed.
# Usage: scripts/compose-check.sh        (needs Docker with Compose, and python3)
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
PROJECT="aether-check-$$"
fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok   $*"; }
dc() { docker compose -p "$PROJECT" -f "$WORK/docker-compose.yml" "$@"; }
cleanup() {
  dc down -v --remove-orphans >/dev/null 2>&1 || true
  # The init job created root-owned folders; remove them from a container.
  [ -d "$WORK/media" ] && docker run --rm -v "$WORK:/w" alpine:3.21 rm -rf /w/media >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT INT TERM

# A copy in an empty folder, so no .env is picked up.
cp "$ROOT/docker-compose.yml" "$WORK/"

# 1. No configuration needed.
(
  for v in MEDIA_DIR AETHER_PORT SILO_PORT SILO_JF_PORT GOPEED_PORT TMDB_API_KEY SILO_API_KEY GOPEED_API_TOKEN \
    GOPEED_USERNAME GOPEED_PASSWORD LOG_LEVEL; do unset "$v"; done
  cd "$WORK" && dc config -q
) || fail "compose config needs variables"
ok "compose validates with no .env"

# 2. Wiring. Prints the key path and the volume name.
export MEDIA_DIR="$WORK/media"
mkdir -p "$MEDIA_DIR"
wiring=$(dc config --format json | python3 -c '
import json, posixpath, sys
c = json.load(sys.stdin)
s = c["services"]
silo, init = s["silo"], s["init"]
env = silo.get("environment") or {}
def die(msg):
    print(msg, file=sys.stderr); sys.exit(1)
key = env.get("FILE__SECRET_KEY") or die("silo: FILE__SECRET_KEY is not set")
# envutil.LookupSecret refuses SECRET_KEY together with SECRET_KEY_FILE, and init-envfile
# overwrites SECRET_KEY from FILE__SECRET_KEY: only one source may be set.
for other in ("SECRET_KEY", "SECRET_KEY_FILE"):
    if other in env: die(f"silo: {other} is set as well as FILE__SECRET_KEY")
# trusted_source() rejects /config, the container environment and the omnibus state dir.
for bad in ("/config/", "/run/s6/container_environment/", "/run/silo-omnibus/"):
    if key.startswith(bad): die(f"silo: {key} is under {bad}, which Silo will not load secrets from")
folder = posixpath.dirname(key)
def mount(svc, target):
    for v in svc.get("volumes", []):
        if v.get("target") == target: return v
mounted = mount(silo, folder) or die(f"silo: nothing is mounted at {folder}")
if mounted.get("type") != "volume": die("silo: the key folder must be a named volume")
if not mounted.get("read_only"): die("silo: mount the key volume read-only")
src = mount(init, folder) or die(f"init: the key volume is not mounted at {folder}")
if src.get("source") != mounted.get("source"): die("init and silo mount different key volumes")
if key not in " ".join(init.get("command") or []): die(f"init: does not write {key}")
dep = (silo.get("depends_on") or {}).get("init", {})
if dep.get("condition") != "service_completed_successfully":
    die("silo: must wait for init with condition service_completed_successfully")
media = {n: mount(s[n], "/media") for n in ("gopeed", "silo", "init")}
if any(m is None for m in media.values()): die("gopeed, silo and init must all mount /media")
if len({m["source"] for m in media.values()}) != 1: die("gopeed, silo and init mount different media folders")
print(key, c["volumes"][mounted["source"]]["name"])
') || fail "compose wiring"
KEY_PATH=${wiring% *}
VOLUME=${wiring#* }
KEY_DIR=$(dirname "$KEY_PATH")
ok "silo loads FILE__SECRET_KEY=$KEY_PATH from read-only volume $VOLUME, after init"

# 3. The init job, twice.
key_sum() { docker run --rm -v "$VOLUME:$KEY_DIR:ro" alpine:3.21 sha256sum "$KEY_PATH" | cut -d' ' -f1; }
dc run --rm init >/dev/null 2>&1 || fail "init job failed"
first=$(key_sum)
dc run --rm init >/dev/null 2>&1 || fail "init job failed on its second run"
[ "$(key_sum)" = "$first" ] || fail "the second init run replaced the key"
[ -d "$MEDIA_DIR/movies" ] && [ -d "$MEDIA_DIR/series" ] || fail "init did not create movies/ and series/"
ok "init creates movies/, series/ and a key, and keeps the key on the next run"

# 4. Silo's own checks, against the real file.
docker run --rm -i -e KEY_PATH="$KEY_PATH" -v "$VOLUME:$KEY_DIR:ro" debian:trixie-slim bash -s <<'CHECK' || fail "Silo would not load the key"
set -euo pipefail
CONTAINER_ENV=/run/s6/container_environment
STATE_DIR=/run/silo-omnibus
# The uids Silo's service accounts can have: the PUID default (911), the PUID Silo's compose
# file suggests (1000), and postgres, redis and meilisearch (docs/architecture/omnibus-image.md).
service_uids() { printf '%s\n' 911 1000 999 998 997; }

# Copied from Silo's omnibus/rootfs/etc/s6-overlay/scripts/init-envfile.
trusted_source() {
  local real dir owner
  real="$(realpath -e -- "$1" 2>/dev/null)" || return 1
  [[ -f "$real" ]] || return 1
  case "$real" in
    /config/* | "$CONTAINER_ENV"/* | "$STATE_DIR"/*) return 1 ;;
  esac
  owner="$(stat -c '%u' "$real")"
  if [[ "$owner" != 0 ]] && service_uids | grep -qxF -- "$owner"; then
    return 1
  fi
  [[ -z "$(find "$real" -maxdepth 0 -perm /022)" ]] || return 1
  dir="${real%/*}"
  while [[ -n "$dir" ]]; do
    [[ "$(stat -c '%u' "$dir")" == 0 ]] || return 1
    [[ -z "$(find "$dir" -maxdepth 0 -perm /022 ! -perm -1000)" ]] || return 1
    dir="${dir%/*}"
  done
  printf '%s' "$real"
}

real="$(trusted_source "$KEY_PATH")" || { echo "trusted_source rejects $KEY_PATH" >&2; exit 1; }
echo "ok   trusted_source accepts $real"

# envutil.ReadSecretFile: a regular file of at most 1 MiB, one line, nonempty valid UTF-8.
size="$(stat -c '%s' "$real")"
(( size > 0 && size <= 1048576 )) || { echo "key file size $size is out of range" >&2; exit 1; }
(( $(wc -l < "$real") <= 1 )) || { echo "key file has more than one line" >&2; exit 1; }
iconv -f UTF-8 -t UTF-8 "$real" > /dev/null || { echo "key is not valid UTF-8" >&2; exit 1; }
# config.minSecretKeyLen
key="$(cat "$real")"
(( ${#key} >= 32 )) || { echo "key is ${#key} chars; Silo needs at least 32" >&2; exit 1; }
echo "ok   ReadSecretFile and the 32-character minimum pass (${#key} chars)"

# Only root, which runs Silo's init, may read it; the service accounts may not.
for uid in $(service_uids); do
  if setpriv --reuid="$uid" --regid="$uid" --clear-groups cat "$real" > /dev/null 2>&1; then
    echo "uid $uid can read the key" >&2; exit 1
  fi
done
echo "ok   service accounts cannot read the key"
CHECK

echo "compose check passed"

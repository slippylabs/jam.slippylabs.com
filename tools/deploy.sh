#!/usr/bin/env bash
# Ship Bean Jam from a COMMIT, never from the working tree (Tumble Rush's deploy).
#
#   tools/deploy.sh            deploy HEAD (refuses a dirty tree)
#   tools/deploy.sh v1.0.0     deploy a tag
#
# Two halves, from the same commit:
#   /var/www/jam.slippylabs.com   what nginx serves: index.html, style.css, js/ (+ .gz siblings)
#   /opt/jam                      what the service runs: server/ (+ node_modules) and js/shared/
# The browser (solo Worker and prediction) and the server MUST run the same js/shared/, so both are cut
# from one `git archive` and swapped in together, then the service restarts (ending games in progress).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REF="${1:-HEAD}"
cd "$ROOT"
if [ "$REF" = HEAD ] && [ -n "$(git status --porcelain)" ]; then
  echo "deploy: the working tree is dirty -- commit first (a deploy is a commit)" >&2
  git status --short >&2
  exit 1
fi
REV=$(git rev-parse --short "$REF^{commit}")
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
git archive "$REF" | tar -x -C "$STAGE"

# ---- the server's half, with its production dependencies installed from the lockfile
SRV="$STAGE/opt"
mkdir -p "$SRV/js"
cp -a "$STAGE/server" "$SRV/server"
cp -a "$STAGE/js/shared" "$SRV/js/shared"
(cd "$SRV/server" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)
echo "$REV" > "$SRV/REVISION"

# ---- the browser's half
WEB="$STAGE/web"
mkdir -p "$WEB"
cp -a "$STAGE/index.html" "$STAGE/style.css" "$STAGE/js" "$WEB/"
[ -f "$STAGE/og-image.png" ] && cp -a "$STAGE/og-image.png" "$WEB/"
# Every first-party module URL carries this commit (tools/stamp.mjs): a browser can never mix two releases.
node "$STAGE/tools/stamp.mjs" "$WEB" "$REV"
# Fresh .gz siblings for gzip_static, cut from the stamped files of THIS release (the whole tree is swapped,
# so a stale .gz -- the trap that bit the estate before -- cannot survive a deploy).
find "$WEB" -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' \) -size +1k -exec gzip -9 -k -n {} \;
echo "$REV" > "$WEB/REVISION"

swap() {  # swap <staged dir> <live dir>: the new tree replaces the old in one rename
  local new="$1" live="$2"
  sudo rm -rf "$live.new" "$live.old"
  sudo cp -a "$new" "$live.new"
  sudo chown -R root:root "$live.new"
  sudo chmod -R a+rX,go-w "$live.new"
  if [ -e "$live" ]; then sudo mv "$live" "$live.old"; fi
  sudo mv "$live.new" "$live"
  sudo rm -rf "$live.old"
}
swap "$SRV" /opt/jam
swap "$WEB" /var/www/jam.slippylabs.com
sudo systemctl restart jam.service
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:8045/healthz >/dev/null 2>&1; then break; fi
  sleep 0.5
done
echo "deployed $REV: $(curl -fsS http://127.0.0.1:8045/healthz)"

#!/usr/bin/env bash
#
# spikes/scummvm/fetch.sh -- reproducibly download the ScummVM WebAssembly bundle
# and the official Putt-Putt Goes to the Moon DOS demo used by the spike.
#
# Everything lands in <repo>/vendor/ (gitignored).  Checksums are pinned in
# spikes/scummvm/sha256sums.txt (tracked).  Re-run any time; already-present
# files with the right hash are skipped.
#
# Usage:  ./spikes/scummvm/fetch.sh [--force]
#
set -euo pipefail

SPIKE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SPIKE_DIR/../.." && pwd)"
VENDOR="$REPO_ROOT/vendor"
SUMS="$SPIKE_DIR/sha256sums.txt"
FORCE="${1:-}"

# ---------------------------------------------------------------------------
# Artifact sources
# ---------------------------------------------------------------------------
# WebAssembly runtime: the deployment behind the official ScummVM "play in the
# browser" demo site, built by Christian Kündig from upstream ScummVM source
# (engine build string: "ScummVM 2026.4.1git") with the in-tree Emscripten
# backend (backends/platform/sdl/emscripten, dists/emscripten).  GPLv3.
WEB_BASE="https://scummvm.kuendig.io"

# Official ScummVM demo media for Putt-Putt Goes to the Moon (DOS).
DEMO_URL="https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip"
DEMO_ID="puttmoon-dos-demo-us"

# Upstream helper that turns a directory tree into the index.json manifests
# the Emscripten HTTP backend (backends/fs/emscripten/http-fs.cpp) expects.
INDEX_TOOL_URL="https://raw.githubusercontent.com/scummvm/scummvm/master/dists/emscripten/build-make_http_index.py"

FILES=(
  # url                                   destination (relative to vendor/)
  "$WEB_BASE/scummvm.js|scummvm/scummvm.js"
  "$WEB_BASE/scummvm.html|scummvm/scummvm.html"
  "$WEB_BASE/scummvm.wasm|scummvm/scummvm.wasm"
  "$WEB_BASE/data/access.dat|scummvm/data/access.dat"
  "$WEB_BASE/data/encoding.dat|scummvm/data/encoding.dat"
  "$WEB_BASE/data/fonts-imgui.dat|scummvm/data/fonts-imgui.dat"
  "$WEB_BASE/data/gui-icons.dat|scummvm/data/gui-icons.dat"
  "$WEB_BASE/data/shaders.dat|scummvm/data/shaders.dat"
  "$WEB_BASE/data/scummmodern.zip|scummvm/data/scummmodern.zip"
  "$WEB_BASE/logo.svg|scummvm/logo.svg"
  "$WEB_BASE/data/plugins/libscumm.so|scummvm/data/plugins/libscumm.so"
  "$DEMO_URL|demos/$DEMO_ID.zip"
)

sha256() { sha256sum "$1" | awk '{print $1}'; }

wanted_sum() {
  # pinned checksum for a vendor-relative path, empty if unknown
  local rel="$1"
  [ -f "$SUMS" ] || return 0
  awk -v p="$rel" '$2 == p {print $1; exit}' "$SUMS"
}

fetch() {
  local url="$1" rel="$2" dest="$VENDOR/$2" have want tmp
  mkdir -p "$(dirname "$dest")"
  want="$(wanted_sum "$rel")"
  if [ -f "$dest" ] && [ -n "$want" ] && [ "$FORCE" != "--force" ]; then
    have="$(sha256 "$dest")"
    if [ "$have" = "$want" ]; then
      echo "ok       $rel (cached)"
      return 0
    fi
    echo "re-get   $rel (checksum mismatch)"
  fi
  echo "download $rel <- $url"
  tmp="$dest.part"
  curl -fsSL --retry 3 -o "$tmp" "$url"
  mv "$tmp" "$dest"
  have="$(sha256 "$dest")"
  if [ -n "$want" ] && [ "$have" != "$want" ]; then
    echo "ERROR: checksum mismatch for $rel" >&2
    echo "  want $want" >&2
    echo "  got  $have" >&2
    exit 1
  fi
  printf '%s  %s\n' "$have" "$rel"
}

echo "== fetching ScummVM web bundle + demo media into $VENDOR"
DISK_FREE_KB=$(df --output=avail -k "$VENDOR" | tail -1)
if [ "$DISK_FREE_KB" -lt $((4 * 1024 * 1024)) ]; then
  echo "ERROR: less than 4 GB free on $VENDOR" >&2
  exit 1
fi

NEW_SUMS="$(mktemp)"
for entry in "${FILES[@]}"; do
  url="${entry%%|*}"
  rel="${entry##*|}"
  fetch "$url" "$rel" | grep -E '^[0-9a-f]{64}  ' >>"$NEW_SUMS" || true
done

# ---------------------------------------------------------------------------
# Unpack the demo into data/games/<id>/ and refresh the HTTP index manifests.
# ---------------------------------------------------------------------------
GAME_DIR="$VENDOR/scummvm/data/games/$DEMO_ID"
if [ ! -d "$GAME_DIR" ] || [ -z "$(ls -A "$GAME_DIR" 2>/dev/null || true)" ]; then
  echo "== unpacking demo into $GAME_DIR"
  rm -rf "$GAME_DIR"
  mkdir -p "$GAME_DIR"
  python3 - "$VENDOR/demos/$DEMO_ID.zip" "$GAME_DIR" <<'PY'
import sys, zipfile, os
src, dst = sys.argv[1], sys.argv[2]
os.makedirs(dst, exist_ok=True)
def sanitise(name):
    return os.path.normpath(name).replace(os.sep, "/")
with zipfile.ZipFile(src) as z:
    roots = {n.split('/')[0] for n in z.namelist() if n and not n.endswith('/')}
    single = len(roots) == 1 and all(n.split('/')[0] == next(iter(roots)) for n in z.namelist() if n and not n.endswith('/'))
    top = next(iter(roots)) if single else None
    for info in z.infolist():
        name = sanitise(info.filename)
        if not name or name.startswith('__MACOSX') or info.is_dir():
            continue
        if top and (name == top or name.startswith(top + '/')):
            name = name[len(top) + 1:]
        if not name or name.startswith('..'):
            continue
        out = os.path.join(dst, name)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with z.open(info) as fsrc, open(out, 'wb') as fdst:
            fdst.write(fsrc.read())
PY
fi

# Demo media may be > 5 MB in total but the whole game dir stays < 5 MB, so it
# is fine to keep it under vendor/ (gitignored) alongside the runtime.
if [ ! -f "$SPIKE_DIR/build-make_http_index.py" ]; then
  echo "== fetching upstream index generator"
  curl -fsSL --retry 3 -o "$SPIKE_DIR/build-make_http_index.py" "$INDEX_TOOL_URL"
fi
echo "== regenerating index.json manifests"
python3 "$SPIKE_DIR/build-make_http_index.py" "$VENDOR/scummvm/data" >/dev/null
# ScummVM's HTTP backend looks up a directory's children in <dir>/index.json.
python3 "$SPIKE_DIR/build-make_http_index.py" "$GAME_DIR" >/dev/null

# ---------------------------------------------------------------------------
# Checksum file: write the pinned list when absent (first run) or on --force.
# ---------------------------------------------------------------------------
if [ -s "$NEW_SUMS" ] && { [ ! -f "$SUMS" ] || [ "$FORCE" = "--force" ]; }; then
  {
    echo "# sha256 of every file fetch.sh downloads into vendor/ (paths relative to vendor/)."
    echo "# Regenerate with: ./spikes/scummvm/fetch.sh --force"
    sort -k2 "$NEW_SUMS"
  } >"$SUMS"
  echo "== wrote pinned checksums to $SUMS"
fi
rm -f "$NEW_SUMS"

# Re-derive the spike page from the freshly downloaded pristine shell.
if [ -f "$VENDOR/scummvm/scummvm.html" ]; then
  python3 "$SPIKE_DIR/make-index-html.py"
fi

echo "== done"
du -sh "$VENDOR/scummvm" "$GAME_DIR" 2>/dev/null || true

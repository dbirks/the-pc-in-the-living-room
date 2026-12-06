#!/usr/bin/env bash
# Mirror the v86 project's Windows 98 SE demo guest (300 MiB FAT32 hdd image, published
# as 256 KiB "partfile" chunks) + its ready state image into ~/retro-media/v86-win98/
# so the spike can boot Win98 fully from local files.
#
# Upstream: https://copy.sh/v86/?profile=windows98  (image author: copy.sh / v86 repo,
# see docs/windows-9x.md "ready converted HD images" https://github.com/copy/v86/discussions/1553)
# Partfile URL scheme (src/buffer.js AsyncXHRPartfileBuffer):
#   <basename><offset>-<offset+chunk><ext>   e.g. https://i.copy.sh/windows98/0-262144.img
set -euo pipefail

DIR="${V86_W98_DIR:-$HOME/retro-media/v86-win98}"
BASE="https://i.copy.sh/windows98"
STATE_URL="https://i.copy.sh/windows98_state-v2.bin.zst"
SIZE=$((300 * 1024 * 1024))
CHUNK=262144
PAR=${PAR:-8}

mkdir -p "$DIR/parts"

if [[ ! -s "$DIR/state.bin.zst" ]]; then
  echo "fetch state image"
  curl -fsSL --retry 3 -o "$DIR/state.bin.zst" "$STATE_URL"
fi

if [[ ! -s "$DIR/.parts-done" ]]; then
  seq 0 "$CHUNK" $((SIZE - CHUNK)) > "$DIR/offsets.txt"
  wc -l < "$DIR/offsets.txt"
  # xargs worker: one curl per chunk, skip existing
  cat > "$DIR/getpart.sh" <<'WORKER'
#!/usr/bin/env bash
off="$1"
dir="$2"
end=$(( off + 262144 ))
f="$dir/parts/$off-$end.img"
if [[ -s "$f" ]]; then exit 0; fi
curl -fsSL --retry 5 --retry-delay 1 -o "$f" "$3/$off-$end.img" || { rm -f "$f"; exit 1; }
WORKER
  chmod +x "$DIR/getpart.sh"
  xargs -a "$DIR/offsets.txt" -P "$PAR" -I{} "$DIR/getpart.sh" {} "$DIR" "$BASE"
  touch "$DIR/.parts-done"
fi

n=$(ls "$DIR/parts" | wc -l)
bytes=$(du -sb "$DIR/parts" | cut -f1)
echo "parts=$n bytes=$bytes (expected 1200 / $SIZE)"
[[ "$bytes" == "$SIZE" ]] || { echo "SIZE MISMATCH"; exit 1; }
# Optional flat concatenated image (FLAT=1); the parts form is what v86 streams.
if [[ "${FLAT:-0}" == 1 && ! -s "$DIR/windows98.img" ]]; then
  echo "building flat windows98.img"
  : > "$DIR/windows98.img"
  while read -r off; do
    cat "$DIR/parts/$off-$(( off + CHUNK )).img" >> "$DIR/windows98.img"
  done < "$DIR/offsets.txt"
fi
if [[ "${FLAT:-0}" == 1 ]]; then
  sha256sum "$DIR/windows98.img" "$DIR/state.bin.zst" | tee "$DIR/.sha256"
else
  sha256sum "$DIR/state.bin.zst" | tee "$DIR/.sha256"
  find "$DIR/parts" -name '*.img' | sort | xargs sha256sum | sha256sum | sed 's|-|<parts-tree>|' | tee -a "$DIR/.sha256"
fi
df -h "$HOME" | tail -1
echo FETCH_OK

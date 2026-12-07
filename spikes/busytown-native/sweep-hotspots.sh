#!/bin/bash
# sweep-hotspots.sh — native DOSBox Staging, one FRESH BOOT per map hotspot.
#
# Why fresh boots: inside a location the only way back is that location's own
# EXIT sign, and missing it costs a minute of guessing; a fresh boot costs 90 s
# and is deterministic. The game sits on its title card until something is
# clicked (measured: 0.00 % of the picture changes over 3 s at t=60 s and t=95 s),
# so every run starts with one click on the SKY at (320,20) to get to the town
# map, and only then aims at the hotspot.
#
#   ./sweep-hotspots.sh --label sweepA --points "300,297:450,300:487,215:250,390"
#
# A hotspot that opens paints a different screen: the town map is
# `mean ~150, green ~63, warm-yellow ~18` and a location is a different
# fingerprint, so "opened" is a fingerprint test, not a feeling.
set -u
SB="$HOME/.cache/rl-work/busytown-native"
SPIKE="$HOME/dev/the-pc-in-the-living-room/spikes/busytown-native"
DOSBOX=( "$SB"/dosbox-staging-*/dosbox )
CONF="$SB/work/conf/game.conf"
LABEL=sweep; POINTS="300,297:450,300:487,215:250,390"; DISPLAY_NO=${DISPLAY_NO:-97}
GAINX=1; GAINY=2
while [ $# -gt 0 ]; do
  case "$1" in
    --label) LABEL=$2; shift 2;;
    --points) POINTS=$2; shift 2;;
    --conf) CONF=$2; shift 2;;
    --display) DISPLAY_NO=$2; shift 2;;
    *) echo "unknown arg $1" >&2; exit 2;;
  esac
done
OUT="$SB/work/$LABEL"; mkdir -p "$OUT/shots"; LOG="$OUT/sweep.log"
export DISPLAY=:$DISPLAY_NO
note() { echo "$@" | tee -a "$LOG"; }

Xvfb ":$DISPLAY_NO" -screen 0 1280x1024x24 -nolisten tcp >"$OUT/xvfb.log" 2>&1 &
XVFB=$!; sleep 2
FP() { node "$SPIKE/measure.mjs" fp "$1" | tee -a "$LOG"; }
home() { xdotool mousemove_relative -- -4000 -4000; sleep 0.4; }
TO()   { xdotool mousemove_relative -- $((${1}*GAINX)) $((${2}*GAINY)); sleep 0.7; }
TAP()  { xdotool mousedown 1; sleep 0.45; xdotool mouseup 1; sleep 0.6; }

IFS=':' read -ra PT <<< "$POINTS"
for p in "${PT[@]}"; do
  x=${p%,*}; y=${p#*,}
  tag="${x}-${y}"
  note "=== fresh boot, hotspot ($x,$y)"
  env HOME="$SB/work/home" "${DOSBOX[@]}" --conf "$CONF" < /dev/null >"$OUT/dosbox-$tag.out" 2>&1 &
  DB=$!
  sleep 62
  WID=$(xdotool search --class -n dosbox | head -1)
  [ -z "$WID" ] && { note "no window"; kill $DB; break; }
  xdotool windowfocus "$WID" 2>/dev/null
  home; TO 320 20; TAP                     # the title card yields to one click
  sleep 12
  import -window "$WID" "$OUT/shots/$tag-map.png"
  fp=$(node "$SPIKE/measure.mjs" fp "$OUT/shots/$tag-map.png" | sed -n 's/.*"mean":\([0-9.]*\).*"green":\([0-9.]*\).*"warmYellow":\([0-9.]*\).*/\1 \2 \3/p')
  note "after the card: mean/green/yellow = $fp"
  if ! node -e 'const [m,g,w]=process.argv.slice(1).map(Number);process.exit(w>15&&w<30&&g>60?0:1)' $fp; then
    note "not the town map; skipping $tag"; kill $DB 2>/dev/null; sleep 2; continue
  fi
  import -window "$WID" "$OUT/shots/$tag-idle-a.png"; sleep 3
  import -window "$WID" "$OUT/shots/$tag-idle-b.png"
  node "$SPIKE/measure.mjs" diff "$OUT/shots/$tag-idle-a.png" "$OUT/shots/$tag-idle-b.png" | tee -a "$LOG"
  home; TO "$x" "$y"; TAP
  sleep 3; import -window "$WID" "$OUT/shots/$tag-open3.png"
  sleep 5; import -window "$WID" "$OUT/shots/$tag-open8.png"
  node "$SPIKE/measure.mjs" diff "$OUT/shots/$tag-map.png" "$OUT/shots/$tag-open3.png" | tee -a "$LOG"
  node "$SPIKE/measure.mjs" diff "$OUT/shots/$tag-map.png" "$OUT/shots/$tag-open8.png" | tee -a "$LOG"
  node "$SPIKE/hot.mjs" "$OUT/shots/$tag-map.png" "$OUT/shots/$tag-open3.png" "$OUT/shots/$tag-hot3.png" | tee -a "$LOG"
  FP "$OUT/shots/$tag-open8.png"
  kill $DB 2>/dev/null; sleep 2
done
kill $XVFB 2>/dev/null
note "done $LABEL"

#!/bin/bash
# native-run.sh — run a guest in a NATIVE, unprivileged DOSBox Staging under Xvfb
# and drive its mouse with xdotool, so the js-dos readings can be told apart from
# "Busytown does not do that in a DOSBox at all". See README.md.
#
#   ./native-run.sh --label game1 --conf work/conf/game.conf --phase game --boot-ms 60
#
# Every window grab is `import -window <id>` on the Xvfb display: the whole guest
# picture at its own resolution (640x480 for mode 12h), so no DOM scaling is in
# the numbers — the same claim `ci.screenshot()` gives on the js-dos side.
#
# Measuring rules honoured: Xvfb and DOSBox are started in the background with
# their PIDs kept in $OUT and stopped with `kill $pid`; no pattern-kill anywhere.
set -u
SB="$HOME/.cache/rl-work/busytown-native"
SPIKE="$HOME/dev/the-pc-in-the-living-room/spikes/busytown-native"
DOSBOX=( "$SB"/dosbox-staging-*/dosbox )
LABEL=native; CONF=""; PHASE=game; BOOT_MS=60000; DISPLAY_NO=${DISPLAY_NO:-97}
# The three map hotspots busytown-x aimed at, in guest pixels of the 640x480
# picture: Bruno's Deli (0.695,0.635), Fire Station (0.765,0.42), tower (0.36,0.38).
TAPS=${TAPS:-445,305:489,202:230,182}
# Measured gain, native DOSBox Staging 0.83.1 in guest mode 12h (see README):
# one xdotool relative unit = 1.0 guest pixel in X and 0.5 in Y, so aiming at a
# picture pixel needs (x, 2y) relative units. Calibrated with our own
# m33tst.com, which reports the driver's own position after a known move.
GAINX=${GAINX:-1}
GAINY=${GAINY:-2}
OUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --label) LABEL=$2; shift 2;;
    --conf) CONF=$2; shift 2;;
    --phase) PHASE=$2; shift 2;;
    --boot-ms) BOOT_MS=$2; shift 2;;
    --display) DISPLAY_NO=$2; shift 2;;
    --gainx) GAINX=$2; shift 2;;
    --gainy) GAINY=$2; shift 2;;
    --taps) TAPS=$2; shift 2;;
    --out) OUT=$2; shift 2;;
    *) echo "unknown arg $1" >&2; exit 2;;
  esac
done
OUT=${OUT:-$SB/work/$LABEL}
mkdir -p "$OUT/shots"
LOG="$OUT/run.log"
export DISPLAY=:$DISPLAY_NO
M="timeout 10"

note() { echo "$@" | tee -a "$LOG"; }
grab() { $M import -window "$WID" "$1" 2>>"$LOG"; }
fp()   { node "$SPIKE/measure.mjs" fp "$1" | tee -a "$LOG"; }
diff() { $M_="${1:-}"; shift; node "$SPIKE/measure.mjs" diff "$@" | tee -a "$LOG"; }
home() { xdotool mousemove_relative -- -4000 -4000; sleep 0.4; }
to()   { xdotool mousemove_relative -- $((${1}*GAINX)) $((${2}*GAINY)); sleep 0.6; }
tap()  { xdotool mousedown 1; sleep 0.45; xdotool mouseup 1; sleep 0.6; }

note "== $LABEL phase=$PHASE conf=$CONF gainx=$GAINX gainy=$GAINY $(date -Is)"
Xvfb ":$DISPLAY_NO" -screen 0 1280x1024x24 -nolisten tcp >"$OUT/xvfb.log" 2>&1 &
XVFB=$!; note "xvfb pid=$XVFB"; sleep 2
HOME="$SB/work/home" "${DOSBOX[@]}" --conf "$CONF" < /dev/null >"$OUT/dosbox.out" 2>&1 &
DB=$!; note "dosbox pid=$DB"
sleep 10
WID=$(xdotool search --class -n dosbox | head -1)
note "window=$WID $([ -n "$WID" ] && xdotool getwindowname "$WID")"
if [ -z "$WID" ]; then note "NO WINDOW"; tail -20 "$OUT/dosbox.out" | tee -a "$LOG"; kill $XVFB 2>/dev/null; exit 1; fi
xdotool windowfocus "$WID" 2>/dev/null
sleep $((BOOT_MS/1000))
grab "$OUT/shots/00-boot.png"; fp "$OUT/shots/00-boot.png"

# The title card is on screen for minutes in a native Staging (it does not
# animate and does not self-advance: measured 0.00 % change over 3 s at t=60 s
# and t=95 s); what ends it is a click. So click once and wait for the map, which
# the fingerprints tell apart: card mean ~196 / yellow ~78 %, map mean ~150 /
# green ~63 % / blue ~48 % / yellow ~18 %.
if [ "$PHASE" = game ] || [ "$PHASE" = map ]; then
  for i in 1 2 3 4 5 6; do
    read -r mn gn yl < <(node "$SPIKE/measure.mjs" fp "$OUT/shots/00-boot.png" | sed -n 's/.*"mean":\([0-9.]*\).*"green":\([0-9.]*\).*"warmYellow":\([0-9.]*\).*/\1 \2 \3/p')
    # the town map: warm-yellow 15-30 % AND green >60 % (title card ~78 % yellow,
    # an in-game location ~11 % yellow and ~69 % green, the Paramount splash 0 %)
    if node -e 'const y=Number(process.argv[1]),g=Number(process.argv[2]);process.exit(y>15&&y<30&&g>60?0:1)' "$yl" "$gn"; then
      note "on the town map (mean $mn, green $gn, warm-yellow $yl %) after $i round(s)"; break
    fi
    note "not the map (mean $mn, green $gn, warm-yellow $yl %); one click on the SKY to get past the title card without opening a location"
    home; to 320 20; tap
    sleep 10; grab "$OUT/shots/00-boot.png"; fp "$OUT/shots/00-boot.png"
  done
fi

# the idle control: the town map has a moving helicopter, so every number below
# is read against this window
grab "$OUT/shots/10-idle-a.png"; sleep 3; grab "$OUT/shots/11-idle-b.png"
node "$SPIKE/measure.mjs" diff "$OUT/shots/10-idle-a.png" "$OUT/shots/11-idle-b.png" | tee -a "$LOG"

if [ "$PHASE" = game ]; then
  note "--- move alone: does a pointer get painted?"
  grab "$OUT/shots/20-before-move.png"
  home; to 445 305
  grab "$OUT/shots/21-after-move.png"
  node "$SPIKE/measure.mjs" diff "$OUT/shots/20-before-move.png" "$OUT/shots/21-after-move.png" | tee -a "$LOG"
  node "$SPIKE/measure.mjs" diff "$OUT/shots/20-before-move.png" "$OUT/shots/21-after-move.png" --box 385,245,120,120 | tee -a "$LOG"
  note "--- taps"
  IFS=':' read -ra TP <<< "$TAPS"
  n=30
  for t in "${TP[@]}"; do
    x=${t%,*}; y=${t#*,}
    grab "$OUT/shots/${n}a-${x}-${y}-before.png"
    home; to "$x" "$y"; tap
    sleep 3; grab "$OUT/shots/${n}b-${x}-${y}-3s.png"
    sleep 5; grab "$OUT/shots/${n}c-${x}-${y}-8s.png"
    node "$SPIKE/measure.mjs" diff "$OUT/shots/${n}a-${x}-${y}-before.png" "$OUT/shots/${n}b-${x}-${y}-3s.png" | tee -a "$LOG"
    node "$SPIKE/measure.mjs" diff "$OUT/shots/${n}a-${x}-${y}-before.png" "$OUT/shots/${n}c-${x}-${y}-8s.png" | tee -a "$LOG"
    fp "$OUT/shots/${n}c-${x}-${y}-8s.png"
    n=$((n+1))
  done
fi
if [ "$PHASE" = map ]; then
  # Hover-then-tap each hotspot, with the location's own exit between taps. This
  # is the shape of the js-dos measurement in spikes/busytown-x, step 2: three
  # aimed taps, each against an idle control, each checked for the one thing that
  # proves a click landed — the screen changing to a location and back.
  note "--- hover: does a pointer get painted at the aim?"
  IFS=':' read -ra TP <<< "$TAPS"
  n=60
  for t in "${TP[@]}"; do
    x=${t%,*}; y=${t#*,}
    grab "$OUT/shots/${n}h-${x}-${y}-before.png"
    home; to "$x" "$y"; sleep 1
    grab "$OUT/shots/${n}h-${x}-${y}-hover.png"
    node "$SPIKE/measure.mjs" diff "$OUT/shots/${n}h-${x}-${y}-before.png" "$OUT/shots/${n}h-${x}-${y}-hover.png" | tee -a "$LOG"
    node "$SPIKE/hot.mjs" "$OUT/shots/${n}h-${x}-${y}-before.png" "$OUT/shots/${n}h-${x}-${y}-hover.png" "$OUT/shots/${n}h-${x}-${y}-hot.png" | tee -a "$LOG"
    node "$SPIKE/hot-boxes.mjs" "$OUT/shots/${n}h-${x}-${y}-hot.png" | tee -a "$LOG"
    n=$((n+1))
  done
  note "--- taps"
  n=70
  for t in "${TP[@]}"; do
    x=${t%,*}; y=${t#*,}
    grab "$OUT/shots/${n}a-${x}-${y}-before.png"
    home; to "$x" "$y"; tap
    sleep 3; grab "$OUT/shots/${n}b-${x}-${y}-3s.png"
    node "$SPIKE/measure.mjs" diff "$OUT/shots/${n}a-${x}-${y}-before.png" "$OUT/shots/${n}b-${x}-${y}-3s.png" | tee -a "$LOG"
    node "$SPIKE/measure.mjs" fp "$OUT/shots/${n}b-${x}-${y}-3s.png" | tee -a "$LOG"
    node "$SPIKE/hot.mjs" "$OUT/shots/${n}a-${x}-${y}-before.png" "$OUT/shots/${n}b-${x}-${y}-3s.png" "$OUT/shots/${n}b-${x}-${y}-hot.png" | tee -a "$LOG"
    note "    back to the map through the picture's own EXIT"
    home; to 541 408; tap; sleep 4
    grab "$OUT/shots/${n}c-${x}-${y}-after-exit.png"
    node "$SPIKE/measure.mjs" fp "$OUT/shots/${n}c-${x}-${y}-after-exit.png" | tee -a "$LOG"
    n=$((n+1))
  done
fi
if [ "$PHASE" = control ]; then
  note "--- control: two aimed taps, read the fixture's own PRESS block"
  n=40
  for t in "${TAPS@Q}"; do :; done
  IFS=':' read -ra TP <<< "$TAPS"
  for t in "${TP[@]}"; do
    x=${t%,*}; y=${t#*,}
    home; to "$x" "$y"; tap
    grab "$OUT/shots/${n}-${x}-${y}-press.png"
    node "$SPIKE/block.mjs" "$OUT/shots/${n}-${x}-${y}-press.png" --color red | tee -a "$LOG"
    node "$SPIKE/block.mjs" "$OUT/shots/${n}-${x}-${y}-press.png" --color yellow | tee -a "$LOG"
    n=$((n+1))
  done
fi
note "--- guest stdout tail"
tail -12 "$OUT/dosbox.out" | tee -a "$LOG"
kill $DB 2>/dev/null; kill $XVFB 2>/dev/null; sleep 1
note "done label=$LABEL out=$OUT"

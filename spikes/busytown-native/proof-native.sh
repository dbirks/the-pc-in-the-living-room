#!/bin/bash
# proof-native.sh — the one native measurement the whole differential turns on:
# on the settled town map, does an aimed click OPEN a location, and does the
# location's own EXIT bring the map back? A round trip is the only reading that
# cannot be an animation: the map's animated parts (helicopter, patrol car,
# clouds) move 0.3-3 % of the picture and never change its fingerprint, while a
# location changes it completely (map mean ~150 / warm-yellow ~18 %, the doctor's
# office mean ~135 / warm-yellow ~11 %).
#
#   ./proof-native.sh --label proofA --point 320,240
set -u
SB="$HOME/.cache/rl-work/busytown-native"
SPIKE="$HOME/dev/the-pc-in-the-living-room/spikes/busytown-native"
DOSBOX=( "$SB"/dosbox-staging-*/dosbox )
CONF="$SB/work/conf/game.conf"; LABEL=proof; POINT="320,240"; DISPLAY_NO=${DISPLAY_NO:-97}
EXIT_POINT="541,408"; GAINX=1; GAINY=2
while [ $# -gt 0 ]; do case "$1" in
  --label) LABEL=$2; shift 2;; --point) POINT=$2; shift 2;; --exit) EXIT_POINT=$2; shift 2;;
  --conf) CONF=$2; shift 2;; --display) DISPLAY_NO=$2; shift 2;; *) echo "bad arg $1" >&2; exit 2;; esac; done
OUT="$SB/work/$LABEL"; mkdir -p "$OUT/shots"; LOG="$OUT/proof.log"
export DISPLAY=:$DISPLAY_NO
note() { echo "$@" | tee -a "$LOG"; }
FP() { node "$SPIKE/measure.mjs" fp "$1" | tee -a "$LOG"; }
DIFF() { node "$SPIKE/measure.mjs" diff "$1" "$2" | tee -a "$LOG"; }
ISMAP() {   # the town map: warm-yellow 15-30 % AND green >60 % (a location is
            # ~11 % yellow, the title card ~78 %, a black screen 0 %)
  node "$SPIKE/measure.mjs" fp "$1" > "$OUT/fp-tmp.json"
  node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(d.warmYellow>15&&d.warmYellow<30&&d.green>60?0:1)' "$OUT/fp-tmp.json"
}
GO() { xdotool mousemove_relative -- $((${1}*GAINX)) $((${2}*GAINY)); sleep 0.7; }
TAP() { xdotool mousedown 1; sleep 0.45; xdotool mouseup 1; sleep 0.7; }
X=${POINT%,*}; Y=${POINT#*,}; EX=${EXIT_POINT%,*}; EY=${EXIT_POINT#*,}
note "== $LABEL native proof, click at picture ($X,$Y), exit at ($EX,$EY)"
Xvfb ":$DISPLAY_NO" -screen 0 1280x1024x24 -nolisten tcp >"$OUT/xvfb.log" 2>&1 & XVFB=$!; sleep 2
env HOME="$SB/work/home" "${DOSBOX[@]}" --conf "$CONF" < /dev/null >"$OUT/dosbox.out" 2>&1 & DB=$!
sleep 75
WID=$(xdotool search --class -n dosbox | head -1); note "window=$WID"
xdotool windowfocus "$WID" 2>/dev/null
# the title card lets go on its own within ~90 s; do not credit a click for it
import -window "$WID" "$OUT/shots/00.png"; FP "$OUT/shots/00.png"
for i in 1 2 3; do
  ISMAP "$OUT/shots/00.png" && { note "on the town map"; break; }
  note "waiting out the title card ($i)"
  xdotool mousemove_relative -- -4000 -4000; sleep 0.4; GO 320 20; TAP; sleep 12
  import -window "$WID" "$OUT/shots/00.png"; FP "$OUT/shots/00.png"
done
ISMAP "$OUT/shots/00.png" || { note "never reached the map; giving up"; kill $DB $XVFB; exit 1; }
import -window "$WID" "$OUT/shots/10-idle-a.png"; sleep 3
import -window "$WID" "$OUT/shots/11-idle-b.png"; DIFF "$OUT/shots/10-idle-a.png" "$OUT/shots/11-idle-b.png"
xdotool mousemove_relative -- -4000 -4000; sleep 0.4; GO "$X" "$Y"; TAP
sleep 4; import -window "$WID" "$OUT/shots/20-opened4s.png"
sleep 5; import -window "$WID" "$OUT/shots/21-opened9s.png"
DIFF "$OUT/shots/00.png" "$OUT/shots/20-opened4s.png"; DIFF "$OUT/shots/00.png" "$OUT/shots/21-opened9s.png"
FP "$OUT/shots/21-opened9s.png"
if ISMAP "$OUT/shots/21-opened9s.png"; then note "NOT opened: still the town map at 9 s"; else
  note "OPENED: the picture is no longer the town map"
  xdotool mousemove_relative -- -4000 -4000; sleep 0.4; GO "$EX" "$EY"; TAP; sleep 5
  import -window "$WID" "$OUT/shots/30-after-exit.png"; FP "$OUT/shots/30-after-exit.png"
  ISMAP "$OUT/shots/30-after-exit.png" && note "ROUND TRIP: the town map is back" || note "exit tap did not bring the map back"
fi
kill $DB 2>/dev/null; kill $XVFB 2>/dev/null; note "done $LABEL"

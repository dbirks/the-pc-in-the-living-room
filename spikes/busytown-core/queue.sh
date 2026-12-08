#!/usr/bin/env bash
# queue.sh — the four game-side runs this spike needs, in order, one browser at a
# time (shared box).  Each writes its own log and its own JSON report.
#   142  the ADR 0018 relative wire at the centre, again, + the EXIT sign (reproduction)
#   143  the shipped absolute path at the centre on the same backend (in-session
#        negative baseline; busytown-x §2 measured this flat)
#   144  the button and nothing else (attribution: is it the mickeys or any press?)
#   145  the same relative wire on backend dosbox (if it works there too, the
#        recipe needs no backend switch, only pointerForward)
set -u
cd /home/david/dev/the-pc-in-the-living-room
R=~/.cache/rl-work/busytown-core
ulimit -c 0
run() { # shot phase backend extra…
  local shot=$1 phase=$2 backend=$3; shift 3
  echo "=== $(date -u +%H:%M:%S) run $shot $phase $backend $*"
  node spikes/busytown-core/run.mjs --port 8763 --phase "$phase" --bundle game \
    --backend "$backend" --shape 0018 --px 640,480 --sx 1 --sy 0.5 --chunk 120 \
    --shot "$shot" --boot-ms 30000 --taps 0.5:0.5 "$@" \
    > "$R/logs/run-$shot.log" 2>&1
  echo "=== $shot exit $?"
}
run 142 rel dosboxX --then 0.86:0.90
run 143 abs dosboxX
run 144 press dosboxX
run 145 rel dosbox --then 0.86:0.90
echo "=== queue done $(date -u +%H:%M:%S)"

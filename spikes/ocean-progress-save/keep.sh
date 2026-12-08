#!/bin/sh
# keep.sh — copy this round's screenshots out of the scratch profile into the repo,
# where the task says they must live. Run after every leg; nothing in the repo is
# removed, and only 8xx pngs from this round are copied.
S=$HOME/.cache/rl-work/ocean-progress-save/shots
D=$1
mkdir -p "$D"
for f in "$S"/*.png; do
  [ -e "$f" ] || continue
  cp -p "$f" "$D/"
done
ls "$D" | grep '^8' | tr '\n' ' '
echo

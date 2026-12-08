#!/bin/sh
# inbox.sh — append JSONL commands to the drive.mjs inbox. Args, or stdin lines.
#   ./inbox.sh '{"cmd":"shot","name":"800-x"}' '{"cmd":"wait","ms":5000}'
#   ./seq-play.sh | ./inbox.sh
C=$HOME/.cache/rl-work/ocean-progress-save/${RLCMD:-cmd}
mkdir -p "$C"
if [ "$#" -gt 0 ]; then
  for line in "$@"; do printf '%s\n' "$line" >> "$C/inbox.jsonl"; done
else
  while IFS= read -r line; do [ -n "$line" ] && printf '%s\n' "$line" >> "$C/inbox.jsonl"; done
fi
echo "inbox now $(wc -l < "$C/inbox.jsonl") lines"

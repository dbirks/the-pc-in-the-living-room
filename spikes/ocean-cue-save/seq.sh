#!/bin/sh
# seq.sh <leg-prefix> — the whole cue-launch path in one inbox append:
# watch, one Enter (no Error-26 on this disc), the bus, the licence, SAVE, LOAD, Home.
P=$1
C=$HOME/.cache/rl-work/ocean-cue-save/cmd
{
printf '%s\n' \
 "{\"cmd\":\"wait\",\"ms\":110000}" \
 "{\"cmd\":\"shot\",\"name\":\"7$P-boot\",\"desc\":\"cold launch, 110 s after Keep going\"}" \
 "{\"cmd\":\"key\",\"k\":\"Enter\"}" \
 "{\"cmd\":\"wait\",\"ms\":30000}" \
 "{\"cmd\":\"shot\",\"name\":\"7$P-hub\",\"desc\":\"30 s after Enter 1\"}" \
 "{\"cmd\":\"changed\",\"a\":\"7$P-boot\",\"b\":\"7$P-hub\"}" \
 "{\"cmd\":\"box\",\"name\":\"7$P-hub\",\"guest\":[640,480]}" \
 "{\"cmd\":\"click\",\"pos\":[269,225]}" \
 "{\"cmd\":\"wait\",\"ms\":25000}" \
 "{\"cmd\":\"shot\",\"name\":\"7$P-licence\",\"desc\":\"25 s after the bus click\"}" \
 "{\"cmd\":\"changed\",\"a\":\"7$P-hub\",\"b\":\"7$P-licence\"}" \
 "{\"cmd\":\"click\",\"pos\":[430,170]}" \
 "{\"cmd\":\"wait\",\"ms\":3000}" \
 "{\"cmd\":\"key\",\"k\":\"Backspace\"}" \
 "{\"cmd\":\"key\",\"k\":\"Backspace\"}" \
 "{\"cmd\":\"key\",\"k\":\"Backspace\"}" \
 "{\"cmd\":\"key\",\"k\":\"Backspace\"}" \
 "{\"cmd\":\"type\",\"text\":\"zoe\"}" \
 "{\"cmd\":\"wait\",\"ms\":3000}" \
 "{\"cmd\":\"key\",\"k\":\"Tab\"}" \
 "{\"cmd\":\"wait\",\"ms\":2000}" \
 "{\"cmd\":\"type\",\"text\":\"8\"}" \
 "{\"cmd\":\"wait\",\"ms\":4000}" \
 "{\"cmd\":\"shot\",\"name\":\"7$P-name-age\",\"desc\":\"NAME zoe, Tab, AGE 8\"}" \
 "{\"cmd\":\"changed\",\"a\":\"7$P-licence\",\"b\":\"7$P-name-age\"}" \
 "{\"cmd\":\"click\",\"pos\":[434,305]}" \
 "{\"cmd\":\"wait\",\"ms\":12000}" \
 "{\"cmd\":\"shot\",\"name\":\"7$P-face\",\"desc\":\"after Face\"}" \
 "{\"cmd\":\"changed\",\"a\":\"7$P-name-age\",\"b\":\"7$P-face\"}" \
 "{\"cmd\":\"click\",\"pos\":[434,376]}" \
 "{\"cmd\":\"wait\",\"ms\":25000}" \
 "{\"cmd\":\"shot\",\"name\":\"7$P-saved\",\"desc\":\"25 s after the game SAVE: the LOAD padlock?\"}" \
 "{\"cmd\":\"changed\",\"a\":\"7$P-face\",\"b\":\"7$P-saved\"}" \
 "{\"cmd\":\"click\",\"pos\":[368,371]}" \
 "{\"cmd\":\"wait\",\"ms\":20000}" \
 "{\"cmd\":\"shot\",\"name\":\"7$P-load\",\"desc\":\"after LOAD\"}" \
 "{\"cmd\":\"changed\",\"a\":\"7$P-saved\",\"b\":\"7$P-load\"}" \
 "{\"cmd\":\"home\"}" \
 "{\"cmd\":\"changes\",\"tag\":\"oc$P-post-save\"}" \
 "{\"cmd\":\"quit\"}"
} >> $C/inbox.jsonl
echo "queued leg $P"

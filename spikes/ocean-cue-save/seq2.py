#!/usr/bin/env python3
"""seq2.py <prefix> <extra.jsonl|-> — the cue-launch path with extra steps spliced in
before the Home, so a leg can press SAVE twice or open the EXIT card."""
import json, sys, os
P = sys.argv[1]
extra_path = sys.argv[2]
C = os.path.expanduser('$HOME/.cache/rl-work/ocean-cue-save/cmd').replace('$HOME', os.environ['HOME'])
def S(n, **kw):
    d = {"cmd": n}
    d.update(kw)
    return d
steps = [
    S("wait", ms=110000), S("shot", name=f"7{P}-boot", desc="cold launch, 110 s after Keep going"),
    S("key", k="Enter"), S("wait", ms=30000),
    S("shot", name=f"7{P}-hub", desc="30 s after Enter 1"),
    S("changed", a=f"7{P}-boot", b=f"7{P}-hub"),
    S("box", name=f"7{P}-hub", guest=[640, 480]),
    S("click", pos=[269, 225]), S("wait", ms=25000),
    S("shot", name=f"7{P}-licence", desc="25 s after the bus click: the diver's licence"),
    S("changed", a=f"7{P}-hub", b=f"7{P}-licence"),
    S("click", pos=[430, 170]), S("wait", ms=3000),
    S("key", k="Backspace"), S("key", k="Backspace"), S("key", k="Backspace"), S("key", k="Backspace"),
    S("type", text="zoe"), S("wait", ms=3000), S("key", k="Tab"), S("wait", ms=2000),
    S("type", text="8"), S("wait", ms=4000),
    S("shot", name=f"7{P}-name-age", desc="NAME zoe, Tab, AGE 8"),
    S("changed", a=f"7{P}-licence", b=f"7{P}-name-age"),
    S("click", pos=[434, 305]), S("wait", ms=12000),
    S("shot", name=f"7{P}-face", desc="after Face"),
    S("changed", a=f"7{P}-name-age", b=f"7{P}-face"),
    S("click", pos=[434, 376]), S("wait", ms=25000),
    S("shot", name=f"7{P}-saved", desc="25 s after the game SAVE"),
    S("changed", a=f"7{P}-face", b=f"7{P}-saved"),
]
if extra_path != '-':
    with open(extra_path) as fh:
        for line in fh:
            line = line.strip()
            if line:
                steps.append(json.loads(line))
steps += [
    S("click", pos=[368, 371]), S("wait", ms=20000),
    S("shot", name=f"7{P}-load", desc="after LOAD"),
    S("changed", a=f"7{P}-saved", b=f"7{P}-load"),
    S("home"), S("changes", tag=f"oc{P}-post-save"), S("quit"),
]
with open(os.path.join(C, 'inbox.jsonl'), 'a') as fh:
    for s in steps:
        fh.write(json.dumps(s) + '\n')
print("queued leg", P, "with", len(steps), "steps")

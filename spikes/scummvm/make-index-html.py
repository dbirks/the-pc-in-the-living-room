#!/usr/bin/env python3
"""Regenerate spikes/scummvm/index.html from the pristine shell in vendor/.

fetch.sh downloads the untouched shell to vendor/scummvm/scummvm.html; this
script applies exactly two local modifications:
  1. drop the third-party (Sentry) telemetry bootstrap
  2. inject the spike prelude: stdout/audio instrumentation + default
     ScummVM command line (URL fragment) that auto-launches the demo
"""
import pathlib
import re
import sys

spike = pathlib.Path(__file__).resolve().parent
src = spike.parent.parent / 'vendor' / 'scummvm' / 'scummvm.html'
if not src.exists():
    sys.exit(f'missing {src}; run ./spikes/scummvm/fetch.sh first')

html = src.read_text(encoding='utf-8')
prelude = (spike / 'prelude.js').read_text(encoding='utf-8')
header = (spike / 'page-header.html').read_text(encoding='utf-8')

out = re.sub(r'<script>window\.__SENTRY_CFG__.*?</head>', '</head>', html, flags=re.S)
if out == html:
    print('note: no Sentry bootstrap found in the downloaded shell')
marker = '<script async type="text/javascript" src="scummvm.js"></script>'
if marker not in out:
    sys.exit('unexpected shell: engine script tag not found; do not regenerate')
out = out.replace(marker, prelude.rstrip() + '\n\n  ' + marker)
out = header.rstrip() + '\n' + out
(spike / 'index.html').write_text(out, encoding='utf-8')
print(f'wrote {spike / "index.html"} ({len(out)} bytes)')

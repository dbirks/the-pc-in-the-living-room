#!/bin/sh
# One command to rebuild everything this spike boots:
#   ./make.sh [name]      (name = the bundle suffix, default "trace")
#
#   build.sh                    DOS sources → t21trc.com / tcdump.com
#   mk-ctree.mjs                the guest C: tree (OS + a real install's changes + tools)
#   mk-bundle.mjs (win31 spike) c-tree.zip + the disc → out/<name>.jsdos
#
# Every byte of that comes from files already on this box: no download. The bundle
# lands in ~/.cache/rl-work/solar-trace/out, never in the repository.
set -e
cd "$(dirname "$0")"
NAME=${1:-trace}
CACHE=${HOME}/.cache/rl-work/solar-trace
./build.sh
node mk-ctree.mjs
mkdir -p "$CACHE/out"
for spec in dos win; do
    node ../win31/mk-bundle.mjs "$CACHE/out/${NAME}-${spec}.jsdos" "spec-${spec}.json" | tail -3
done
ls -l "$CACHE/out/${NAME}-dos.jsdos" "$CACHE/out/${NAME}-win.jsdos"

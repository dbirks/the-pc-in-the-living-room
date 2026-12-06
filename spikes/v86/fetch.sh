#!/usr/bin/env bash
# Fetch v86 runtime artifacts + free guest images into vendor/v86/ (gitignored).
# Idempotent: skips files whose sha256 already matches.
# v86 version: release tag "latest" = commit 3d290f2f (published 2026-11-27), see ADR 0005.
set -euo pipefail
DIR="$(dirname "$0")/../../vendor/v86"
mkdir -p "$DIR"

# url sha256
cat > "$DIR/.expected-sha256" <<'EOF'
https://github.com/copy/v86/releases/download/latest/libv86.js 512855811e6888bc85dbd3d7a3b0b54f28232d9eb0ec7252bd9f01cc60691d04
https://github.com/copy/v86/releases/download/latest/libv86.mjs 65891be1bf55be4f6d77e29e0aedd3c661c723916063620b14432d321cbba1c9
https://github.com/copy/v86/releases/download/latest/v86.wasm 89743e8a7cceb91f8a702b0bd84b975711e7feacff7803f577cde3cb4087502a
https://raw.githubusercontent.com/copy/v86/3d290f2fcdde31e41a70374fc87fc6ba19bc6849/bios/seabios.bin 73e3f359102e3a9982c35fce98eb7cd08f18303ac7f1ba6ebfbe6cdc1c244d98
https://raw.githubusercontent.com/copy/v86/3d290f2fcdde31e41a70374fc87fc6ba19bc6849/bios/vgabios.bin a4bc0d80cc3ca028c73dafa8fee396b8d054ce87ebd8abfbd31b06b437607880
https://i.copy.sh/freedos722.img 8ecc7604d4c17c16e136d219a92e64747196d9ae044690e90be9ca0468b1ff12
EOF

while read -r url sha; do
    name="$(basename "$url")"
    if [[ -f "$DIR/$name" ]] && echo "$sha  $DIR/$name" | sha256sum --check --status 2>/dev/null; then
        echo "ok      $name"
        continue
    fi
    echo "fetch   $name <- $url"
    curl -fsSL --retry 3 -o "$DIR/$name" "$url"
    echo "$sha  $DIR/$name" | sha256sum --check
done < "$DIR/.expected-sha256"
echo "all artifacts present in $DIR"

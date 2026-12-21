#!/bin/sh
# Run before every release. The page's own version and version.json must match:
# when they differ, every open of the app loads the page twice.
cd "$(dirname "$0")/.." || exit 1
V=$(date -u +%Y%m%d%H%M%S)
sed -i "s/window\.STAKD_V = \"[0-9]*\"/window.STAKD_V = \"$V\"/" index.html
printf '{"v": "%s"}\n' "$V" > version.json
grep -c "STAKD_V = \"$V\"" index.html

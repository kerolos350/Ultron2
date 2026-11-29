#!/usr/bin/env bash
# Copy the current Ultron UI into the Rust build and re-apply the Tauri bridge.
#
# Run this after changing index.html, css/ or js/ in the JavaScript app so the
# Rust desktop/web build ships the same shell and all 89 feature modules.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="$ROOT/ultron-rust/ui"

if [ ! -f "$ROOT/index.html" ]; then
  echo "Run this from the Ultron repository (index.html not found at $ROOT)" >&2
  exit 1
fi

echo "Syncing $ROOT -> $DEST"
cp "$ROOT/index.html" "$DEST/index.html"
rm -rf "$DEST/css" "$DEST/js"
cp -r "$ROOT/css" "$DEST/css"
cp -r "$ROOT/js" "$DEST/js"
mkdir -p "$DEST/assets"
cp -r "$ROOT/assets/." "$DEST/assets/"

# The desktop window needs the Tauri adapter after the browser adapter; it is
# kept at ui/ (not ui/js/) so this sync never deletes it.
if ! grep -q 'tauri-adapter.js' "$DEST/index.html"; then
  sed -i 's#<script src="js/app/web-adapter.js"></script>#&\n  <script src="tauri-adapter.js"></script>#' "$DEST/index.html"
fi

echo "Done. Feature modules: $(find "$DEST/js/features" -name '*.js' | wc -l)"
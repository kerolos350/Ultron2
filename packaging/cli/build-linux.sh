#!/usr/bin/env bash
# Packages the standalone CLI for Linux: tar.xz, deb, rpm and AppImage.
#
# Environment:
#   ULTRON_BINARY    path to the compiled linux binary (required)
#   ULTRON_VERSION   package version (default: package.json)
#   ULTRON_OUT       output directory (default: release-cli)
#   NFPM             nfpm executable (default: nfpm)
#   APPIMAGETOOL     appimagetool AppImage (default: appimagetool)
#   ULTRON_SUFFIX    appended to every package filename (e.g. -rust)
#
# The deb/rpm use packaging/cli/nfpm.yaml; the AppImage is assembled from
# packaging/cli/{AppRun,ultron.desktop} and assets/Ultron.png.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
VERSION=${ULTRON_VERSION:-$(node -p "require('$ROOT/package.json').version")}
SUFFIX=${ULTRON_SUFFIX:-}
BINARY=${ULTRON_BINARY:-$ROOT/release-cli/ultron-linux-x64}
OUT=${ULTRON_OUT:-$ROOT/release-cli}
NFPM=${NFPM:-nfpm}
APPIMAGETOOL=${APPIMAGETOOL:-appimagetool}
ICON=$ROOT/assets/Ultron.png

if [ ! -f "$BINARY" ]; then
  echo "Missing CLI binary: $BINARY (run node tools/cli-build.js first)" >&2
  exit 1
fi
[ -x "$BINARY" ] || chmod +x "$BINARY"
mkdir -p "$OUT"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# ---------------------------------------------------------------- tar.xz
PKG=ultron-cli-$VERSION-linux-x64$SUFFIX
mkdir -p "$TMP/$PKG"
cp "$BINARY" "$TMP/$PKG/ultron"
cp "$HERE/README.md" "$TMP/$PKG/README.md"
chmod 0755 "$TMP/$PKG/ultron"
tar -C "$TMP" -cJf "$OUT/$PKG.tar.xz" "$PKG"
echo "  $OUT/$PKG.tar.xz"

# ---------------------------------------------------------------- deb / rpm
# nfpm does not expand paths from the environment, so render the template into
# the temporary directory with the concrete binary/version paths.
sed \
  -e "s|__VERSION__|$VERSION|g" \
  -e "s|__BINARY__|$BINARY|g" \
  -e "s|__README__|$HERE/README.md|g" \
  "$HERE/nfpm.yaml" > "$TMP/nfpm.yaml"

"$NFPM" package -f "$TMP/nfpm.yaml" -p deb -t "$OUT/ultron-cli_${VERSION}_amd64${SUFFIX}.deb"
echo "  $OUT/ultron-cli_${VERSION}_amd64${SUFFIX}.deb"

"$NFPM" package -f "$TMP/nfpm.yaml" -p rpm -t "$OUT/ultron-cli-${VERSION}.x86_64${SUFFIX}.rpm"
echo "  $OUT/ultron-cli-${VERSION}.x86_64${SUFFIX}.rpm"

# ---------------------------------------------------------------- AppImage
APPDIR=$TMP/Ultron-CLI.AppDir
mkdir -p "$APPDIR/usr/bin" "$APPDIR/usr/share/icons/hicolor/512x512/apps"
cp "$BINARY" "$APPDIR/usr/bin/ultron"
cp "$HERE/AppRun" "$APPDIR/AppRun"
cp "$HERE/ultron.desktop" "$APPDIR/ultron.desktop"
cp "$ICON" "$APPDIR/ultron.png"
cp "$ICON" "$APPDIR/usr/share/icons/hicolor/512x512/apps/ultron.png"
ln -sf ultron.png "$APPDIR/.DirIcon"
chmod 0755 "$APPDIR/AppRun" "$APPDIR/usr/bin/ultron"

# appimagetool is itself an AppImage; extract-and-run keeps this working on
# runners without libfuse2.
ARCH=x86_64 "$APPIMAGETOOL" --appimage-extract-and-run --no-appstream \
  "$APPDIR" "$OUT/Ultron-CLI-${VERSION}-x86_64${SUFFIX}.AppImage"
echo "  $OUT/Ultron-CLI-${VERSION}-x86_64${SUFFIX}.AppImage"

# ---------------------------------------------------------------- checksums
(
  cd "$OUT"
  sha256sum \
    "$PKG.tar.xz" \
    "ultron-cli_${VERSION}_amd64${SUFFIX}.deb" \
    "ultron-cli-${VERSION}.x86_64${SUFFIX}.rpm" \
    "Ultron-CLI-${VERSION}-x86_64${SUFFIX}.AppImage" > "SHA256SUMS-linux${SUFFIX}"
)
echo "  $OUT/SHA256SUMS-linux${SUFFIX}"
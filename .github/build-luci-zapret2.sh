#!/bin/bash
# Build the noarch luci-app-zapret2 IPK + APK from the Routerich LuCI sources.
# The visible UI version is kept in sync with the zapret2 package version.
#
# Usage: build-luci-zapret2.sh <version>

set -eo pipefail

PKG_VERSION="$1"
SCRIPT_DIR="$(cd "$(dirname "$0")"; pwd)"
SRC="$SCRIPT_DIR/../luci-app-zapret2"
OUT_DIR="$SCRIPT_DIR/out"
mkdir -p "$OUT_DIR"

DEPENDS="luci-base, zapret2"
APK_DEPENDS="${DEPENDS//, / }"

BASE="$(mktemp -d)"
mkdir -p "$BASE/www"
cp -a "$SRC/htdocs/luci-static" "$BASE/www/luci-static"
mkdir -p "$BASE/usr"
cp -a "$SRC/root/." "$BASE/usr/"

# Keep every version marker in sync with the main zapret2 version.
find "$BASE" -type f \( -name '*.js' -o -name '*.json' -o -name '*.css' \) -print0 |
	xargs -0 -r sed -i "s/ZAPRET2_VERSION/${PKG_VERSION}/g"

POSTINST="$SRC/control/postinst"
PRERM="$SRC/control/prerm"

# ---- IPK (Architecture: all) ----
IPK="$(mktemp -d)"; cp -a "$BASE/." "$IPK/"
mkdir -p "$IPK/CONTROL"
cat > "$IPK/CONTROL/control" <<EOF
Package: luci-app-zapret2
Version: $PKG_VERSION
Architecture: all
Depends: $DEPENDS
Section: luci
Maintainer: Routerich / zapret2-openwrt-routerich
License: MIT
URL: https://github.com/ewgen198409/zapret2-openwrt-routerich
Description: Full Routerich LuCI interface for zapret2
EOF
install -m755 "$POSTINST" "$IPK/CONTROL/postinst"
install -m755 "$PRERM" "$IPK/CONTROL/prerm"
fakeroot sh -c 'chown -R 0:0 "$1"; chmod 755 "$1"; ipkg-build -m "" "$1" "$2"' sh "$IPK" "$OUT_DIR"
mv -f "$OUT_DIR/luci-app-zapret2_${PKG_VERSION}_all.ipk" "$OUT_DIR/luci-app-zapret2.ipk"
rm -rf "$IPK"

# ---- APK (arch:noarch) ----
APK="$(mktemp -d)"; cp -a "$BASE/." "$APK/"
mkdir -p "$APK/lib/apk/packages"
find "$APK" -type f,l -printf '/%P\n' | sort > "$APK/lib/apk/packages/luci-app-zapret2.list"
fakeroot sh -c 'chown -R 0:0 "$1"; chmod 755 "$1"; shift; apk mkpkg "$@"' sh "$APK" \
	--info "name:luci-app-zapret2" \
	--info "version:$PKG_VERSION" \
	--info "description:Full Routerich LuCI interface for zapret2" \
	--info "arch:noarch" \
	--info "origin:luci-app-zapret2" \
	--info "url:https://github.com/ewgen198409/zapret2-openwrt-routerich" \
	--info "license:MIT" \
	--info "depends:$APK_DEPENDS" \
	--script "post-install:$POSTINST" \
	--script "post-upgrade:$POSTINST" \
	--script "pre-deinstall:$PRERM" \
	${APK_SIGN_KEY:+--sign-key "$APK_SIGN_KEY"} \
	--files "$APK" \
	--output "$OUT_DIR/luci-app-zapret2.apk"
rm -rf "$APK" "$BASE"
echo "Done: luci-app-zapret2 (noarch)"

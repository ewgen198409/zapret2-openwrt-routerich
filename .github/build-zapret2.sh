#!/bin/bash
# Assemble zapret2 IPK + APK for the three supported OpenWrt architectures.
# Engine: bol-van/zapret2 prebuilt static binaries (via upstream embedded tarball).
# Management layer: Routerich-style UCI + uci2config + full LuCI app.
# The proprietary /usr/bin/zapret2 helper is replaced by our POSIX shell version.
#
# Usage: build-zapret2.sh <version> <embedded_dir> <bin_subdir> <"ow_arch ...">

set -eo pipefail

PKG_VERSION="$1"
EMB="$2"
BIN_SUBDIR="$3"
OPENWRT_ARCHES="$4"

SCRIPT_DIR="$(cd "$(dirname "$0")"; pwd)"
REPO="$SCRIPT_DIR/.."
CTRL="$SCRIPT_DIR/control"
OVERLAY="$REPO/zapret2"
HELPERS="$REPO/helpers"
OUT_DIR="$SCRIPT_DIR/out"
ZD="opt/zapret2"
mkdir -p "$OUT_DIR"

BINDIR="$EMB/binaries/$BIN_SUBDIR"
for b in nfqws2 ip2net mdig; do
	[ -f "$BINDIR/$b" ] || { echo "ERROR: missing prebuilt $BIN_SUBDIR/$b"; exit 1; }
done

CONFFILES="$(cat "$CTRL/conffiles")"

# Routerich deps + the kernel modules required by the nfqws2 engine.
PKG_DEPENDS="libc, libuci20250120, libopenssl3, nftables, curl, gzip, coreutils, coreutils-sort, coreutils-sleep, kmod-nft-nat, kmod-nft-offload, kmod-nft-queue, kmod-nfnetlink-queue"
APK_DEPENDS="${PKG_DEPENDS//, / }"

case "$BIN_SUBDIR" in
	linux-arm64)  HELPER_FLAVOUR=aarch64 ;;
	linux-x86_64) HELPER_FLAVOUR=x86_64 ;;
	linux-mipsel) HELPER_FLAVOUR=mipsel_24kc ;;
	*) echo "ERROR: no helpers for $BIN_SUBDIR" >&2; exit 1 ;;
esac

stage_base() {
	local D="$1"

	# --- engine binaries and runtime trees (from bol-van upstream) ---
	install -Dm755 "$BINDIR/nfqws2" "$D/$ZD/nfq2/nfqws2"
	install -Dm755 "$BINDIR/ip2net" "$D/$ZD/ip2net/ip2net"
	install -Dm755 "$BINDIR/mdig"   "$D/$ZD/mdig/mdig"
	for d in common lua files ipset blockcheck2.d; do
		mkdir -p "$D/$ZD/$d"; cp -a "$EMB/$d/." "$D/$ZD/$d/"
	done
	install -Dm755 "$EMB/blockcheck2.sh" "$D/$ZD/blockcheck2.sh"
	mkdir -p "$D/$ZD/init.d"; cp -a "$EMB/init.d/." "$D/$ZD/init.d/"

	# --- our runtime layer (merged into the zapret2 source root) ---
	mkdir -p "$D/$ZD"
	for item in blockcheck2.d blockcheck2.sh common config defaults domain-test.sh \
		files init.d ipset lua payloadgen reset-defaults.sh tcp16.json \
		THIRD_PARTY_NOTICES.md tools whitelist_sni.txt zapret2-finder zapret2-payloadgen; do
		[ -e "$OVERLAY/$item" ] && cp -a "$OVERLAY/$item" "$D/$ZD/"
	done
	# never let the aarch64 blobs from the vendor package leak into other builds
	rm -f "$D/$ZD/nfq2/nfqws2" "$D/$ZD/ip2net/ip2net" "$D/$ZD/mdig/mdig"
	install -Dm755 "$BINDIR/nfqws2" "$D/$ZD/nfq2/nfqws2"
	install -Dm755 "$BINDIR/ip2net" "$D/$ZD/ip2net/ip2net"
	install -Dm755 "$BINDIR/mdig"   "$D/$ZD/mdig/mdig"
	rm -f "$D/$ZD/zapret2-finder" "$D/$ZD/zapret2-payloadgen" "$D/$ZD/config.default"
	rm -f "$D/$ZD"/lua/*.lua.gz
	cp -a "$OVERLAY/etc/." "$D/etc/"
	cp -a "$OVERLAY/lib/." "$D/lib/"

	# --- architecture-independent management CLI ---
	mkdir -p "$D/usr/bin"
	sed "s/@VERSION@/$PKG_VERSION/g" "$HELPERS/generic/zapret2" > "$D/usr/bin/zapret2"
	chmod 755 "$D/usr/bin/zapret2"

	# --- strategy finder (all architectures) ---
	# The real binary lives in finder-lib/ so its process name stays exactly
	# "zapret2-finder" (the LuCI stop button uses killall by that name).
	install -Dm755 "$HELPERS/$HELPER_FLAVOUR/zapret2-finder.bin" "$D/$ZD/finder-lib/zapret2-finder"
	# All shipped finders now understand the full Routerich flag set.
	FILTER_FLAGS=0
	sed "s/@FILTER_FLAGS@/$FILTER_FLAGS/" "$HELPERS/generic/zapret2-finder" > "$D/$ZD/zapret2-finder"
	chmod 755 "$D/$ZD/zapret2-finder"
	# No payload generator exists for any architecture: keep the tab hidden.
	install -Dm755 "$HELPERS/generic/zapret2-payloadgen" "$D/$ZD/zapret2-payloadgen"

	# conffiles: create empty placeholders only when the source file is absent
	printf '%s\n' "$CONFFILES" | while read -r cf; do
		[ -z "$cf" ] && continue
		mkdir -p "$D$(dirname "$cf")"
		[ -f "$D$cf" ] || : > "$D$cf"
	done

	chmod 644 "$D/$ZD"/ipset/*.txt "$D/$ZD"/ipset_def/*.txt 2>/dev/null || true
	chmod 644 "$D/$ZD"/lua/*.lua "$D/$ZD"/config* 2>/dev/null || true
	chmod 644 "$D/etc/config/zapret2" 2>/dev/null || true
	chmod 755 "$D/$ZD"/*.sh "$D/etc/init.d/zapret2" 2>/dev/null || true
}

for OW_ARCH in $OPENWRT_ARCHES; do
	echo "--- zapret2 $PKG_VERSION for $OW_ARCH ($BIN_SUBDIR, helpers: $HELPER_FLAVOUR) ---"
	BASE="$(mktemp -d)"; stage_base "$BASE"

	# ---- IPK ----
	IPK="$(mktemp -d)"; cp -a "$BASE/." "$IPK/"
	mkdir -p "$IPK/CONTROL"
	cat > "$IPK/CONTROL/control" <<EOF
Package: zapret2
Version: $PKG_VERSION
Architecture: $OW_ARCH
Depends: $PKG_DEPENDS
Section: net
Maintainer: bol-van / Routerich
License: MIT
URL: https://github.com/bol-van/zapret2
Description: zapret2 (nfqws2) DPI bypass with Routerich-style UCI management
EOF
	printf '%s\n' "$CONFFILES" > "$IPK/CONTROL/conffiles"
	for s in preinst postinst prerm postrm; do install -m755 "$CTRL/$s" "$IPK/CONTROL/$s"; done
	fakeroot sh -c 'chown -R 0:0 "$1"; chmod 755 "$1"; ipkg-build -m "" "$1" "$2"' sh "$IPK" "$OUT_DIR"
	mv -f "$OUT_DIR/zapret2_${PKG_VERSION}_${OW_ARCH}.ipk" "$OUT_DIR/zapret2_${OW_ARCH}.ipk"
	rm -rf "$IPK"

	# ---- APK ----
	APK="$(mktemp -d)"; cp -a "$BASE/." "$APK/"
	mkdir -p "$APK/lib/apk/packages"
	find "$APK" -type f,l -printf '/%P\n' | sort > "$APK/lib/apk/packages/zapret2.list"
	printf '%s\n' "$CONFFILES" > "$APK/lib/apk/packages/zapret2.conffiles"
	fakeroot sh -c 'chown -R 0:0 "$1"; chmod 755 "$1"; shift; apk mkpkg "$@"' sh "$APK" \
		--info "name:zapret2" \
		--info "version:$PKG_VERSION" \
		--info "description:zapret2 (nfqws2) DPI bypass with Routerich-style UCI management" \
		--info "arch:$OW_ARCH" \
		--info "origin:zapret2" \
		--info "url:https://github.com/bol-van/zapret2" \
		--info "license:MIT" \
		--info "depends:$APK_DEPENDS" \
		--script "pre-install:$CTRL/preinst" \
		--script "post-install:$CTRL/postinst" \
		--script "pre-upgrade:$CTRL/preinst" \
		--script "post-upgrade:$CTRL/postinst" \
		--script "pre-deinstall:$CTRL/prerm" \
		--script "post-deinstall:$CTRL/postrm" \
		${APK_SIGN_KEY:+--sign-key "$APK_SIGN_KEY"} \
		--files "$APK" \
		--output "$OUT_DIR/zapret2_${OW_ARCH}.apk"
	rm -rf "$APK" "$BASE"
	echo "Done: $OW_ARCH"
done

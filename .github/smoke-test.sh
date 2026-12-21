#!/bin/bash
# Static verification of the produced IPK packages.
# Usage: smoke-test.sh <packages_dir> <expected_version>

set -eo pipefail

PKGDIR="$1"
VERSION="$2"
ARCHES='aarch64_cortex-a53 x86_64 mipsel_24kc'

fail() { echo "FAIL: $*" >&2; exit 1; }

for arch in $ARCHES; do
	ipk="$PKGDIR/zapret2_${arch}.ipk"
	[ -f "$ipk" ] || fail "missing $ipk"

	work="$(mktemp -d)"
	tar -xzf "$ipk" -C "$work" 2>/dev/null
	tar -xzf "$work/data.tar.gz" -C "$work" 2>/dev/null
	tar -xzf "$work/control.tar.gz" -C "$work" 2>/dev/null

	grep -qx "Version: $VERSION" "$work/control" || fail "$arch: wrong version"
	grep -qx "Architecture: $arch" "$work/control" || fail "$arch: wrong architecture"
	grep -q '^Depends:.*kmod-nft-queue' "$work/control" || fail "$arch: missing kernel deps"

	for f in \
		etc/init.d/zapret2 \
		etc/config/zapret2 \
		etc/uci-defaults/99-zapret2 \
		opt/zapret2/init.d/openwrt/uci2config \
		opt/zapret2/defaults/zapret2.uci \
		opt/zapret2/nfq2/nfqws2 \
		opt/zapret2/mdig/mdig \
		opt/zapret2/lua/zapret-lib.lua \
		opt/zapret2/ipset/zapret_hosts_auto.txt \
		opt/zapret2/ipset/zapret_hosts_user.txt \
		opt/zapret2/ipset/zapret_ipset_zapret_user_ip.txt \
		opt/zapret2/files/fake/stun2.bin \
		opt/zapret2/files/fake/tls_clienthello_sochi_park.bin \
		opt/zapret2/files/fake/tls_clienthello_www_sferum_ru.bin \
		opt/zapret2/files/fake/quic_initial_www_google_com_2.bin \
		opt/zapret2/files/fake/quic_initial_www_google_com_3.bin \
		opt/zapret2/blockcheck2.sh \
		opt/zapret2/domain-test.sh \
		usr/bin/zapret2; do
		[ -f "$work/$f" ] || fail "$arch: missing $f"
	done

	[ -z "$(find "$work/opt/zapret2/lua" -name '*.lua.gz' -print -quit)" ] || fail "$arch: stale compressed lua scripts"

	for s in All Yv35 DNS_TCP DNS_UDP DOH UDP YVideo; do
		grep -q "^config strategy '$s'" "$work/etc/config/zapret2" || fail "$arch: missing default strategy $s"
	done
	grep -q "^config list 'list_ipset_zapret_user_ip'" "$work/etc/config/zapret2" || fail "$arch: missing ipset list section"
	grep -q "config blob 'stun2'" "$work/etc/config/zapret2" || fail "$arch: missing stun2 blob section"
	grep -q "^/opt/zapret2/ipset/zapret_ipset_zapret_user_ip.txt$" "$work/conffiles" || fail "$arch: ipset list not preserved as conffile"

	head -1 "$work/opt/zapret2/zapret2-finder" | grep -q '/bin/sh' || fail "$arch: finder wrapper missing"
	file "$work/opt/zapret2/finder-lib/zapret2-finder" | grep -q 'ELF' || fail "$arch: finder helper binary missing"
	for flag in --preset --tcp16 --strategy-jobs; do
		if ! strings "$work/opt/zapret2/finder-lib/zapret2-finder" 2>/dev/null | grep -F -- "$flag" >/dev/null; then
			fail "$arch: finder missing $flag support"
		fi
	done
	grep -q "FILTER_FLAGS='0'" "$work/opt/zapret2/zapret2-finder" || fail "$arch: finder flags must pass through"
	grep -q '@FILTER_FLAGS@' "$work/opt/zapret2/zapret2-finder" && fail "$arch: finder wrapper not configured"
	grep -q 'finder progress' "$work/opt/zapret2/zapret2-finder" || fail "$arch: finder progress logging missing"
	head -1 "$work/opt/zapret2/zapret2-payloadgen" | grep -q '/bin/sh' || fail "$arch: payloadgen tab must be hidden"
	if file "$work/opt/zapret2/zapret2-payloadgen" | grep -q 'ELF'; then
		fail "$arch: unexpected payloadgen binary"
	fi

	for s in "$work"/preinst "$work"/postinst "$work"/prerm "$work"/postrm "$work"/usr/bin/zapret2 "$work"/opt/zapret2/init.d/openwrt/uci2config "$work"/opt/zapret2/zapret2-finder; do
		[ -f "$s" ] || continue
		head -c 2 "$s" | grep -q '#!' && sh -n "$s" || true
	done
	grep -q "VERSION='$VERSION'" "$work/usr/bin/zapret2" || fail "$arch: CLI version not substituted"
	rm -rf "$work"
	echo "OK: zapret2_${arch}.ipk"
done

luci="$PKGDIR/luci-app-zapret2.ipk"
[ -f "$luci" ] || fail 'missing luci-app-zapret2.ipk'
work="$(mktemp -d)"
tar -xzf "$luci" -C "$work" 2>/dev/null
tar -xzf "$work/data.tar.gz" -C "$work" 2>/dev/null
tar -xzf "$work/control.tar.gz" -C "$work" 2>/dev/null
grep -qx "Version: $VERSION" "$work/control" || fail 'luci: wrong version'
grep -qx 'Architecture: all' "$work/control" || fail 'luci: wrong architecture'
for f in \
	www/luci-static/resources/view/zapret2/loader.js \
	www/luci-static/resources/view/zapret2/app.js \
	www/luci-static/resources/view/zapret2/service.js \
	www/luci-static/resources/view/zapret2/scripts.js \
	www/luci-static/resources/view/zapret2/domain_test.js \
	www/luci-static/resources/view/zapret2/flowseal.js \
	www/luci-static/resources/view/zapret2/Ubuntu-Regular.ttf \
	www/luci-static/resources/view/zapret2/version.json \
	usr/share/luci/menu.d/luci-app-zapret2.json \
	usr/share/rpcd/acl.d/luci-app-zapret2.json \
	usr/share/ucitrack/luci-app-zapret2.json; do
	[ -f "$work/$f" ] || fail "luci: missing $f"
done
grep -q "$VERSION" "$work/www/luci-static/resources/view/zapret2/version.json" || fail 'luci: version.json not updated'
grep -q 'createDomainTestTab' "$work/www/luci-static/resources/view/zapret2/app.js" || fail 'luci: domain test tab not registered'
grep -q 'domain-test.sh' "$work/usr/share/rpcd/acl.d/luci-app-zapret2.json" || fail 'luci: domain test ACL missing'
grep -q 'renderStrategyRestoreModal' "$work/www/luci-static/resources/view/zapret2/service.js" || fail 'luci: strategy backup UI missing'
grep -q '/opt/zapret2/backups' "$work/usr/share/rpcd/acl.d/luci-app-zapret2.json" || fail 'luci: strategy backup ACL missing'
grep -q 'openFlowsealModal' "$work/www/luci-static/resources/view/zapret2/service.js" || fail 'luci: flowseal button missing'
grep -q 'flowseal_' "$work/usr/share/rpcd/acl.d/luci-app-zapret2.json" || fail 'luci: flowseal ACL missing'
if [ -f "$work/usr/share/luci/menu.d/luci-app-zapret2-domain-test.json" ]; then
	fail 'luci: standalone domain test menu must be removed'
fi
if command -v node >/dev/null 2>&1; then
	for js in "$work"/www/luci-static/resources/view/zapret2/*.js; do
		node --check "$js" || fail "luci: invalid JS $js"
	done
fi
rm -rf "$work"
echo 'OK: luci-app-zapret2.ipk'
echo 'All smoke tests passed.'

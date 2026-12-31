#!/bin/bash
# Smoke test for uci2config: scalar UCI options must generate the same
# --ipset/--filter-l3 output as proper UCI lists, without duplicate --ipset.
#
# It runs uci2config in a temporary tree with a fake /sbin/uci and
# /lib/functions.sh, so no router files are touched.

set -eu

SRC="$(cd "$(dirname "$0")/.." && pwd)/zapret2/init.d/openwrt/uci2config"
[ -f "$SRC" ] || { echo "FAIL: missing $SRC" >&2; exit 1; }
command -v flock >/dev/null 2>&1 || { echo 'SKIP: flock not available'; exit 0; }

TMP="$(mktemp -d /tmp/zapret2-uci2config-test.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT HUP INT TERM
mkdir -p "$TMP/etc/config" "$TMP/lib" "$TMP/sbin" "$TMP/var/lock" "$TMP/opt/zapret2"

cat > "$TMP/sbin/uci" <<'FAKEUCI'
#!/bin/sh
cfgdir=/etc/config
while [ "$1" = "-c" ]; do cfgdir="$2"; shift 2; done
[ "$1" = "-s" ] && shift
[ "$1" = "-q" ] && shift
case "$1" in
	export) cat "$cfgdir/zapret2" ;;
	batch)
		while IFS= read -r _line; do
			printf '%s\n' "$_line" >> "${UCI_BATCH_LOG:-/dev/null}"
		done
		;;
	commit) exit 0 ;;
	*) exit 0 ;;
esac
FAKEUCI
chmod +x "$TMP/sbin/uci"

cat > "$TMP/lib/functions.sh" <<'FAKEFUNCS'
config_load() {
	CFG_SECTIONS=''
	eval "$(awk '
		function clean(v) { gsub(/[\047"]/, "", v); return v }
		/^config / {
			type = $2; name = clean($3)
			sections = sections " " name
			print "CFG_TYPE_" name "=\"" type "\""
			next
		}
		/^[[:space:]]*option / {
			key = $2; val = clean($3)
			print "CFG_" name "_" key "=\"" val "\""
			next
		}
		/^[[:space:]]*list / {
			key = $2; val = clean($3)
			lists[name SUBSEP key] = lists[name SUBSEP key] " " val
			next
		}
		END {
			print "CFG_SECTIONS=\"" sections "\""
			for (k in lists) {
				split(k, p, SUBSEP)
				print "CFG_" p[1] "_" p[2] "_LIST=\"" lists[k] "\""
			}
		}
	' "${UCI_CONFIG_DIR:-/etc/config}/zapret2")"
}

config_get() {
	CFG_VAR="$1" CFG_SEC="$2" CFG_OPT="$3" CFG_DEF="${4:-}"
	CFG_REPLY=''
	eval "CFG_REPLY=\${CFG_${CFG_SEC}_${CFG_OPT}-}"
	[ -n "$CFG_REPLY" ] || CFG_REPLY="$CFG_DEF"
	eval "$CFG_VAR=\"\$CFG_REPLY\""
}

config_get_bool() {
	CFG_BOOL_VAR="$1"
	config_get "$CFG_BOOL_VAR" "$2" "$3" "${4:-0}"
	eval "CFG_BOOL_VAL=\${$CFG_BOOL_VAR}"
	case "$CFG_BOOL_VAL" in
		1|true|yes|on) eval "$CFG_BOOL_VAR=1" ;;
		*) eval "$CFG_BOOL_VAR=0" ;;
	esac
}

config_list_foreach() {
	eval "CFG_VALS=\${CFG_${1}_${2}_LIST-}"
	for CFG_VAL in $CFG_VALS; do "$3" "$CFG_VAL"; done
}

config_foreach() {
	for CFG_SEC in $CFG_SECTIONS; do
		eval "CFG_TYPE=\${CFG_TYPE_${CFG_SEC}-}"
		[ "$CFG_TYPE" = "$2" ] && "$1" "$CFG_SEC"
	done
	return 0
}
FAKEFUNCS

IPSET_PATH="$TMP/etc/test.list"
: > "$IPSET_PATH"

cat > "$TMP/etc/config/zapret2" <<EOF
package zapret2

config zapret2 'main'
	option enabled '1'
	option custom_scripts '0'

config list 'list_ipset_zapret_user_ip'
	option path '$IPSET_PATH'

config strategy 'IPSET_SCALAR'
	option enabled '1'
	option port '443'
	list protocol 'tcp'
	option ipset 'list_ipset_zapret_user_ip'

config strategy 'IPSET_LIST'
	option enabled '1'
	option port '443'
	list protocol 'tcp'
	list ipset 'list_ipset_zapret_user_ip'

config strategy 'IPSET_BOTH'
	option enabled '1'
	option port '443'
	list protocol 'tcp'
	list ipset 'list_ipset_zapret_user_ip'
	option ipset 'list_ipset_zapret_user_ip'

config strategy 'L3_SCALAR'
	option enabled '1'
	option port '443'
	list protocol 'tcp'
	option filter_l3 'ipv4,ipv6'
EOF

printf '# base config\nNFQWS2_ENABLE=0\n' > "$TMP/opt/zapret2/config"

sed \
	-e "s#/lib/functions.sh#$TMP/lib/functions.sh#" \
	-e "s#/sbin/uci#$TMP/sbin/uci#g" \
	-e "s#/var/lock/zapret2_config.lock#$TMP/var/lock/zapret2_config.lock#" \
	"$SRC" > "$TMP/uci2config"
chmod +x "$TMP/uci2config"

if ! UCI_CONFIG_DIR="$TMP/etc/config" ZAPRET_BASE="$TMP/opt/zapret2" \
	bash "$TMP/uci2config" > "$TMP/out.log" 2> "$TMP/err.log"; then
	echo 'FAIL: uci2config exited non-zero' >&2
	cat "$TMP/out.log" "$TMP/err.log" >&2
	exit 1
fi

CFG="$TMP/opt/zapret2/config"
block() {
	awk -v name="$1" 'BEGIN { RS = "--new" } index($0, "--name=" name) { print }' "$CFG"
}

b_scalar="$(block IPSET_SCALAR)"
b_list="$(block IPSET_LIST)"
b_both="$(block IPSET_BOTH)"
b_l3="$(block L3_SCALAR)"

printf '%s\n' "$b_scalar" | grep -q -- "--ipset=$IPSET_PATH" ||
	{ echo "FAIL: scalar ipset not converted" >&2; exit 1; }
printf '%s\n' "$b_list" | grep -q -- "--ipset=$IPSET_PATH" ||
	{ echo "FAIL: list ipset missing" >&2; exit 1; }
[ "$(printf '%s\n' "$b_both" | grep -c -- "--ipset=$IPSET_PATH")" -eq 1 ] ||
	{ echo "FAIL: duplicate --ipset when list and scalar coexist" >&2; exit 1; }
printf '%s\n' "$b_l3" | grep -q -- '--filter-l3=ipv4,ipv6' ||
	{ echo "FAIL: comma-separated scalar filter_l3 lost values" >&2; exit 1; }
grep -q 'zapret2.IPSET_SCALAR.ipset is a scalar option' "$TMP/err.log" ||
	{ echo "FAIL: no warning for scalar ipset" >&2; exit 1; }

# Verify the postinst migration emits a list replacement for scalar options.
REPO="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$TMP/root/etc/config" "$TMP/root/lib"
cat > "$TMP/root/etc/config/zapret2" <<'EOF'
package zapret2

config strategy 'IPSET_SCALAR'
	option ipset 'list_ipset_zapret_user_ip'

config strategy 'IPSET_LIST'
	list ipset 'list_ipset_zapret_user_ip'

config strategy 'IPSET_BOTH'
	list ipset 'list_ipset_zapret_user_ip'
	option ipset 'list_ipset_zapret_user_ip'
EOF
cat > "$TMP/root/lib/functions.sh" <<'FAKELIB'
default_postinst() { :; }
FAKELIB
: > "$TMP/uci_batch.log"
IPKG_INSTROOT="$TMP/root" UCI_BATCH_LOG="$TMP/uci_batch.log" \
	PATH="$TMP/sbin:$PATH" sh "$REPO/.github/control/postinst"

grep -q "^delete zapret2.IPSET_SCALAR.ipset$" "$TMP/uci_batch.log" ||
	{ echo 'FAIL: postinst did not delete scalar ipset' >&2; exit 1; }
grep -q "^add_list zapret2.IPSET_SCALAR.ipset='list_ipset_zapret_user_ip'$" "$TMP/uci_batch.log" ||
	{ echo 'FAIL: postinst did not add ipset list' >&2; exit 1; }
[ "$(grep -c "^add_list zapret2.IPSET_BOTH.ipset=" "$TMP/uci_batch.log")" -eq 1 ] ||
	{ echo 'FAIL: postinst duplicated ipset list' >&2; exit 1; }

# Verify the repository's default config generates the full router profile set.
sed "s#/opt/zapret2#$TMP/opt/zapret2#g" \
	"$REPO/zapret2/etc/config/zapret2" > "$TMP/etc/config/zapret2"
mkdir -p "$TMP/opt/zapret2/ipset" "$TMP/opt/zapret2/files/fake"
cp -a "$REPO/zapret2/ipset/." "$TMP/opt/zapret2/ipset/"
cp -a "$REPO/zapret2/files/fake/." "$TMP/opt/zapret2/files/fake/"
: > "$TMP/opt/zapret2/config"
if ! UCI_CONFIG_DIR="$TMP/etc/config" ZAPRET_BASE="$TMP/opt/zapret2" \
	bash "$TMP/uci2config" > "$TMP/out2.log" 2> "$TMP/err2.log"; then
	echo 'FAIL: uci2config failed on repository defaults' >&2
	cat "$TMP/out2.log" "$TMP/err2.log" >&2
	exit 1
fi
for s in All Yv35 DNS_TCP DNS_UDP DOH UDP; do
	grep -q -- "--name=$s" "$TMP/opt/zapret2/config" ||
		{ echo "FAIL: repository defaults missing enabled strategy $s" >&2; exit 1; }
done
grep -q "^config strategy 'YVideo'" "$REPO/zapret2/etc/config/zapret2" ||
	{ echo 'FAIL: repository defaults missing disabled strategy YVideo' >&2; exit 1; }
grep -q -- "--ipset=$TMP/opt/zapret2/ipset/zapret_ipset_zapret_user_ip.txt" "$TMP/opt/zapret2/config" ||
	{ echo 'FAIL: repository defaults missing ipset option' >&2; exit 1; }
grep -q -- "--hostlist-exclude=$TMP/opt/zapret2/ipset/zapret_hosts_user_exclude.txt" "$TMP/opt/zapret2/config" ||
	{ echo 'FAIL: repository defaults missing hostlist-exclude option' >&2; exit 1; }

# Verify YouTube WS generation matches Flowseal upstream (service.bat:load_youtube_ws).
ws_actions() {
	case "$1" in
		ws-disorder)  printf '%s' '--lua-desync=multidisorder:pos=1,midsld-1:ip_id=zero' ;;
		ws-disorder2) printf '%s' '--lua-desync=multidisorder:pos=1,sld+2,midsld+2,endhost-3:ip_id=zero' ;;
		ws-fake)      printf '%s' '--lua-desync=fake:blob=gz:tcp_seq=-10000:tcp_ack=-66000:ip_id=zero:repeats=5 --lua-desync=multidisorder:pos=1,midsld:ip_id=zero' ;;
		disabled)     : ;;
		*) return 1 ;;
	esac
}
ws_prefix='--name=GooglevideoWS --filter-tcp=443 --hostlist-domains=googlevideo.com --payload=all --lua-desync=wssize_first_retry --lua-desync=wssize_fixer:wsize=1:scale=1 --payload=tls_client_hello'

for ws_enabled in 0 1; do
	for ws_mode in disabled ws-disorder ws-disorder2 ws-fake; do
		cat > "$TMP/etc/config/zapret2" <<EOF
package zapret2

config zapret2 'main'
	option enabled '1'
	option custom_scripts '0'

config strategy 'GooglevideoWS'
	option enabled '$ws_enabled'
	option port '443'
	list protocol 'tcp'
	option filter_l3 'ipv4'
	option youtube_ws_mode '$ws_mode'
	option script '--hostlist-domains=googlevideo.com'

config strategy 'Other'
	option enabled '1'
	option port '443'
	list protocol 'tcp'
	option script '--payload=tls_client_hello'
EOF
		: > "$TMP/opt/zapret2/config"
		UCI_CONFIG_DIR="$TMP/etc/config" ZAPRET_BASE="$TMP/opt/zapret2" \
			bash "$TMP/uci2config" > "$TMP/ws.log" 2>&1 ||
			{ echo "FAIL: uci2config failed for enabled=$ws_enabled mode=$ws_mode" >&2; cat "$TMP/ws.log" >&2; exit 1; }
		opt="$(tr '\n' ' ' < "$TMP/opt/zapret2/config" | sed 's/  */ /g')"
		active=$([ "$ws_enabled" = "1" ] && [ "$ws_mode" != "disabled" ] && echo 1 || echo 0)
		if [ "$active" = "1" ]; then
			expected="$ws_prefix $(ws_actions "$ws_mode")"
			case "$opt" in
				*"--name=GooglevideoWS "*)
					got="$(printf '%s' "$opt" | sed -n 's/.*\(--name=GooglevideoWS .*\)/\1/p' | sed 's/ --name=Other.*//; s/ --new$//')"
					;;
				*) got='' ;;
			esac
			[ "$got" = "$expected" ] ||
				{ echo "FAIL: YouTube WS profile mismatch for $ws_mode: $got" >&2; exit 1; }
			printf '%s\n' "$opt" | grep -q -- '--ipcache-hostname=1' ||
				{ echo "FAIL: missing --ipcache-hostname=1 for $ws_mode" >&2; exit 1; }
			if [ "$ws_mode" = "ws-fake" ]; then
				printf '%s\n' "$opt" | grep -q -- '--blob=gz:0x00000000' ||
					{ echo 'FAIL: missing --blob=gz:0x00000000 for ws-fake' >&2; exit 1; }
			else
				! printf '%s\n' "$opt" | grep -q -- '--blob=gz:0x00000000' ||
					{ echo "FAIL: unexpected --blob=gz:0x00000000 for $ws_mode" >&2; exit 1; }
			fi
			! printf '%s\n' "$got" | grep -q -- '--filter-l3=' ||
				{ echo "FAIL: unexpected --filter-l3 in generated WS profile for $ws_mode" >&2; exit 1; }
		else
			! printf '%s\n' "$opt" | grep -q -- '--ipcache-hostname=1' ||
				{ echo "FAIL: unexpected --ipcache-hostname=1 for enabled=$ws_enabled mode=$ws_mode" >&2; exit 1; }
		fi
	done
done

echo 'OK: uci2config scalar/list handling, postinst migration, defaults and YouTube WS modes'

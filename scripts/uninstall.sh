#!/bin/sh
# Universal remover for zapret2 + luci-app-zapret2.
# Runs directly on the OpenWrt router.
#
# One-liner:
#   wget -O /tmp/zapret2-uninstall.sh \
#     https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/uninstall.sh \
#     && sh /tmp/zapret2-uninstall.sh
#
# Alternative:
#   curl -fsSL -o /tmp/zapret2-uninstall.sh \
#     https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/uninstall.sh \
#     && sh /tmp/zapret2-uninstall.sh
#
# Options:
#   --yes        do not ask for removal confirmation
#   --no-backup  skip the "save configuration?" prompt entirely
#   --backup     force saving configuration even with --yes (default with --yes)

set -eu

REPO='ewgen198409/zapret2-openwrt-routerich'
RAW="https://raw.githubusercontent.com/$REPO/main/scripts/uninstall.sh"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

line() { printf '%*s\n' 64 '' | tr ' ' "$1"; }
header() {
	line '='
	printf '%b\n' "${BLUE}  zapret2-openwrt-routerich  |  complete remover${NC}"
	printf '%b\n' "${CYAN}  repo: https://github.com/$REPO${NC}"
	printf '%b\n' "${CYAN}  raw:  $RAW${NC}"
	line '='
}
info() { printf '%b\n' "${GREEN}[*]${NC} $*"; }
warn() { printf '%b\n' "${YELLOW}[!]${NC} $*"; }
fail() { printf '%b\n' "${RED}[x]${NC} $*" >&2; exit 1; }

TOTAL=8
STEP=0
bar() {
	_p=$1; _msg=$2; _w=28
	_filled=$(( _p * _w / 100 ))
	_empty=$(( _w - _filled ))
	printf '\r  ['
	_i=0
	while [ "$_i" -lt "$_filled" ]; do printf '#'; _i=$((_i + 1)); done
	_i=0
	while [ "$_i" -lt "$_empty" ]; do printf '-'; _i=$((_i + 1)); done
	printf '] %3d%%  %s' "$_p" "$_msg"
	[ "$_p" -ge 100 ] && printf '\n'
	return 0
}
step() { STEP=$((STEP + 1)); bar $(( STEP * 100 / TOTAL )) "$1"; }

ask() {
	# ask "question" -> 0 for yes, 1 for no
	printf '%b\n' "${YELLOW}[?]${NC} $1 [Y/n] "
	read -r _ans
	case "$_ans" in
		''|y|Y|yes|YES|Yes) return 0 ;;
		*) return 1 ;;
	esac
}

CONFIRM=0
BACKUP=auto
for a in "$@"; do
	case "$a" in
		--yes) CONFIRM=1 ;;
		--no-backup) BACKUP=no ;;
		--backup) BACKUP=yes ;;
		*) warn "unknown argument: $a" ;;
	esac
done

header
step 'Detecting router'

[ -f /etc/openwrt_release ] || fail '/etc/openwrt_release not found — is this OpenWrt?'
. /etc/openwrt_release
if command -v apk >/dev/null 2>&1; then
	PKG=apk
elif command -v opkg >/dev/null 2>&1; then
	PKG=opkg
else
	fail 'neither apk nor opkg found'
fi

INSTALLED=0
if [ "$PKG" = apk ]; then
	apk info -e zapret2 >/dev/null 2>&1 && INSTALLED=1
else
	opkg list-installed 2>/dev/null | grep -q '^zapret2 ' && INSTALLED=1
fi
[ "$INSTALLED" -eq 1 ] || fail 'zapret2 package is not installed — nothing to remove'

info "arch:    ${DISTRIB_ARCH:-unknown}"
info "release: ${DISTRIB_RELEASE:-unknown}"
info "manager: $PKG"

step 'Confirming removal'
warn 'This will remove zapret2, luci-app-zapret2, /etc/config/zapret2 and /opt/zapret2.'
if [ "$CONFIRM" -eq 0 ]; then
	[ -t 0 ] || fail 'no terminal detected — pass --yes for non-interactive removal'
	ask 'Remove Zapret2 now?' || { info 'Cancelled'; exit 0; }
else
	info 'Confirmation: --yes'
fi

step 'Saving configuration'
BACKUP_PATH=''
if [ "$BACKUP" = no ]; then
	warn 'Backup skipped (--no-backup)'
elif [ "$BACKUP" = auto ] && [ "$CONFIRM" -eq 1 ] && [ ! -t 0 ]; then
	BACKUP=yes
elif [ "$BACKUP" = auto ]; then
	if ask 'Save configuration files before removal?'; then BACKUP=yes; else BACKUP=no; fi
fi
if [ "$BACKUP" = yes ]; then
	set --
	for p in etc/config/zapret2 opt/zapret2/config opt/zapret2/ipset; do
		[ -e "/$p" ] && set -- "$@" "$p"
	done
	for f in /opt/zapret2/lua/fs-*.lua; do
		[ -f "$f" ] && set -- "$@" "${f#/}"
	done
	if [ "$#" -gt 0 ]; then
		BACKUP_PATH="/tmp/zapret2-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
		if tar -czf "$BACKUP_PATH" -C / "$@" 2>/dev/null; then
			info "backup: $BACKUP_PATH"
		else
			warn 'backup failed — continuing without it'
			rm -f "$BACKUP_PATH"
			BACKUP_PATH=''
		fi
	else
		warn 'no configuration files found to back up'
	fi
fi

step 'Stopping and disabling service'
[ -x /etc/init.d/zapret2 ] && {
	/etc/init.d/zapret2 stop >/dev/null 2>&1 || true
	/etc/init.d/zapret2 disable >/dev/null 2>&1 || true
}
info 'service stopped'

step 'Removing packages'
if [ "$PKG" = apk ]; then
	apk del luci-app-zapret2 zapret2 >/dev/null 2>&1 || {
		warn 'apk del returned an error, continuing with file cleanup'
	}
else
	opkg remove luci-app-zapret2 zapret2 >/dev/null 2>&1 || {
		warn 'opkg remove returned an error, continuing with file cleanup'
	}
fi
info 'packages removed'

step 'Removing residual files'
rm -rf /opt/zapret2
rm -f /etc/config/zapret2 /etc/config/zapret2-opkg /etc/config/zapret2.apk-new
rm -f /etc/config/zapret2.bak* /etc/config/zapret2-*
rm -f /etc/rc.d/*zapret2* /etc/uci-defaults/*zapret2*
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache/* 2>/dev/null || true
info 'residual files removed'

step 'Restarting firewall'
[ -x /etc/init.d/firewall ] && /etc/init.d/firewall restart >/dev/null 2>&1 || true
info 'firewall restarted'

step 'Verifying'
NFQ=0
for p in /proc/[0-9]*; do
	c=$(cat "$p/comm" 2>/dev/null || true)
	[ "$c" = nfqws2 ] && NFQ=$((NFQ + 1))
done
LEFT=0
if [ "$PKG" = apk ]; then
	apk info -e zapret2 >/dev/null 2>&1 && LEFT=$((LEFT + 1))
	apk info -e luci-app-zapret2 >/dev/null 2>&1 && LEFT=$((LEFT + 1))
else
	opkg list-installed 2>/dev/null | grep -q '^zapret2 ' && LEFT=$((LEFT + 1))
	opkg list-installed 2>/dev/null | grep -q '^luci-app-zapret2 ' && LEFT=$((LEFT + 1))
fi
[ -e /etc/init.d/zapret2 ] && LEFT=$((LEFT + 1))
[ -e /opt/zapret2 ] && LEFT=$((LEFT + 1))

if [ "$NFQ" -eq 0 ] && [ "$LEFT" -eq 0 ]; then
	line '='
	printf '%b\n' "${GREEN}  DONE: Zapret2 полностью удалён${NC}"
	[ -n "$BACKUP_PATH" ] && printf '%b\n' "${CYAN}  backup: $BACKUP_PATH${NC}"
	line '='
else
	warn "leftover processes=$NFQ leftover objects=$LEFT — check manually"
fi

rm -f /tmp/zapret2-uninstall.sh
exit 0

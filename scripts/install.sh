#!/bin/sh
# Universal installer for zapret2-openwrt-routerich.
# Runs directly on the OpenWrt router.
#
# One-liner:
#   wget -O /tmp/zapret2-install.sh \
#     https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/install.sh \
#     && sh /tmp/zapret2-install.sh
#
# Alternative:
#   curl -fsSL -o /tmp/zapret2-install.sh \
#     https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/install.sh \
#     && sh /tmp/zapret2-install.sh
#
# Options:
#   --install    install while keeping current configuration (non-interactive)
#   --update     alias for --install
#   --clean      clean install (remove leftovers; ask about backup in TTY)
#   --backup     force config backup before clean install (default with --yes --clean: no)
#   --no-backup  skip backup prompt entirely
#   --yes        do not ask for menu confirmation
#   [tag]        release tag to install (default: latest GitHub release)
#   --version <tag>
#
# In interactive mode you can choose both the release version and the mode.

set -eu

REPO='ewgen198409/zapret2-openwrt-routerich'
RAW="https://raw.githubusercontent.com/$REPO/main/scripts/install.sh"
API="https://api.github.com/repos/$REPO"
GH_MIRRORS="${GH_MIRRORS:-gh-proxy.org gh.llkk.cc ghproxy.net}"
LAST_SOURCE='direct'

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

TMP=''
START_TS=$(date +%s)
BACKUP_PATH=''
VERSION=''
MODE=''
CONFIRM=0
BACKUP=auto

line() { printf '%*s\n' 64 '' | tr ' ' "$1"; }
header() {
	line '='
	printf '%b\n' "${BLUE}  zapret2-openwrt-routerich  |  universal installer${NC}"
	printf '%b\n' "${CYAN}  repo: https://github.com/$REPO${NC}"
	printf '%b\n' "${CYAN}  raw:  $RAW${NC}"
	line '='
}
info() { printf '%b\n' "${GREEN}[*]${NC} $*"; }
warn() { printf '%b\n' "${YELLOW}[!]${NC} $*"; }
fail() { printf '%b\n' "${RED}[x]${NC} $*" >&2; exit 1; }

bar() {
	_pct=$1; _msg=$2; _width=28
	[ "$_pct" -lt 0 ] 2>/dev/null && _pct=0
	[ "$_pct" -gt 100 ] 2>/dev/null && _pct=100
	_filled=$(( _pct * _width / 100 ))
	_empty=$(( _width - _filled ))
	printf '\r\033[K  ['
	_i=0
	while [ "$_i" -lt "$_filled" ]; do printf '#'; _i=$((_i + 1)); done
	_i=0
	while [ "$_i" -lt "$_empty" ]; do printf '-'; _i=$((_i + 1)); done
	printf '] %3d%%  %s\033[K' "$_pct" "$_msg"
	return 0
}

TOTAL=8
STEP=0
STEP_TS=$(date +%s)
step() {
	if [ "$STEP" -gt 0 ]; then
		_now=$(date +%s)
		printf '%b\n' "${CYAN}      stage time: $(( _now - STEP_TS ))s${NC}"
	fi
	STEP=$((STEP + 1))
	STEP_TS=$(date +%s)
	bar $(( STEP * 100 / TOTAL )) "$1"
	printf '\n'
}

subbar() {
	printf '    '
	bar "$1" "$2"
	[ "$1" -ge 100 ] && printf '\n'
	return 0
}

menu_header() {
	printf '\n'
	line '-'
	printf '%b\n' "${BLUE}  $1${NC}"
	line '-'
}
menu_item() {
	printf '%b\n' "  ${CYAN}$1)${NC}  $2"
}

ask() {
	printf '%b\n' "${YELLOW}[?]${NC} $1 [Y/n] "
	read -r _ans
	case "$_ans" in
		''|y|Y|yes|YES|Yes) return 0 ;;
		*) return 1 ;;
	esac
}

fetch() {
	_url="$1"; _out="$2"
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --max-time 300 -o "$_out" "$_url"
	else
		wget -q -O "$_out" "$_url"
	fi
}

fetch_ok() {
	_f="$1"; _kind="$2"
	[ -s "$_f" ] || return 1
	head -c 1024 "$_f" 2>/dev/null | grep -qiE '<(!doctype|html|head|body)' && return 1
	if [ "$_kind" = api ]; then
		head -c 512 "$_f" 2>/dev/null | grep -q '"message":' && return 1
	fi
	case "$_f" in
		*.ipk) gzip -t "$_f" 2>/dev/null || return 1 ;;
	esac
	return 0
}

# Try direct GitHub first, then gh-proxy mirrors. Usable for both API and
# release asset URLs. Override the mirror list with GH_MIRRORS="...".
fetch_mirrored() {
	_origin="$1"; _out="$2"; _kind="${3:-asset}"
	rm -f "$_out"
	if fetch "$_origin" "$_out" 2>/dev/null && fetch_ok "$_out" "$_kind"; then
		LAST_SOURCE='direct'
		return 0
	fi
	for _m in $GH_MIRRORS; do
		_try="https://$_m/$_origin"
		if fetch "$_try" "$_out" 2>/dev/null && fetch_ok "$_out" "$_kind"; then
			LAST_SOURCE="$_m"
			warn "used mirror: $_m"
			return 0
		fi
	done
	rm -f "$_out"
	return 1
}

fmt_size() {
	_b=$(wc -c < "$1" 2>/dev/null || echo 0)
	if [ "$_b" -ge 1048576 ] 2>/dev/null; then
		awk -v b="$_b" 'BEGIN { printf "%.1f MiB", b / 1048576 }'
	elif [ "$_b" -ge 1024 ] 2>/dev/null; then
		awk -v b="$_b" 'BEGIN { printf "%.1f KiB", b / 1024 }'
	else
		printf '%s B' "$_b"
	fi
}

cleanup_tmp() {
	[ -n "$TMP" ] && rm -rf "$TMP"
}
trap 'cleanup_tmp' EXIT HUP INT TERM

# ---------------------------------------------------------------- arguments
_next_ver=0
for a in "$@"; do
	if [ "$_next_ver" = 1 ]; then
		VERSION="$a"; _next_ver=0; continue
	fi
	case "$a" in
		--install|--update) MODE='install' ;;
		--clean) MODE='clean' ;;
		--backup) BACKUP=yes ;;
		--no-backup) BACKUP=no ;;
		--yes) CONFIRM=1 ;;
		--version) _next_ver=1 ;;
		-*) warn "unknown option: $a" ;;
		*) VERSION="$a" ;;
	esac
done
[ "$_next_ver" = 0 ] || fail '--version requires a tag'

header
step 'Detecting router'

[ -f /etc/openwrt_release ] || fail '/etc/openwrt_release not found — is this OpenWrt?'
. /etc/openwrt_release
ARCH="${DISTRIB_ARCH:-}"
REL="${DISTRIB_RELEASE:-unknown}"

if command -v apk >/dev/null 2>&1; then
	PKG=apk
	EXT=apk
elif command -v opkg >/dev/null 2>&1; then
	PKG=opkg
	EXT=ipk
else
	fail 'neither apk nor opkg found'
fi

case "$ARCH" in
	aarch64_cortex-a53|x86_64|mipsel_24kc) ;;
	'') fail 'cannot detect architecture from /etc/openwrt_release' ;;
	*) warn "unlisted architecture '$ARCH' — will try assets named zapret2_${ARCH}.${EXT}" ;;
esac

ZAPRET_ASSET="zapret2_${ARCH}.${EXT}"
LUCI_ASSET="luci-app-zapret2.${EXT}"
info "arch:    $ARCH"
info "release: $REL"
info "manager: $PKG (.${EXT})"
info "assets:  $ZAPRET_ASSET, $LUCI_ASSET"

TMP=$(mktemp -d /tmp/zapret2-install.XXXXXX) || fail 'cannot create temp dir'
RELEASES_JSON="$TMP/releases.json"

step 'Choosing release version'

resolve_latest_tag() {
	if fetch_mirrored "$API/releases/latest" "$TMP/latest.json" api; then
		sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' "$TMP/latest.json" | head -1
		return 0
	fi
	if command -v curl >/dev/null 2>&1; then
		_u="https://github.com/$REPO/releases/latest"
		for _m in '' $GH_MIRRORS; do
			[ -z "$_m" ] || _u="https://$_m/$_u"
			_t=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$_u" 2>/dev/null |
				sed 's#.*/tag/##')
			case "$_t" in
				v*|*[0-9]*)
					LAST_SOURCE="${_m:-direct}"
					[ -z "$_m" ] || warn "used mirror: $_m"
					printf '%s' "$_t"
					return 0
					;;
			esac
			[ -z "$_m" ] || _u="https://github.com/$REPO/releases/latest"
		done
	fi
	return 0
}

LATEST_TAG=''
if [ -z "$VERSION" ] && [ -t 0 ] && [ "$CONFIRM" -eq 0 ]; then
	subbar 0 'fetching release list (GitHub + mirrors)'
	if fetch_mirrored "$API/releases?per_page=5" "$RELEASES_JSON" api; then
		awk '
			/"tag_name":/ {
				s = $0
				sub(/.*"tag_name": *"/, "", s)
				sub(/".*/, "", s)
				if (s != "" && !seen[s]++) print s
			}' "$RELEASES_JSON" > "$TMP/tags.txt"
	fi
	subbar 100 "release list received from $LAST_SOURCE"
	if [ -s "$TMP/tags.txt" ]; then
		LATEST_TAG=$(head -1 "$TMP/tags.txt")
		menu_header 'Выбор версии Zapret2'
		_i=0
		while IFS= read -r _t; do
			_i=$((_i + 1))
			[ "$_i" -gt 5 ] && break
			if [ "$_i" = 1 ]; then
				menu_item "$_i" "$_t  (последняя)"
			else
				menu_item "$_i" "$_t"
			fi
		done < "$TMP/tags.txt"
		menu_item 0 'Ввести тег вручную'
		printf '\n'
		printf '%b\n' "${YELLOW}[?]${NC} Выберите версию [1]: "
		read -r _choice
		case "$_choice" in
			''|1) VERSION="$LATEST_TAG" ;;
			0)
				printf '%b\n' "${YELLOW}[?]${NC} Введите тег (например v1.0.8): "
				read -r VERSION
				;;
			*[!0-9]*) fail 'invalid release selection' ;;
			*)
				VERSION=$(sed -n "${_choice}p" "$TMP/tags.txt")
				;;
		esac
		[ -n "$VERSION" ] || fail 'empty release tag'
	else
		warn 'GitHub API unavailable — using latest release'
		VERSION="$(resolve_latest_tag)"
	fi
fi

if [ -z "$VERSION" ]; then
	VERSION="$(resolve_latest_tag)"
fi
[ -n "$VERSION" ] || fail 'cannot resolve release tag; pass it as an argument'
LATEST_TAG="${LATEST_TAG:-$VERSION}"
info "version: $VERSION (latest: $LATEST_TAG)"

step 'Selecting installation mode'
if [ -z "$MODE" ]; then
	if [ -t 0 ] && [ "$CONFIRM" -eq 0 ]; then
		menu_header 'Режим установки'
		menu_item 1 'Установка / обновление Zapret2 (без очистки; текущие настройки не трогаются)'
		menu_item 2 'Чистая переустановка Zapret2 (удаление хвостов)'
		printf '\n'
		printf '%b\n' "${YELLOW}[?]${NC} Выберите режим [1]: "
		read -r _m
		case "$_m" in
			''|1) MODE=install ;;
			2) MODE=clean ;;
			*) fail 'invalid installation mode' ;;
		esac
	else
		MODE=install
	fi
fi
info "mode:    $MODE"

# Clean reinstall has two extra stages (backup + restore).
if [ "$MODE" = clean ]; then
	TOTAL=10
	bar $(( STEP * 100 / TOTAL )) 'Selecting installation mode'
	printf '\n'
fi

if [ "$MODE" = clean ]; then
	if [ "$BACKUP" = yes ]; then
		info 'clean reinstall: configuration will be backed up and restored'
	elif [ "$BACKUP" = no ]; then
		warn 'clean reinstall without backup: package defaults will be used'
	elif [ -t 0 ] && [ "$CONFIRM" -eq 0 ]; then
		menu_header 'Чистая переустановка: конфигурация'
		menu_item 1 'Без бэкапа — удалить хвосты и поставить дефолты из пакета'
		menu_item 2 'С бэкапом — сохранить и восстановить текущую конфигурацию после установки'
		printf '\n'
		printf '%b\n' "${YELLOW}[?]${NC} Выберите вариант [1]: "
		read -r _b
		case "$_b" in
			''|1) BACKUP=no; warn 'no backup: package defaults will be used' ;;
			2) BACKUP=yes ;;
			*) fail 'invalid backup selection' ;;
		esac
	else
		BACKUP=no
		warn 'non-interactive clean install: no backup (pass --backup to save and restore config)'
	fi
fi

# ---------------------------------------------------------------- download
step 'Downloading packages'
BASE_URL="https://github.com/$REPO/releases/download/$VERSION"
ZPKG="$TMP/$ZAPRET_ASSET"
LPKG="$TMP/$LUCI_ASSET"

download_one() {
	_url="$1"; _out="$2"; _label="$3"; _idx="$4"; _total="$5"
	subbar 0 "[$_idx/$_total] GET $_label"
	if ! fetch_mirrored "$_url" "$_out" asset; then
		subbar 0 "[$_idx/$_total] GET $_label — FAILED"
		fail "download failed: $_url (checked direct + mirrors; tag $VERSION, arch $ARCH)"
	fi
	_source="$LAST_SOURCE"
	subbar 100 "[$_idx/$_total] $_label  ($(fmt_size "$_out"), $_source)"
}

download_one "$BASE_URL/$ZAPRET_ASSET" "$ZPKG" "$ZAPRET_ASSET" 1 2
download_one "$BASE_URL/$LUCI_ASSET" "$LPKG" "$LUCI_ASSET" 2 2
info 'all packages downloaded to router'

# ---------------------------------------------------------------- backup
if [ "$MODE" = clean ]; then
	step 'Configuration backup'
	if [ "$BACKUP" = yes ]; then
		set --
		for p in etc/config/zapret2 opt/zapret2/ipset; do
			[ -e "/$p" ] && set -- "$@" "$p"
		done
		for f in /opt/zapret2/lua/fs-*.lua \
		         /opt/zapret2/init.d/openwrt/custom.d/*.sh \
		         /opt/zapret2/files/fake/*.bin; do
			[ -f "$f" ] && set -- "$@" "${f#/}"
		done
		if [ "$#" -gt 0 ]; then
			BACKUP_PATH="/tmp/zapret2-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
			subbar 0 'creating configuration archive'
			if tar -czf "$BACKUP_PATH" -C / "$@" 2>/dev/null; then
				subbar 100 "backup: $BACKUP_PATH ($(fmt_size "$BACKUP_PATH"), $# paths)"
			else
				fail 'cannot create backup archive'
			fi
		else
			warn 'nothing to back up'
		fi
	else
		info 'no backup: package defaults will be used'
	fi
fi

# ---------------------------------------------------------------- cleanup
step 'Preparing system'
if [ "$MODE" = clean ]; then
	subbar 10 'stopping and disabling service'
	[ -x /etc/init.d/zapret2 ] && {
		/etc/init.d/zapret2 stop >/dev/null 2>&1 || true
		/etc/init.d/zapret2 disable >/dev/null 2>&1 || true
	}
	subbar 35 'removing old packages'
	if [ "$PKG" = apk ]; then
		apk del luci-app-zapret2 zapret2 >/dev/null 2>&1 || true
	else
		opkg remove luci-app-zapret2 zapret2 >/dev/null 2>&1 || true
	fi
	subbar 65 'removing leftover files'
	rm -rf /opt/zapret2
	rm -f /etc/config/zapret2 /etc/config/zapret2-opkg /etc/config/zapret2.apk-new
	rm -f /etc/config/zapret2.bak* /etc/config/zapret2-*
	rm -f /etc/rc.d/*zapret2* /etc/uci-defaults/*zapret2*
	subbar 100 'leftovers removed'
else
	subbar 20 'stopping service before install'
	[ -x /etc/init.d/zapret2 ] && /etc/init.d/zapret2 stop >/dev/null 2>&1 || true
	subbar 100 'current configuration kept'
fi

# ---------------------------------------------------------------- install
step 'Installing packages'
subbar 20 'installing from local files'
if [ "$PKG" = apk ]; then
	if ! apk add --allow-untrusted --force-non-repository --force-reinstall \
		--force-overwrite "$ZPKG" "$LPKG" > "$TMP/install.log" 2>&1; then
		cat "$TMP/install.log" >&2
		fail 'apk install failed'
	fi
else
	if ! opkg install --force-reinstall "$ZPKG" "$LPKG" > "$TMP/install.log" 2>&1; then
		cat "$TMP/install.log" >&2
		fail 'opkg install failed'
	fi
fi
subbar 100 'packages installed'

# ---------------------------------------------------------------- restore
if [ "$MODE" = clean ]; then
	step 'Restoring configuration'
	if [ -n "$BACKUP_PATH" ] && [ -f "$BACKUP_PATH" ]; then
		subbar 20 'extracting saved files'
		tar -xzf "$BACKUP_PATH" -C /
		subbar 100 "restored from $BACKUP_PATH"
	else
		info 'using package defaults'
	fi
fi

# ---------------------------------------------------------------- activate
step 'Applying configuration and starting service'
subbar 15 'generating runtime config'
/opt/zapret2/init.d/openwrt/uci2config >/dev/null 2>&1 || fail 'uci2config failed'
subbar 45 'enabling service'
/etc/init.d/zapret2 enable >/dev/null 2>&1 || true
subbar 75 'starting service'
/etc/init.d/zapret2 start >/dev/null 2>&1 || fail 'service failed to start'
sleep 2
subbar 100 'service started'

# ---------------------------------------------------------------- verify
step 'Verifying'
NFQ=0
for p in /proc/[0-9]*; do
	c=$(cat "$p/comm" 2>/dev/null || true)
	[ "$c" = nfqws2 ] && NFQ=$((NFQ + 1))
done
STATUS="$(/etc/init.d/zapret2 status 2>&1 || true)"
VALIDATE="$(/usr/bin/zapret2 validate-strategies 2>/dev/null || echo '{}')"
CFGERR=$(cat /tmp/zapret2/config-error 2>/dev/null || echo NONE)
[ "$NFQ" -gt 0 ] || fail "no nfqws2 process running ($STATUS)"
[ "$CFGERR" = NONE ] || fail "config error: $CFGERR"
subbar 100 "instances=$NFQ  validate=$VALIDATE"
info "status: $STATUS"

TOTAL_SEC=$(( $(date +%s) - START_TS ))
line '='
printf '%b\n' "${GREEN}  DONE: Zapret2 $VERSION installed (${MODE})${NC}"
[ -n "$BACKUP_PATH" ] && printf '%b\n' "${CYAN}  backup: $BACKUP_PATH${NC}"
printf '%b\n' "${CYAN}  elapsed: ${TOTAL_SEC}s${NC}"
line '='

rm -f /tmp/zapret2-install.sh
exit 0

#!/bin/bash
# Rebuild the strategy finder binaries from finder-src/.
#
# x86_64: nightly Rust with rust-src (build-std).
# mipsel_24kc: additionally needs an OpenWrt 24.10 SDK staging_dir toolchain.
#
# Usage:
#   SDK=/path/to/openwrt-sdk/staging_dir/toolchain-mipsel_24kc_gcc-13.3.0_musl \
#       bash scripts/build-finder.sh
# Without SDK only the x86_64 binary is rebuilt.
set -eo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/finder-src"
TOOLCHAIN='nightly-2026-10-11'

cd "$SRC"
cargo "+$TOOLCHAIN" build --release --target x86_64-unknown-linux-musl \
	-Z build-std=std,panic_abort
install -m755 target/x86_64-unknown-linux-musl/release/zapret2-finder \
	"$ROOT/helpers/x86_64/zapret2-finder.bin"

if [ -n "${SDK:-}" ]; then
	[ -x "$SDK/bin/mipsel-openwrt-linux-musl-gcc" ] || {
		echo "SDK does not contain mipsel-openwrt-linux-musl-gcc" >&2
		exit 1
	}
	CARGO_TARGET_MIPSEL_UNKNOWN_LINUX_MUSL_LINKER="$SDK/bin/mipsel-openwrt-linux-musl-gcc" \
		cargo "+$TOOLCHAIN" build --release --target mipsel-unknown-linux-musl \
		-Z build-std=std,panic_abort
	install -m755 target/mipsel-unknown-linux-musl/release/zapret2-finder \
		"$ROOT/helpers/mipsel_24kc/zapret2-finder.bin"
fi

echo 'Finder binaries updated.'

#!/bin/sh
# Reset zapret2 configuration to package defaults
uci -q revert zapret2
uci import zapret2 < /opt/zapret2/defaults/zapret2.uci && uci commit zapret2
/opt/zapret2/init.d/openwrt/uci2config >/dev/null 2>&1

# zapret2-openwrt-routerich

Сборка **zapret2 (nfqws2)** для OpenWrt с **полным LuCI-интерфейсом от Routerich** и
совместимым с ним управлением через UCI.

Движок берётся из [bol-van/zapret2](https://github.com/bol-van/zapret2) (через
репозиторий [1andrevich/zapret2-openwrt](https://github.com/1andrevich/zapret2-openwrt)),
а обвязка и веб-интерфейс — из пакетов Routerich `1.0.7-r2`.

## Поддерживаемые архитектуры

| Архитектура | bin_subdir upstream |
|---|---|
| `aarch64_cortex-a53` | `linux-arm64` |
| `x86_64` | `linux-x86_64` |
| `mipsel_24kc` | `linux-mipsel` |

Версия `luci-app-zapret2` всегда равна версии `zapret2` (см. `zapret2/Makefile`).
Она подставляется в `version.json` и `main.js` на этапе сборки.

## Что внутри

- `zapret2/` — Makefile Андреича с пином версии/коммита上游 (используется CI и `watch-upstream.yml`);
- `routerich/` — UCI-схема (`defaults/zapret2.uci`), `uci2config`, обновлённый `/etc/init.d/zapret2`,
  дополнительные списки, скрипты и блоблы из пакета Routerich;
- `luci-app-zapret2/` — исходники полного LuCI Routerich (JS/CSS/JSON/lmo);
- `helpers/generic/zapret2` — свой POSIX-shell менеджер вместо проприетарного
  `/usr/bin/zapret2` (`scripts list|apply`, `genconfig`, `reset`, `status`, `dump`,
  `patch-apply/revert`). Работает на любой архитектуре;
- `helpers/aarch64/zapret2-finder.bin` — finder из пакета Routerich: понимает все
  флаги нашего LuCI, включая `--tcp16` и `--preset`;
- `helpers/x86_64/`, `helpers/mipsel_24kc/` — finder от `alex0310/zapret2-openwrt`
  (MIT, версия 1.0.1-r1). `helpers/generic/zapret2-finder` — обёртка, отсекающая
  неподдерживаемые этой версией флаги `--tcp16`, `--preset`, `--strategy-jobs`;
- `helpers/generic/zapret2-payloadgen` — заглушка: генератор блобов не имеет
  открытого исходника и не используется ни на одной архитектуре, поэтому LuCI
  сам скрывает вкладку. Готовые блоб-файлы из пакета остаются на месте. Классический
  `blockcheck2.sh` работает везде.

## Сборка

CI собирает артефакты автоматически при пуше в `main` и публикует их в Release.
Локально (нужны `fakeroot`, `ipkg-build`, `apk`):

```sh
VERSION=$(grep -E '^PKG_VERSION' zapret2/Makefile | head -1 | cut -d: -f2 | tr -d '= ')
wget -q "https://github.com/bol-van/zapret2/releases/download/v${VERSION}/zapret2-v${VERSION}-openwrt-embedded.tar.gz" -O emb.tar.gz
mkdir -p emb && tar xzf emb.tar.gz -C emb --strip-components=1
bash .github/build-zapret2.sh "$VERSION" "$PWD/emb" linux-arm64 aarch64_cortex-a53
bash .github/build-zapret2.sh "$VERSION" "$PWD/emb" linux-x86_64 x86_64
bash .github/build-zapret2.sh "$VERSION" "$PWD/emb" linux-mipsel mipsel_24kc
bash .github/build-luci-zapret2.sh "$VERSION"
bash .github/smoke-test.sh .github/out "$VERSION"
```

## Установка

Проверьте архитектуру:

```sh
. /etc/openwrt_release && echo "$DISTRIB_ARCH"
```

OpenWrt 24.10 (opkg):

```sh
opkg update
opkg install zapret2_<arch>.ipk luci-app-zapret2.ipk
```

OpenWrt 25.12 (apk):

```sh
apk add --allow-untrusted zapret2_<arch>.apk luci-app-zapret2.apk
```

Настройка: **LuCI → Службы → Zapret2**. Сервис включается при установке через
`uci-defaults`.

## Ограничения

- Вкладка «Генератор полезной нагрузки» скрыта на всех архитектурах.
- Вкладка «Поиск стратегий» работает везде, но на `x86_64`/`mipsel_24kc`
  используется более старый helper: режимы `tcp16` и `preset` откатываются
  к встроенному набору стратегий. На `aarch64_cortex-a53` доступны все режимы.

## Источники и лицензии

- `bol-van/zapret2` — MIT;
- `1andrevich/zapret2-openwrt` — исходная сборка и CI (MIT);
- `alex0310/zapret2-openwrt` — finder для x86_64/mipsel и Rust-исходники (MIT);
- `Routerich` —LuCI и UCI-обвязка (используются по лицензии upstream);
- shell-хелпер и адаптация —MIT.

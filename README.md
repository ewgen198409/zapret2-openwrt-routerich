# zapret2-openwrt-routerich
!!! Сборка обновляется автоматически при внесении изменений, при этом версия пакета не изменяется(привязана к версии zapret2). Поэтому обращаем внимание на дату сборки пакетов.

!!! Очень много работал и тестировал пакеты один. Если что-то обнаружили - давайте обратную связь, по возможности все исправим.

!!! Это просто Zapret2 с удобным интерфейсом для настройки. Все что в нем сделано - призвано помочь и упростить, а не сделать за вас всё. Все что требуется добавлено. остальное (подбор стратегий для себя, для ютубов и всего остального) добываете сами.
    
Сборка **zapret2 (nfqws2)** для OpenWrt с **полным LuCI-интерфейсом от Routerich** и
совместимым с ним управлением через UCI.

Движок берётся из [bol-van/zapret2](https://github.com/bol-van/zapret2) (через
репозиторий [1andrevich/zapret2-openwrt](https://github.com/1andrevich/zapret2-openwrt)),
а обвязка и веб-интерфейс — из пакетов Routerich `1.0.8`.

![Загрузки релизов](https://img.shields.io/github/downloads/ewgen198409/zapret2-openwrt-routerich/total?label=downloads&logo=github)

![Скриншот интерфейса Zapret2](docs/screen.jpg)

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
- `zapret2/etc`, `zapret2/opt`, `zapret2/lib` — UCI-схема (`defaults/zapret2.uci`), `uci2config`, обновлённый `/etc/init.d/zapret2`,
  дополнительные списки, скрипты и блоблы из пакета Routerich;
- `luci-app-zapret2/` — исходники полного LuCI Routerich (JS/CSS/JSON/lmo);
- `helpers/generic/zapret2` — свой POSIX-shell менеджер вместо проприетарного
  `/usr/bin/zapret2` (`scripts list|apply`, `genconfig`, `reset`, `status`, `dump`,
  `patch-apply/revert`). Работает на любой архитектуре;
- `finder-src/` — патченый Rust-исходник finder-а (база: `alex0310/zapret2-openwrt`, MIT):
  добавлены `--preset`, `--tcp16`, `--strategy-jobs` (параллельные воркеры),
  поддержка `--blob` и имена блобов без префикса; `scripts/build-finder.sh`
  собирает бинарники;
- `helpers/aarch64/`, `helpers/x86_64/`, `helpers/mipsel_24kc/` — finder-ы,
  собранные из этого исходника;
  `helpers/generic/zapret2-finder` — обёртка: progress-лог каждые 15 с и `--device-check`;
- `helpers/generic/zapret2-payloadgen` — заглушка: генератор блобов не имеет
  открытого исходника и не используется ни на одной архитектуре, поэтому LuCI
  сам скрывает вкладку. Готовые блоб-файлы из пакета остаются на месте. Классический
  `blockcheck2.sh` работает везде.

## Стратегии Flowseal

Кнопка **Flowseal** в разделе стратегий загружает с GitHub список `general*.bat`
репозитория [Flowseal/zapret-discord-youtube](https://github.com/Flowseal/zapret-discord-youtube)
и позволяет выбрать **одну** стратегию для импорта.

Перед применением показывается предупреждение, что текущие стратегии будут удалены,
поэтому рекомендуется сначала нажать **Резервная копия**. В окне отображается
пошаговый прогресс: загрузка `.bat`, разбор блоков `--new`, наследование
`--template`/`--import`, проверка и скачивание блобов, регистрация UCI-секций.
При успехе окно закрывается автоматически, при ошибке остаётся открытым с текстом проблемы.

Особенности адаптации:

- псевдонимы блобов Flowseal маппятся в локальные файлы, недостающие `.bin`
  скачиваются напрямую в `/opt/zapret2/files/fake/` с цепочкой зеркал
  (GitHub raw → jsDelivr → raw.githack);
- `live_tls` заменяется на встроенный `cloned_tls` с `fallback=fake_default_tls`;
- `wssize_compensate`, `wssize_first_retry` и `quic_upgrade` поддерживаются
  через модули `lua/fs-wssize-compensate.lua`, `lua/fs-wssize-retry.lua`
  и `lua/fs-quic-upgrade.lua`;
- пользовательские списки `*-user.txt` приводятся к нашим UCI-секциям.

Счётчик справа от заголовка таблицы показывает результат проверки стратегий
через `nfqws2 --dry-run` (`СТРАТЕГИИ: 2/2`). Он обновляется после запуска сервиса,
добавления/удаления/копирования стратегии, восстановления бэкапа, импорта Flowseal
и по клику по самой плашке.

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

Универсальный скрипт работает прямо на роутере: сам определяет архитектуру,
версию OpenWrt, `opkg`/`apk` и доступные релизы GitHub. Пакеты сначала
скачиваются в `/tmp` роутера, затем устанавливаются локально; вывод с цветными
этапами и прогресс-барами.

```sh
wget -O /tmp/zapret2-install.sh https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/install.sh && sh /tmp/zapret2-install.sh
```

То же через `curl`:

```sh
curl -fsSL -o /tmp/zapret2-install.sh https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/install.sh && sh /tmp/zapret2-install.sh
```

Если `raw.githubusercontent.com` недоступен напрямую, скачайте сам скрипт
через зеркало (дальше скрипт сам подберёт зеркало для API и пакетов):

```sh
curl -fsSL -o /tmp/zapret2-install.sh https://gh-proxy.org/https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/install.sh && sh /tmp/zapret2-install.sh
```

Альтернативное зеркало для той же команды: `https://ghproxy.net/https://raw.githubusercontent.com/...`.

В интерактивном режиме сначала выбирается **версия** (последняя по умолчанию,
список последних релизов или ручной ввод тега), затем **режим**:

1. **Установка / обновление Zapret2** — сначала пакеты ставятся поверх
   существующей установки; хвосты не удаляются, бэкап не создаётся, текущие
   настройки и файлы просто не трогаются.
2. **Чистая переустановка Zapret2** — сначала удаляются хвосты, затем
   предлагается подменю:
   - **без бэкапа** — удалить хвосты и поставить дефолты из пакета;
   - **с бэкапом** — сохранить конфигурацию в `/tmp/zapret2-backup-*.tar.gz`
     и **восстановить** её после установки.

Неинтерактивные примеры:

```sh
sh /tmp/zapret2-install.sh --yes                          # последняя версия, установка с сохранением конфига
sh /tmp/zapret2-install.sh --yes --clean                  # чистая установка без бэкапа
sh /tmp/zapret2-install.sh --yes --clean --backup         # чистая установка + бэкап и восстановление
sh /tmp/zapret2-install.sh --version v1.0.8 --yes         # конкретный релиз
sh /tmp/zapret2-install.sh v1.0.8 --clean --yes --backup
```

Алиасы: `--install` = обычная установка, `--update` = его алиас, `--clean` =
чистая установка, `--no-backup` отключает бэкап.

Если GitHub API или `github.com` недоступны напрямую, скрипт автоматически
пробует зеркала `gh-proxy.org`, `gh.llkk.cc`, `ghproxy.net`. Список можно
переопределить: `GH_MIRRORS="my.proxy.example gh-proxy.org" sh /tmp/zapret2-install.sh`.

Ручная установка (если нужна без скрипта):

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

## Полное удаление

Универсальный скрипт работает прямо на роутере, сам определяет `opkg`/`apk`,
спрашивает подтверждение и предлагает сохранить конфигурацию перед удалением.
Не трогает обычный Zapret (не Zapret2), если он установлен отдельно.

```sh
wget -O /tmp/zapret2-uninstall.sh https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/uninstall.sh && sh /tmp/zapret2-uninstall.sh
```

То же через `curl`:

```sh
curl -fsSL -o /tmp/zapret2-uninstall.sh https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/uninstall.sh && sh /tmp/zapret2-uninstall.sh
```

Через зеркало, если `raw.githubusercontent.com` недоступен:

```sh
curl -fsSL -o /tmp/zapret2-uninstall.sh https://gh-proxy.org/https://raw.githubusercontent.com/ewgen198409/zapret2-openwrt-routerich/main/scripts/uninstall.sh && sh /tmp/zapret2-uninstall.sh
```

Для неинтерактивного запуска (`--yes` подтверждает удаление; бэкап при этом
создаётся по умолчанию, а `--no-backup` его отключает):

```sh
sh /tmp/zapret2-uninstall.sh --yes
sh /tmp/zapret2-uninstall.sh --yes --no-backup
```

Скрипт удаляет пакеты `zapret2` и `luci-app-zapret2`, останавливает сервис,
чистит `/etc/config/zapret2*`, `/opt/zapret2`, init-ссылки и кэш LuCI, затем
перезапускает firewall и проверяет результат. Если перед удалением был выбран
бэкап, скрипт печатает путь к архиву в `/tmp/zapret2-backup-*.tar.gz`.

## Ограничения

- Вкладка «Генератор полезной нагрузки» скрыта на всех архитектурах.
- Все режимы «Поиска стратегий» (`builtin`, 5 пресетов, `tcp16`, свои домены,
  тест стратегии) работают на всех трёх архитектурах. На всех трёх используется
  бинарник, собранный из `finder-src/`.

## Пересборка finder-а

```sh
# x86_64 (нужен nightly-2026-10-11 + rust-src)
bash scripts/build-finder.sh

# mipsel_24kc (дополнительно нужен SDK OpenWrt 24.10.5 ramips/mt76x8)
SDK=/path/to/openwrt-sdk/staging_dir/toolchain-mipsel_24kc_gcc-13.3.0_musl \
  bash scripts/build-finder.sh

# aarch64_cortex-a53 (SDK OpenWrt 24.10.5 armsr/armv8)
AARCH64_SDK=/path/to/openwrt-sdk/staging_dir/toolchain-aarch64_generic_gcc-13.3.0_musl \
  bash scripts/build-finder.sh
```

## Источники и лицензии

- `bol-van/zapret2` — MIT;
- `1andrevich/zapret2-openwrt` — исходная сборка и CI (MIT);
- `alex0310/zapret2-openwrt` — finder для x86_64/mipsel и Rust-исходники (MIT);
- `Routerich` —LuCI и UCI-обвязка (используются по лицензии upstream);
- shell-хелпер и адаптация —MIT.

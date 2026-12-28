# Сборка и запуск

Основное приложение находится в `src-tauri/` (Rust/SQLite) и `web/` (интерфейс). Команды выполняются из корня репозитория.

Нужны Rust 1.101.0, Node.js 22+, Python 3 и системные зависимости Tauri. Windows: MSVC Build Tools и WebView2. Linux: GTK3, WebKitGTK 4.1, OpenSSL, librsvg, patchelf, pkg-config. CI использует Ubuntu 24.04 и Windows Server 2022.

```sh
python3 tools/make_fixtures.py
python3 tools/make_clipboard_fixtures.py
npm ci
node build-web.cjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo build --locked --manifest-path src-tauri/Cargo.toml
node tests/data-browser.cjs
```

Браузерный сценарий использует `/usr/bin/chromium`; другой путь можно передать в NOTENTICA_CHROMIUM. Его `--no-sandbox` нужен только для тестового запуска от root, это не параметр приложения. Остальные целевые проверки — [TESTING.md](TESTING.md).

Запуск на отдельной синтетической базе:

```sh
src-tauri/target/debug/notentica-web-prototype --data-dir artifacts/manual-data --import fixtures/sample.zip
```

Проверка настоящего WebKitGTK без GPU:

```sh
env WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 GDK_BACKEND=x11 \
  xvfb-run -a -s '-screen 0 1280x900x24 -extension GLX' dbus-run-session -- \
  src-tauri/target/debug/notentica-web-prototype \
  --data-dir artifacts/tauri-smoke-data --import fixtures/sample.zip \
  --smoke-output "$PWD/artifacts/web-editor-webkit.json"
```

Для установщиков сначала собрать уведомления зависимостей, затем пакет:

```sh
python3 tools/collect_licenses.py
node node_modules/@tauri-apps/cli/tauri.js build --config src-tauri/tauri.bundle.conf.json --bundles deb -- --locked
python3 tools/prepare_installer_artifacts.py linux-x64
```

Windows: заменить `deb` на `nsis`, а `linux-x64` на `windows-x64`. В Windows-артефакт также включается portable ZIP. Лицензии находятся внутри пакетов. Подробнее — [поставка](DISTRIBUTION.md), [portable](PORTABLE.md).

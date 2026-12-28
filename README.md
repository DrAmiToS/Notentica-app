# Notentica — локальные заметки

Офлайн-приложение для Windows и Linux: **Rust + Tauri + SQLite**, интерфейс на русском языке. Текущий кандидат — 0.6.2; публичного пользовательского релиза пока нет.

## Возможности

- Импорт ZIP-выгрузки сервиса с папками и сохранением оригинального HTML.
- HTML-редактор TinyMCE, вставка HTML/Markdown с предпросмотром, таблицы и блоки кода.
- Папки, закрепление, поиск по заголовкам и тексту, вкладки с сохранением сеанса.
- Автосохранение, история версий, Undo по вкладкам, корзина и восстановление.
- Внешние картинки только по запросу: временный просмотр или сохранение в заметку.
- Системная светлая/тёмная тема, очистка оформления и адаптация контраста.
- Ручные и автоматические резервные копии, восстановление, перенос хранилища и HTML-экспорт.

## Скачать и запустить

Пока сборки доступны участникам репозитория в **Actions → Notentica packages → успешный запуск → Artifacts**:

- Windows: `Notentica-windows-x64-setup.exe` или `Notentica-windows-x64-portable.zip`.
- Linux: `Notentica-linux-x64.deb` (базовая среда — Ubuntu 24.04).

Для Windows требуется WebView2 Runtime. В portable он не включён; заметки и настройки по умолчанию находятся в папке `data` рядом с EXE. [Инструкция portable](docs/PORTABLE.md).

[Копии и экспорт](docs/DATA.md) · [Сборка из исходников](docs/BUILD.md) · [Проверки](docs/TESTING.md) · [Правила выпуска](docs/DISTRIBUTION.md)

Запуск без GPU проверен на Windows 10 LTSC/RDP и Linux с программным рендерингом. Это не гарантия совместимости с любым устройством. Перед обновлением сохраняйте резервную копию; не копируйте отдельно файл открытой SQLite-базы.

## Структура проекта

- `src-tauri/` — приложение и хранилище на Rust.
- `web/` — интерфейс и адаптер редактора.
- `tests/` — поддерживаемые проверки интерфейса.
- `tools/` — генерация синтетических примеров, упаковка и сбор уведомлений зависимостей.
- `docs/` — сборка, данные, тестирование, [архитектура](docs/ARCHITECTURE.md) и выпуск.

## Компоненты и лицензии

Код Notentica — [GPL-3.0-or-later](LICENSE). Основные компоненты:

| Компонент | Назначение |
|---|---|
| [Tauri](https://github.com/tauri-apps/tauri) | Окно приложения и интеграция с ОС |
| [rusqlite](https://github.com/rusqlite/rusqlite) / [SQLite](https://sqlite.org/) | Локальная база данных |
| [TinyMCE](https://github.com/tinymce/tinymce) | HTML-редактор, штатный GPL-режим |
| [tinymce-i18n](https://github.com/mklkj/tinymce-i18n) | Русский перевод редактора |
| [DOMPurify](https://github.com/cure53/DOMPurify) | Очистка HTML |
| [Marked](https://github.com/markedjs/marked) | Markdown |
| [Lucide](https://github.com/lucide-icons/lucide) | SVG-иконки |
| [reqwest](https://github.com/seanmonstar/reqwest) / [rustls](https://github.com/rustls/rustls) | Загрузка внешних изображений по запросу |

Windows использует системный WebView2, Linux — GTK/WebKitGTK. Для сборки и проверок используются Node.js, Tauri CLI и [Playwright](https://github.com/microsoft/playwright).

Точные версии зафиксированы в lock-файлах. [Уведомления и лицензии компонентов](THIRD_PARTY_NOTICES.md) включаются внутрь пакетов; отдельно скачивать их в Releases не требуется. [Происхождение иконки приложения](assets/brand/README.md).

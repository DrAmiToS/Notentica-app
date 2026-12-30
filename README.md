# Notentica — заметки

Русскоязычный редактор заметок для Windows, Linux и собственного веб-сервера. Настольное приложение работает офлайн. Серверная версия поддерживает несколько пользователей. Переносите заметки через ZIP, автоматической синхронизации пока нет.

[Руководство пользователя](docs/USER-GUIDE.md) · [Установка веб-версии](server/README.md) · [Обновления](docs/UPDATES.md)

## Возможности

- Импорт ZIP-выгрузки сервиса с папками и сохранением оригинального HTML.
- HTML-редактор TinyMCE, вставка HTML/Markdown с предпросмотром, таблицы, чеклисты и подсветка кода.
- Шрифты, цвета, выравнивание, цитаты; вставка локальных изображений из файла и буфера обмена.
- Папки, закрепление, поиск с переходом к совпадению, вкладки с сохранением сеанса.
- Автосохранение, история версий, Undo по вкладкам, корзина и восстановление.
- Внешние картинки только по запросу: временный просмотр или сохранение в заметку.
- Системная светлая/тёмная тема, масштаб интерфейса, восстановление положения окна, адаптация оформления.
- Ручные и автоматические резервные копии, восстановление, перенос хранилища и HTML-экспорт.

## Скачать и запустить

Готовые сборки доступны на странице [последнего выпуска](https://github.com/DrAmiToS/Notentica-app/releases/latest):

- Windows: [установщик](https://github.com/DrAmiToS/Notentica-app/releases/latest/download/Notentica-windows-x64-setup.exe) или [portable ZIP](https://github.com/DrAmiToS/Notentica-app/releases/latest/download/Notentica-windows-x64-portable.zip).
- Linux: [DEB-пакет](https://github.com/DrAmiToS/Notentica-app/releases/latest/download/Notentica-linux-x64.deb) (базовая среда — Ubuntu 24.04; проверен также Debian 13).

Для Windows требуется WebView2 Runtime. В portable он не включён; заметки и настройки по умолчанию находятся в папке `data` рядом с EXE. [Инструкция portable](docs/PORTABLE.md).

[Начало работы](docs/QUICKSTART.md) · [Описание выпуска](RELEASE.md) · [Копии и экспорт](docs/DATA.md) · [Сборка из исходников](docs/BUILD.md) · [Проверки](docs/TESTING.md) · [Правила выпуска](docs/DISTRIBUTION.md)

Запуск без GPU проверен на Windows 10 LTSC/RDP и Linux с программным рендерингом. Это не гарантия совместимости с любым устройством. Перед обновлением сохраняйте резервную копию; не копируйте отдельно файл открытой SQLite-базы.

## Веб-версия на своём хостинге

Оба архива содержат один и тот же редактор, поддержку SQLite и MySQL, учётные записи, администрирование и резервное копирование. Для выбора архива проверьте, можно ли изменить корневую папку сайта в панели хостинга. В обоих случаях нужны PHP 8.4+ и HTTPS.

| Условия размещения | Скачать | Адрес после установки | Обновление |
|---|---|---|---|
| Можно назначить папку `public/` корнем сайта | [Notentica-web.zip](https://github.com/DrAmiToS/Notentica-app/releases/latest/download/Notentica-web.zip) | `https://notes.example.org/` | Через админку после настройки или вручную |
| Корень сайта закреплён за `public_html/`, доступна папка уровнем выше | [Notentica-web-shared.zip](https://github.com/DrAmiToS/Notentica-app/releases/latest/download/Notentica-web-shared.zip) | `https://example.org/notes/` | Вручную |

[Пошаговая установка, первый вход и настройка cron](server/README.md). Закрытый каталог с данными должен находиться за пределами корня сайта. Если хостинг предоставляет доступ только внутрь `public_html/`, установка Shared в такой конфигурации не поддерживается.

## Структура проекта

- `src-tauri/` — приложение и хранилище на Rust.
- `web/` — интерфейс и адаптер редактора.
- `tests/` — поддерживаемые проверки интерфейса.
- `tools/` — генерация синтетических примеров, упаковка и сбор уведомлений зависимостей.
- `docs/` — сборка, данные, тестирование, [архитектура](docs/ARCHITECTURE.md) и выпуск.

## Развитие

Планируется вход через Google и синхронизация заметок между устройствами через Google. Позже рассматривается возможность подключения собственного сервера синхронизации с авторизацией. Эти возможности пока не реализованы.

## Компоненты и лицензии

Код Notentica — [GPL-3.0-or-later](LICENSE). Основные компоненты:

| Компонент | Назначение |
|---|---|
| [Tauri](https://github.com/tauri-apps/tauri) | Окно приложения и интеграция с ОС |
| [rusqlite](https://github.com/rusqlite/rusqlite) / [SQLite](https://sqlite.org/) | Локальная база данных |
| [TinyMCE](https://github.com/tinymce/tinymce) | HTML-редактор, штатный GPL-режим |
| [tinymce-i18n](https://github.com/mklkj/tinymce-i18n) | Русский перевод редактора |
| [DOMPurify](https://github.com/cure53/DOMPurify) | Очистка HTML |
| [highlight.js](https://github.com/highlightjs/highlight.js) | Локальная подсветка блоков кода без изменения HTML заметки |
| [Marked](https://github.com/markedjs/marked) | Markdown |
| [Lucide](https://github.com/lucide-icons/lucide) | SVG-иконки |
| [reqwest](https://github.com/seanmonstar/reqwest) / [rustls](https://github.com/rustls/rustls) | HTTPS для обновлений и загрузки изображений по запросу |
| [ed25519-dalek](https://github.com/dalek-cryptography/curve25519-dalek/tree/main/ed25519-dalek) | Проверка подписи обновления |

Windows использует системный WebView2, Linux — GTK/WebKitGTK. Для сборки и проверок используются Node.js, Tauri CLI и [Playwright](https://github.com/microsoft/playwright).

Точные версии зафиксированы в lock-файлах. [Уведомления и лицензии компонентов](THIRD_PARTY_NOTICES.md) включаются внутрь пакетов; отдельно скачивать их в Releases не требуется. [Происхождение иконки приложения](assets/brand/README.md).

Владельцу репозитория: [подготовка черновика релиза через Actions](docs/DISTRIBUTION.md#выпуск-через-github). Публикация выполняется вручную после проверки.

## Обратная связь

[Сообщить о проблеме или предложить улучшение](https://github.com/DrAmiToS/Notentica-app/issues/new/choose). Та же ссылка доступна в «Настройки → Инфо». Обращения публичные: используйте вымышленные примеры вместо личных заметок.

[Работа с заметками, резервные копии и восстановление](docs/USER-GUIDE.md)

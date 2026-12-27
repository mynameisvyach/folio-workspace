# Folio Workspace

Основатель проекта — [mynameisvyach](https://github.com/mynameisvyach).

Folio объединяет бесконечную доску, карточки с планировщиком Anki и работу с PDF. Приложение запускает сервер на компьютере и открывает рабочее пространство в браузере.

| Система | Архитектуры | Результат |
| --- | --- | --- |
| Debian / Ubuntu | x64, ARM64 | `.deb` |
| macOS | Apple Silicon (ARM64) | `.dmg` с `Folio.app` |
| Windows | x64, ARM64 | автономный `.exe` |

Готовые пакеты для всех платформ доступны в [GitHub Releases](https://github.com/mynameisvyach/folio-workspace/releases/latest).

## Сборка на своём компьютере

Нужны Python 3.12 и Node.js 24 той же архитектуры, для которой нужен пакет. Собирайте на целевой ОС. Для macOS используйте Mac с Apple Silicon. Для `.deb` используйте Debian или Ubuntu с `dpkg-deb`. Пакет требует версию glibc не ниже версии на компьютере сборки. На macOS для сборки используются `ditto` и `hdiutil`.

Скачайте или клонируйте этот репозиторий и откройте терминал в его корне.

Linux и macOS

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements-build.txt
.venv/bin/python packaging/build.py --check
```

Windows, PowerShell

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-build.txt
.\.venv\Scripts\python.exe packaging\build.py --check
```

Готовый файл появится в папке `dist/`. Флаг `--check` запускает собранный сервер с временной коллекцией и проверяет загрузку интерфейса. Для запуска собранного приложения Python и Node.js отдельно устанавливать не нужно.

## Сборка через GitHub

Сделайте форк, откройте **Actions → Сборка Folio → Run workflow** и запустите сборку. Готовые файлы появятся в разделе **Artifacts** выбранного запуска. GitHub упаковывает каждый результат в ZIP. Извлеките из него нужный `.deb`, `.dmg` или `.exe`.

## Запуск

- Linux — установите пакет через `sudo apt install ./имя-файла.deb` и откройте Folio из меню приложений.
- macOS — откройте DMG, перенесите Folio в Applications и запустите приложение оттуда.
- Windows — поместите EXE в постоянную папку, если хотите включить автозапуск, и откройте файл.

Сборки Windows и macOS создаются без сертификатов издателя. На Windows и macOS напоминания отображаются внутри Folio. На Linux Folio также может отправлять системные уведомления.

При первом запуске рабочее пространство открывается на `http://127.0.0.1:18748/`. Для доступа с телефона в доверенной локальной сети запустите Folio с аргументом `--lan`. Вернуться к доступу только с компьютера можно аргументом `--local`.

Чтобы напечатать доску, нажмите правой кнопкой на доску или её вкладку и выберите **Печать…** рядом со скачиванием PDF. Folio откроет диалог браузера. Если встроенный просмотрщик покажет только PDF, нажмите значок принтера в его панели.

Данные хранятся в `~/.local/share/folio` на Linux, `~/Library/Application Support/Folio` на macOS и `%LOCALAPPDATA%\Folio` на Windows.

Исходный код Folio распространяется по [Apache License 2.0](LICENSE). При распространении копий и производных работ сохраняйте указание основателя из [NOTICE](NOTICE). Лицензии сторонних компонентов описаны в [THIRD_PARTY.md](THIRD_PARTY.md).

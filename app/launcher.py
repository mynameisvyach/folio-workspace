#!/usr/bin/env python3
import argparse
import json
import os
import subprocess
import sys
import time
from filelock import FileLock
import psutil
import urllib.request
import webbrowser
from pathlib import Path

from folio_platform import data_directory, launcher_command
from folio_version import VERSION
from folio_autostart import autostart
from desktop_pdf import browser_starting, mark_browser_start, stage_pdf, wait_for_browser

DATA = data_directory()
URL = 'http://127.0.0.1:18748/'
ARGS = [*launcher_command(), '--serve', '--port', '18748']
LEGACY_SERVER = ['/usr/share/folio/server.py', '--port', '18748']


def health():
    try:
        with urllib.request.urlopen(URL + 'health', timeout=1) as response:
            value = json.load(response)
        return value if isinstance(value, dict) else None
    except (OSError, ValueError):
        return None


def restart_old_server():
    candidates = {}
    current_user = psutil.Process().username()
    expected = [ARGS[1:]]
    if sys.platform.startswith('linux'):
        expected.append(LEGACY_SERVER)
    for process in psutil.process_iter(['cmdline', 'username', 'ppid']):
        try:
            if process.info['username'] != current_user:
                continue
            arguments = (process.info['cmdline'] or [])[1:]
            if any(arguments == prefix + options for prefix in expected for options in (
                [], ['--host', '127.0.0.1'], ['--host', '0.0.0.0'],
            )):
                candidates[process.pid] = process
        except (psutil.Error, OSError):
            continue
    workers = [process for process in candidates.values()
               if all(child.info['ppid'] != process.pid for child in candidates.values())]
    if len(workers) != 1:
        raise SystemExit('На порту 18748 запущена другая версия Folio. Останови её сервер и снова запусти Folio.')
    try:
        workers[0].terminate()
    except psutil.NoSuchProcess:
        pass
    for _ in range(50):
        if health() is None:
            return
        time.sleep(.1)
    raise SystemExit('Старый сервер Folio не остановился. Проверь порт 18748.')


def main():
    parser=argparse.ArgumentParser(description='Запуск Folio')
    network=parser.add_mutually_exclusive_group()
    network.add_argument('--local',action='store_const',const='127.0.0.1',dest='host',help='доступ только с этого компьютера')
    network.add_argument('--lan',action='store_const',const='0.0.0.0',dest='host',help='доступ с телефона по локальной сети')
    parser.add_argument('--if-autostart-enabled',action='store_true',help='запускать только при включённом автозапуске')
    parser.add_argument('pdf', nargs='?', metavar='PDF', help='открыть локальный PDF на доске')
    options=parser.parse_args()
    if options.if_autostart_enabled and not autostart():
        return
    DATA.mkdir(parents=True, exist_ok=True, mode=0o700)
    ticket = None
    with FileLock(DATA / 'launcher.lock', timeout=30):
        running = health()
        mode_file=DATA/'network-mode'
        preferred=mode_file.read_text().strip() if mode_file.exists() else '127.0.0.1'
        host=options.host or preferred
        if host not in ('127.0.0.1','0.0.0.0'):
            raise SystemExit('Неверный режим сети. Запусти Folio с --local или --lan.')
        if running and options.host and running.get('host')!=host and running.get('app')=='folio':
            restart_old_server()
            running=None
        if options.host:mode_file.write_text(host)
        if running and running.get('app') == 'folio' and running.get('version') != VERSION:
            restart_old_server()
            running = None
        if running is None:
            with (DATA / 'server.log').open('a') as log:
                env = {**os.environ, 'PYINSTALLER_RESET_ENVIRONMENT': '1'}
                detached = {'creationflags': subprocess.CREATE_NO_WINDOW} if sys.platform == 'win32' else {
                    'start_new_session': True,
                }
                proc = subprocess.Popen([*ARGS, '--host', host], stdin=subprocess.DEVNULL,
                                        stdout=log, stderr=log, env=env, **detached)
            for _ in range(200):
                running = health()
                if running or proc.poll() is not None:
                    break
                time.sleep(.1)
        if not running or running.get('app') != 'folio' or running.get('version') != VERSION:
            raise SystemExit(f'Folio не запустился. Проверь {DATA / "server.log"} и порт 18748.')
        if options.pdf:
            try:
                ticket = stage_pdf(DATA, options.pdf)
                if not wait_for_browser(DATA, ticket) and not browser_starting(DATA):
                    mark_browser_start(DATA)
                    if not webbrowser.open(URL + '#board', new=2):
                        (DATA / 'desktop-pdf' / '.browser-starting').unlink(missing_ok=True)
                        raise ValueError('Не удалось запустить браузер. Открой Folio из меню приложений.')
            except (OSError, ValueError) as error:
                raise SystemExit(str(error)) from error
    print('Folio: '+('локальная сеть' if host=='0.0.0.0' else 'только этот компьютер'))
    if ticket is None:
        webbrowser.open(URL)


if __name__ == '__main__':
    if sys.argv[1:2] == ['--serve']:
        del sys.argv[1]
        if sys.stdout is None or sys.stderr is None:
            output_directory = DATA
            if '--data' in sys.argv and sys.argv.index('--data') + 1 < len(sys.argv):
                output_directory = Path(sys.argv[sys.argv.index('--data') + 1])
            output_directory.mkdir(parents=True, exist_ok=True)
            sys.stdout = sys.stderr = open(output_directory / 'server.log', 'a', encoding='utf-8')
        from server import main as serve
        serve()
    else:
        try:
            main()
        except SystemExit as error:
            if isinstance(error.code, str) and getattr(sys, 'frozen', False):
                if sys.platform == 'win32':
                    import ctypes
                    ctypes.windll.user32.MessageBoxW(None, error.code, 'Folio', 0x10)
                elif sys.platform == 'darwin':
                    subprocess.run(['osascript', '-e', 'on run argv', '-e',
                                    'display alert "Folio" message (item 1 of argv)', '-e', 'end run',
                                    error.code], check=False)
            raise

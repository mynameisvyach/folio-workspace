"""Start the packaged server with a temporary collection and check its web assets."""
import base64
import io
import json
import re
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import psutil
from pypdf import PdfReader, PdfWriter


def check(executable):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory() as folder:
        log_path = Path(folder) / 'smoke.log'
        with log_path.open('wb') as log:
            process = subprocess.Popen([executable, '--serve', '--host', '127.0.0.1',
                                        '--port', str(port), '--data', folder],
                                       stdout=log, stderr=log)
            base = f'http://127.0.0.1:{port}'
            try:
                for _ in range(120):
                    if process.poll() is not None:
                        raise RuntimeError('Folio exited before starting.')
                    try:
                        with urlopen(f'{base}/health', timeout=1) as response:
                            assert json.load(response)['app'] == 'folio'
                        break
                    except OSError:
                        time.sleep(.25)
                else:
                    raise RuntimeError('Folio did not start.')
                for asset in ('/', '/bundle.js', '/board/', '/board/formula.js', '/NOTICE'):
                    with urlopen(f'{base}{asset}', timeout=5) as response:
                        content = response.read()
                        assert content, asset
                        if asset in ('/', '/board/'):
                            assert b'lang="ru" translate="no"' in content, asset
                            assert b'<meta name="google" content="notranslate">' in content, asset
                check_workspace(base)
            except Exception:
                for error_log in (log_path, Path(folder) / 'server.log'):
                    if error_log.is_file():
                        print(error_log.read_text(encoding='utf-8', errors='replace'), file=sys.stderr)
                raise
            finally:
                stop_server(process)


def stop_server(process):
    if process.poll() is not None:
        return
    if sys.platform == 'win32':
        # The one-file bootloader cleans its runtime files after the worker exits.
        children = psutil.Process(process.pid).children(recursive=True)
        for child in reversed(children):
            try:
                child.terminate()
            except psutil.NoSuchProcess:
                pass
        _, remaining = psutil.wait_procs(children, timeout=15)
        if remaining:
            raise RuntimeError('Folio did not release its temporary collection.')
        if children:
            process.wait(timeout=15)
            return
    process.terminate()
    process.wait(timeout=15)


def check_workspace(base):
    with urlopen(f'{base}/boot.js', timeout=5) as response:
        token = re.search(rb'window.LOCAL_TOKEN="([^"]+)"', response.read()).group(1).decode()

    def api(action, payload=None):
        data = json.dumps({'action': action, 'payload': payload}).encode('utf-8')
        request = Request(f'{base}/api', data=data, headers={
            'Content-Type': 'application/json',
            'X-Study-Token': token,
        })
        try:
            with urlopen(request, timeout=15) as response:
                return json.load(response)['value']
        except HTTPError as error:
            raise RuntimeError(f'{action}: {error.read().decode("utf-8")}') from error

    assert api('cards-load')['rev'] == 0
    assert api('cards-save', {
        'rev': 0, 'data': {
            'format': 'folio-1', 'decks': [{'id': 'test', 'name': 'Проверка', 'parent': None}],
            'notes': [], 'cards': [], 'reviews': [],
            'settings': {'retention': .9, 'newLimit': 20, 'reviewLimit': 200, 'bury': True,
                         'mix': 'after', 'newOrder': 'deck', 'reviewOrder': 'due'},
        },
    }) == 1
    board = {'title': 'Folio', 'items': [{'id': 'text', 'type': 'text', 'x': 60, 'y': 100,
                                        'text': 'Проверка', 'size': 24, 'color': '#151515'}]}
    exported = api('board-export', board)['download']['data']
    ordinary_pdf = PdfReader(io.BytesIO(base64.b64decode(exported)))
    assert '/OpenAction' not in ordinary_pdf.root_object
    print_url = api('board-print', {'board': board, 'parts': None})['url']
    with urlopen(f'{base}{print_url}', timeout=5) as response:
        assert response.headers.get_content_type() == 'application/pdf'
        print_pdf = PdfReader(io.BytesIO(response.read()))
    assert print_pdf.root_object['/OpenAction']['/N'] == '/Print'
    assert len(ordinary_pdf.pages) == len(print_pdf.pages)

    blank = PdfWriter()
    blank.add_blank_page(width=200, height=200)
    with io.BytesIO() as raw:
        blank.write(raw)
        scanned = base64.b64encode(raw.getvalue()).decode('ascii')
    imported = api('board-pdf', {'data': scanned, 'name': 'Smoke.pdf'})
    assert imported['pages'][0].startswith('data:image/png;base64,')


if __name__ == '__main__':
    check(sys.argv[1])

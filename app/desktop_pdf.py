"""Private hand-off of local PDFs from the desktop launcher to Folio's browser."""
import json
import re
import shutil
import tempfile
import time
from pathlib import Path
from uuid import uuid4

PDF_LIMIT = 128 * 1024**2
TICKET = re.compile(r'[0-9a-f]{32}')
LIFETIME = 3600


def stage_pdf(directory, source):
    source = Path(source)
    if not source.is_file():
        raise ValueError(f'Файл не найден: {source}')
    folder = Path(directory) / 'desktop-pdf'
    folder.mkdir(mode=0o700, exist_ok=True)
    cutoff = time.time() - LIFETIME
    for entry in folder.iterdir():
        if not (TICKET.fullmatch(entry.name) or entry.name.startswith('.incoming-')):
            continue
        try:
            if entry.stat().st_mtime < cutoff:
                shutil.rmtree(entry, ignore_errors=True)
        except FileNotFoundError:
            continue

    key = uuid4().hex
    pending = Path(tempfile.mkdtemp(prefix='.incoming-', dir=folder))
    try:
        with source.open('rb') as raw, (pending / 'document.pdf').open('wb') as output:
            header = raw.read(5)
            if header != b'%PDF-':
                raise ValueError('Folio открывает через это меню только PDF.')
            output.write(header)
            size = len(header)
            while chunk := raw.read(1024**2):
                size += len(chunk)
                if size > PDF_LIMIT:
                    raise ValueError('Размер PDF превышает 128 МБ.')
                output.write(chunk)
        (pending / 'name.json').write_text(json.dumps(source.name), encoding='utf-8')
        pending.rename(folder / key)
    finally:
        if pending.exists():
            shutil.rmtree(pending, ignore_errors=True)
    return key


def ticket_path(directory, key):
    if not isinstance(key, str) or not TICKET.fullmatch(key):
        raise ValueError('Неверный запрос открытия PDF.')
    return Path(directory) / 'desktop-pdf' / key


def read_staged_pdf(directory, key):
    folder = ticket_path(directory, key)
    try:
        if folder.stat().st_mtime < time.time() - LIFETIME:
            raise FileNotFoundError
        name = json.loads((folder / 'name.json').read_text(encoding='utf-8'))
        return (folder / 'document.pdf').read_bytes(), name
    except FileNotFoundError:
        raise ValueError('Запрос открытия PDF устарел. Открой файл через Folio ещё раз.') from None


def forget_staged_pdf(directory, key):
    folder = ticket_path(directory, key)
    try:
        shutil.rmtree(folder)
    except FileNotFoundError:
        pass

DELIVERY_LEASE = 45
OFFER_LEASE = 3
BROWSER_START_GRACE = 20


def accept_staged_pdfs(directory, held):
    for key in held:
        claim = ticket_path(directory, key) / 'offered'
        try:
            claim.touch(exist_ok=True)
            (claim.parent / 'received').touch(exist_ok=True)
        except FileNotFoundError:
            continue
        (claim.parent.parent / '.browser-starting').unlink(missing_ok=True)


def next_staged_pdf(directory, held):
    folder = Path(directory) / 'desktop-pdf'
    now = time.time()
    cutoff = now - LIFETIME
    candidates = []
    for entry in folder.glob('*'):
        if not TICKET.fullmatch(entry.name) or entry.name in held:
            continue
        try:
            created = entry.stat().st_mtime
            if created < cutoff:
                continue
            claim = entry / 'offered'
            lease = DELIVERY_LEASE if (entry / 'received').exists() else OFFER_LEASE
            if claim.exists() and claim.stat().st_mtime > now - lease:
                continue
            candidates.append((created, entry))
        except FileNotFoundError:
            continue
    for _, entry in sorted(candidates):
        try:
            (entry / 'offered').touch(exist_ok=True)
        except FileNotFoundError:
            continue
        return entry.name
    return None


def wait_for_browser(directory, key, timeout=1.5):
    ticket = ticket_path(directory, key)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not ticket.exists() or (ticket / 'received').exists():
            return True
        time.sleep(.075)
    return not ticket.exists() or (ticket / 'received').exists()


def browser_starting(directory):
    marker = Path(directory) / 'desktop-pdf' / '.browser-starting'
    try:
        return time.time() - marker.stat().st_mtime < BROWSER_START_GRACE
    except FileNotFoundError:
        return False


def mark_browser_start(directory):
    (Path(directory) / 'desktop-pdf' / '.browser-starting').touch()

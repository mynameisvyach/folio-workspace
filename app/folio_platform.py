"""Paths and process commands used by the desktop launcher and local server."""
import os
import sys
from pathlib import Path


def data_directory():
    home = Path.home()
    if sys.platform == 'win32':
        return Path(os.environ.get('LOCALAPPDATA', home / 'AppData' / 'Local')) / 'Folio'
    if sys.platform == 'darwin':
        return home / 'Library' / 'Application Support' / 'Folio'
    return home / '.local' / 'share' / 'folio'


def launcher_command():
    if getattr(sys, 'frozen', False):
        return [sys.executable]
    return [sys.executable, str(Path(__file__).with_name('launcher.py').resolve())]

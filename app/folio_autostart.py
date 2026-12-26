"""Manage per-user login startup."""
import os
import plistlib
import subprocess
import sys
import tempfile
from pathlib import Path

from folio_platform import launcher_command


def autostart(enabled=None):
    if enabled is not None and type(enabled) is not bool:
        raise ValueError('Неверное значение автозапуска')
    command = launcher_command()
    if sys.platform == 'win32':
        return windows_autostart(enabled, command)

    if sys.platform == 'darwin':
        entry = Path.home() / 'Library/LaunchAgents/org.folio.workspace.plist'
        content = plistlib.dumps({
            'Label': 'org.folio.workspace',
            'RunAtLoad': True,
            'ProgramArguments': command,
        })
    else:
        config = Path(os.environ.get('XDG_CONFIG_HOME', ''))
        if not config.is_absolute():
            config = Path.home() / '.config'
        entry = config / 'autostart/folio.desktop'
        if Path('/usr/bin/folio').is_file():
            command = ['/usr/bin/folio']
        executable = ' '.join('"' + arg.replace('\\', '\\\\\\\\').replace('"', '\\\\"')
                              .replace('$', '\\\\$').replace(chr(96), '\\\\' + chr(96))
                              .replace('%', '%%') + '"' for arg in command)
        content = f'[Desktop Entry]\nType=Application\nName=Folio\nExec={executable}\nIcon=folio\nTerminal=false\n'.encode()

    if enabled is None:
        return entry.is_file()
    if enabled:
        entry.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=entry.parent, delete=False) as file:
            temporary = Path(file.name)
            file.write(content)
        try:
            temporary.replace(entry)
        finally:
            temporary.unlink(missing_ok=True)
    else:
        entry.unlink(missing_ok=True)
    return enabled


def windows_autostart(enabled, command):
    import winreg
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Microsoft\Windows\CurrentVersion\Run',
                        access=winreg.KEY_READ | (winreg.KEY_SET_VALUE if enabled is not None else 0)) as key:
        if enabled:
            winreg.SetValueEx(key, 'Folio', 0, winreg.REG_SZ, subprocess.list2cmdline(command))
            return True
        try:
            if enabled is None:
                winreg.QueryValueEx(key, 'Folio')
                return True
            winreg.DeleteValue(key, 'Folio')
        except FileNotFoundError:
            pass
    return False

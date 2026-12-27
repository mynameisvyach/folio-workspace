"""Build the Folio desktop package on the current operating system and CPU."""
import argparse
import hashlib
import io
import os
import platform
import runpy
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen
from zipfile import ZipFile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'app'
DIST = ROOT / 'dist'
WORK = ROOT / 'build'
VERSION = runpy.run_path(str(APP / 'folio_version.py'))['VERSION']
FONT_ARCHIVE = 'https://github.com/dejavu-fonts/dejavu-fonts/releases/download/version_2_37/dejavu-fonts-ttf-2.37.zip'
FONT_SHA256 = '7576310b219e04159d35ff61dd4a4ec4cdba4f35c00e002a136f00e96a908b0a'
ARCHITECTURES = {'x86_64': 'amd64', 'amd64': 'amd64', 'arm64': 'arm64', 'aarch64': 'arm64'}


def run(*arguments):
    subprocess.run(arguments, cwd=ROOT, check=True)


def prepare_fonts():
    with urlopen(FONT_ARCHIVE, timeout=60) as response:
        data = response.read(10 * 1024**2)
    if hashlib.sha256(data).hexdigest() != FONT_SHA256:
        raise SystemExit('DejaVu font archive failed its SHA-256 integrity check.')
    fonts = WORK / 'fonts'
    fonts.mkdir(exist_ok=True)
    with ZipFile(io.BytesIO(data)) as archive:
        prefix = 'dejavu-fonts-ttf-2.37/'
        names = ('DejaVuSans.ttf', 'DejaVuSans-Bold.ttf', 'DejaVuSans-Oblique.ttf', 'DejaVuSans-BoldOblique.ttf')
        for name in names:
            (fonts / name).write_bytes(archive.read(prefix + 'ttf/' + name))
        (fonts / 'LICENSE').write_bytes(archive.read(prefix + 'LICENSE'))
    return fonts


def build_application():
    npm = shutil.which('npm')
    if not npm:
        raise SystemExit('Install Node.js and npm before building Folio.')
    if sys.platform == 'win32':
        for arguments in ('ci', 'run build'):
            run(os.environ.get('COMSPEC', 'cmd.exe'), '/d', '/c', f'npm {arguments}')
    else:
        run(npm, 'ci')
        run(npm, 'run', 'build')

    arguments = [
        sys.executable, '-m', 'PyInstaller',
        '--name', 'Folio', '--clean', '--noconfirm', '--noupx',
        '--workpath', str(WORK / 'pyinstaller'), '--specpath', str(WORK),
        '--distpath', str(WORK / 'bundle'),
        '--collect-data', 'anki', '--copy-metadata', 'anki',
        '--collect-all', 'pypdfium2', '--collect-all', 'pypdfium2_raw',
    ]
    if sys.platform == 'win32':
        arguments += ['--onefile', '--windowed']
    elif sys.platform == 'darwin':
        arguments += ['--onedir', '--windowed', '--osx-bundle-identifier', 'org.folio.workspace']
    else:
        arguments += ['--onedir']
    for path in sorted(APP.iterdir()):
        if path.suffix in {'.js', '.css', '.html', '.svg'} or path.name in {'board', 'vendor', 'licenses'}:
            arguments += ['--add-data', f'{path}:web' + (f'/{path.name}' if path.is_dir() else '')]
    arguments += ['--add-data', f'{prepare_fonts()}:fonts']
    for name in ('LICENSE', 'NOTICE', 'THIRD_PARTY.md'):
        arguments += ['--add-data', f'{ROOT / name}:web']
    run(*arguments, str(APP / 'launcher.py'))
    return WORK / 'bundle'


def make_deb(bundle, architecture):
    glibc, version = platform.libc_ver()
    if glibc != 'glibc':
        raise SystemExit('Build the Debian package on a glibc-based Linux distribution.')
    with tempfile.TemporaryDirectory(dir=WORK) as tmp:
        package = Path(tmp)
        for directory in ('DEBIAN', 'usr/bin', 'usr/lib', 'usr/share/applications',
                          'usr/share/icons/hicolor/scalable/apps', 'usr/share/doc/folio-workspace'):
            (package / directory).mkdir(parents=True)
        shutil.copytree(bundle / 'Folio', package / 'usr/lib/folio-workspace', symlinks=True)
        launcher = package / 'usr/bin/folio'
        launcher.write_text('#!/bin/sh\nexec /usr/lib/folio-workspace/Folio "$@"\n', encoding='utf-8')
        launcher.chmod(0o755)
        shutil.copy2(ROOT / 'packaging/linux/folio.desktop', package / 'usr/share/applications')
        shutil.copy2(APP / 'icon.svg', package / 'usr/share/icons/hicolor/scalable/apps/folio.svg')
        docs = package / 'usr/share/doc/folio-workspace'
        shutil.copy2(ROOT / 'THIRD_PARTY.md', docs / 'copyright')
        for name in ('LICENSE', 'NOTICE'):
            shutil.copy2(ROOT / name, docs)
        (package / 'DEBIAN/control').write_text(
            f'Package: folio-workspace\nVersion: {VERSION}\nArchitecture: {architecture}\n'
            'Maintainer: Folio\nSection: education\nPriority: optional\n'
            f'Depends: libc6 (>= {version}), xdg-utils\nRecommends: libnotify-bin, libglib2.0-bin\n'
            'Description: Local study workspace with Anki scheduling and an infinite board\n',
            encoding='utf-8',
        )
        output = DIST / f'folio-workspace_{VERSION}_{architecture}.deb'
        run('dpkg-deb', '--root-owner-group', '--build', str(package), str(output))
    return output


def make_dmg(bundle, architecture):
    with tempfile.TemporaryDirectory(dir=WORK) as tmp:
        stage = Path(tmp)
        run('ditto', str(bundle / 'Folio.app'), str(stage / 'Folio.app'))
        (stage / 'Applications').symlink_to('/Applications')
        output = DIST / f'Folio-{VERSION}-macOS-{architecture}.dmg'
        arguments = ['hdiutil', 'create', '-ov', '-fs', 'HFS+', '-volname', 'Folio',
                     '-srcfolder', str(stage), '-format', 'UDZO', str(output)]
        run('sync')
        for delay in (2, 4, 8, 0):
            image = subprocess.run(arguments, cwd=ROOT, capture_output=True, text=True)
            if image.returncode == 0:
                break
            if 'resource busy' not in image.stderr.lower() or not delay:
                raise SystemExit(image.stderr or image.stdout)
            print(f'hdiutil: source is busy, retrying in {delay}s', flush=True)
            time.sleep(delay)
        run('hdiutil', 'verify', str(output))
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Run the frozen application self-test before packaging')
    args = parser.parse_args()
    architecture = ARCHITECTURES.get(platform.machine().lower())
    if not architecture or sys.platform not in ('linux', 'darwin', 'win32'):
        raise SystemExit('Supported native build hosts: Linux, macOS and Windows, x64 or ARM64.')
    if sys.platform == 'darwin' and architecture != 'arm64':
        raise SystemExit('Build Folio for macOS on Apple Silicon with an ARM64 Python.')
    DIST.mkdir(exist_ok=True)
    WORK.mkdir(exist_ok=True)
    bundle = build_application()
    if args.check:
        executable = {
            'linux': bundle / 'Folio/Folio',
            'darwin': bundle / 'Folio.app/Contents/MacOS/Folio',
            'win32': bundle / 'Folio.exe',
        }[sys.platform]
        run(sys.executable, str(ROOT / 'packaging/smoke.py'), str(executable))

    if sys.platform == 'linux':
        output = make_deb(bundle, architecture)
    elif sys.platform == 'darwin':
        output = make_dmg(bundle, architecture)
    else:
        output = DIST / f'Folio-{VERSION}-Windows-{architecture}.exe'
        shutil.copy2(bundle / 'Folio.exe', output)
    print(output)


if __name__ == '__main__':
    main()

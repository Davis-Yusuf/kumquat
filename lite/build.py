#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Builds dist/kumquat-lite_<version>_amd64.deb. Needs Python 3, dpkg-deb, strip, and the network for the three wheels
the first time (they are kept in vendor/lite-cache).   python3 lite/build.py"""

import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

LITE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(LITE)
PACKAGING = os.path.join(LITE, 'packaging')
LIMIT = 18_000_000                      # it has to go by email
# Mail services refuse archives that hold such files (Gmail among them).
BLOCKED = ('.js', '.sh', '.bat', '.exe')

WHEELS = [
    ('https://files.pythonhosted.org/packages/18/12/95e2ebe2933f94800fdeafd87bc281a790e1dc947b147c3d101df4f73703/'
     'pymupdf-1.25.5-cp39-abi3-manylinux2014_x86_64.manylinux_2_17_x86_64.whl',
     'ee22155d3a634642d76553204867d862ae1bdd9f7cf70c0797d8127ebee6bed5'),
    ('https://files.pythonhosted.org/packages/d0/00/1e03a4989fa5795da308cd774f05b704ace555a70f9bf9d3be057b680bcf/'
     'python_docx-1.2.0-py3-none-any.whl',
     '3fd478f3250fbbbfd3b94fe1e985955737c145627498896a8a6bf81f4baf66c7'),
    # python-docx needs typing_extensions.Self (4.0); Ubuntu 22.04 has 3.10
    ('https://files.pythonhosted.org/packages/26/9f/ad63fc0248c5379346306f8668cda6e2e2e9c95e01216d2b8ffd9ff037d0/'
     'typing_extensions-4.12.2-py3-none-any.whl',
     '04e5ca0351e0f3f85c6853954072df659d0d13fac324d0072316b67d7794700d'),
]

# gdebi, which opens a .deb on a double click, installs Depends and not Recommends: what a conversion needs is in Depends.
DEPENDS = [
    'python3 (>= 3.10)', 'python3-gi', 'gir1.2-gtk-3.0', 'gir1.2-webkit2-4.1',
    'python3-lxml', 'python3-pil', 'python3-openpyxl', 'python3-msoffcrypto-tool',
    'libreoffice-writer', 'libreoffice-calc', 'libreoffice-impress',
    'ffmpeg', 'pandoc', '7zip | p7zip-full', 'unar',
    'libheif-examples', 'librsvg2-bin', 'tesseract-ocr',
    # HEIC and AVIF codecs are plugins from libheif 1.16 on, and part of the library before that (Ubuntu 22.04)
    'libheif-plugin-x265 | libheif1 (<< 1.16)', 'libheif-plugin-aomenc | libheif1 (<< 1.16)',
]
RECOMMENDS = ['fonts-crosextra-carlito', 'fonts-crosextra-caladea', 'fonts-liberation2 | fonts-liberation']

DESCRIPTION = """offline file converter
 Converts documents, PDF files, spreadsheets, presentations, pictures, music, videos, subtitles and archives from one
 format to another, with a window and from the right-click menu of the Nemo file manager. Nothing leaves the computer."""

LAUNCHER = """#!/usr/bin/python3 -I
# SPDX-License-Identifier: AGPL-3.0-or-later
import sys

sys.path[:0] = ['/usr/lib/kumquat-lite', '/usr/lib/kumquat-lite/vendor']

from kumquat_lite.cli import main

sys.exit(main())
"""

POSTINST = """#!/bin/sh
set -e
if [ "$1" = configure ] && command -v py3compile >/dev/null 2>&1; then
    py3compile -p kumquat-lite /usr/lib/kumquat-lite || true
fi
"""

PRERM = """#!/bin/sh
set -e
find /usr/lib/kumquat-lite -depth -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true
"""

POSTRM = """#!/bin/sh
set -e
if [ "$1" = purge ] || [ "$1" = remove ]; then
    find /usr/lib/kumquat-lite -depth -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true
    find /usr/lib/kumquat-lite -depth -type d -empty -delete 2>/dev/null || true
fi
"""


def fetch(url, sha256, cache):
    path = os.path.join(cache, url.rsplit('/', 1)[1])
    if not os.path.exists(path):
        print('fetching', url)
        os.makedirs(cache, exist_ok=True)
        with urllib.request.urlopen(url) as response, open(path + '.part', 'wb') as f:
            shutil.copyfileobj(response, f)
        os.replace(path + '.part', path)
    with open(path, 'rb') as f:
        found = hashlib.sha256(f.read()).hexdigest()
    if found != sha256:
        os.remove(path)
        sys.exit(f'{path}: SHA-256 is {found}, expected {sha256}')
    return path


def put(stage, target, data, mode=0o644):
    path = os.path.join(stage, target)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(data.encode() if isinstance(data, str) else data)
    os.chmod(path, mode)


def copy(stage, source, target, mode=0o644):
    with open(source, 'rb') as f:
        put(stage, target, f.read(), mode)


def copy_tree(stage, source, target, suffixes):
    for folder, folders, files in os.walk(source):
        folders[:] = sorted(d for d in folders if d != '__pycache__')
        for name in sorted(files):
            if name.endswith(suffixes):
                path = os.path.join(folder, name)
                copy(stage, path, os.path.join(target, os.path.relpath(path, source)))


def vendor(stage, wheel):
    with zipfile.ZipFile(wheel) as z:
        for name in sorted(z.namelist()):
            parts = name.split('/')
            if name.endswith(('/', '.h', '.hpp', '.pyi', '.pyc')) or 'mupdf-devel' in parts or '..' in parts or not parts[0]:
                continue
            put(stage, os.path.join('usr/lib/kumquat-lite/vendor', name), z.read(name))


def catalog(stage):
    """The formats come from the desktop app's registry. Without Node the copy in the repository is taken."""
    made = os.path.join(stage, 'usr/lib/kumquat-lite/kumquat_lite/catalog.json')
    node = shutil.which('node')
    if node:
        subprocess.run([node, os.path.join(LITE, 'make-catalog.js'), made], check=True, stdout=subprocess.DEVNULL)
        os.chmod(made, 0o644)
    else:
        copy(stage, os.path.join(LITE, 'kumquat_lite', 'catalog.json'), made)


def files_in(stage):
    for folder, folders, files in os.walk(stage):
        folders.sort()
        for name in sorted(files):
            yield os.path.join(folder, name)


def build(out_dir=None, cache=None):
    out_dir = out_dir or os.path.join(ROOT, 'dist')
    cache = cache or os.path.join(ROOT, 'vendor', 'lite-cache')
    with open(os.path.join(ROOT, 'package.json'), encoding='utf-8') as f:
        package = json.load(f)
    version = package['version']
    maintainer = package['build']['linux']['maintainer']
    epoch = int(os.environ.get('SOURCE_DATE_EPOCH') or 1_790_000_000)
    window = os.path.join(ROOT, 'src', 'features', 'window', 'ui')

    with tempfile.TemporaryDirectory(prefix='kumquat-lite-') as stage:
        os.chmod(stage, 0o755)
        lib = 'usr/lib/kumquat-lite'
        copy_tree(stage, os.path.join(LITE, 'kumquat_lite'), f'{lib}/kumquat_lite', ('.py',))
        catalog(stage)
        copy_tree(stage, os.path.join(ROOT, 'python'), f'{lib}/python', ('.py',))
        for wheel in WHEELS:
            vendor(stage, fetch(*wheel, cache))

        # the page's scripts under another name, see BLOCKED
        copy(stage, os.path.join(window, 'index.html'), f'{lib}/page/index.html')
        copy(stage, os.path.join(window, 'app.css'), f'{lib}/page/app.css')
        copy(stage, os.path.join(window, 'app.js'), f'{lib}/page/app.script')
        copy(stage, os.path.join(LITE, 'bridge.js'), f'{lib}/page/bridge.script')
        copy(stage, os.path.join(ROOT, 'assets', 'icon.svg'), f'{lib}/page/icon.svg')

        put(stage, 'usr/bin/kumquat-lite', LAUNCHER, 0o755)
        copy(stage, os.path.join(PACKAGING, 'kumquat-lite.desktop'), 'usr/share/applications/kumquat-lite.desktop')
        copy(stage, os.path.join(PACKAGING, 'kumquat-lite.nemo_action'), 'usr/share/nemo/actions/kumquat-lite.nemo_action')
        copy(stage, os.path.join(ROOT, 'assets', 'icon.svg'), 'usr/share/icons/hicolor/scalable/apps/kumquat-lite.svg')
        copy(stage, os.path.join(ROOT, 'assets', 'icon.png'), 'usr/share/icons/hicolor/512x512/apps/kumquat-lite.png')

        doc = 'usr/share/doc/kumquat-lite'
        copy(stage, os.path.join(PACKAGING, 'copyright'), f'{doc}/copyright')
        for source, name in ((os.path.join(PACKAGING, 'changelog'), 'changelog.gz'), (os.path.join(ROOT, 'LICENSE'), 'LICENSE.gz')):
            with open(source, 'rb') as f:
                put(stage, f'{doc}/{name}', gzip.compress(f.read(), 9, mtime=0))

        for path in files_in(stage):
            if path.endswith('.so') or '.so.' in os.path.basename(path):
                subprocess.run(['strip', '--strip-unneeded', path], check=True)
        blocked = [os.path.relpath(p, stage) for p in files_in(stage) if p.lower().endswith(BLOCKED)]
        if blocked:
            sys.exit(f'mail services would block the package because of: {", ".join(blocked)}')

        size = sum(os.path.getsize(p) for p in files_in(stage))
        sums = []
        for path in files_in(stage):
            with open(path, 'rb') as f:
                sums.append(f'{hashlib.md5(f.read()).hexdigest()}  {os.path.relpath(path, stage)}\n')
        control = ''.join(f'{key}: {value}\n' for key, value in (
            ('Package', 'kumquat-lite'), ('Version', version), ('Architecture', 'amd64'), ('Maintainer', maintainer),
            ('Installed-Size', size // 1024), ('Depends', ', '.join(DEPENDS)), ('Recommends', ', '.join(RECOMMENDS)),
            ('Section', 'utils'), ('Priority', 'optional'), ('Homepage', package['homepage']), ('Description', DESCRIPTION)))
        put(stage, 'DEBIAN/control', control)
        put(stage, 'DEBIAN/md5sums', ''.join(sums))
        for name, script in (('postinst', POSTINST), ('prerm', PRERM), ('postrm', POSTRM)):
            put(stage, f'DEBIAN/{name}', script, 0o755)

        # one mode and one time for every folder and file, whoever builds
        for folder, _folders, _files in os.walk(stage):
            os.chmod(folder, 0o755)
        for folder, _folders, names in os.walk(stage, topdown=False):
            for name in names:
                os.utime(os.path.join(folder, name), (epoch, epoch))
            os.utime(folder, (epoch, epoch))

        os.makedirs(out_dir, exist_ok=True)
        deb = os.path.join(out_dir, f'kumquat-lite_{version}_amd64.deb')
        # under another name until it is whole, so nobody picks up half a package
        subprocess.run(['dpkg-deb', '--root-owner-group', '-Zxz', '-z9', '-Sextreme', '--build', stage, deb + '.part'],
                       check=True, stdout=subprocess.DEVNULL, env=dict(os.environ, SOURCE_DATE_EPOCH=str(epoch)))

    size = os.path.getsize(deb + '.part')
    if size > LIMIT:
        os.remove(deb + '.part')
        sys.exit(f'the package is {size:,} bytes, more than the {LIMIT:,} allowed')
    os.replace(deb + '.part', deb)
    print(f'{deb}  {size:,} bytes')
    return deb


if __name__ == '__main__':
    build()

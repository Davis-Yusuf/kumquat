# SPDX-License-Identifier: AGPL-3.0-or-later
"""Builds the package (the wheels are fetched once) and looks into it."""
import io
import json
import lzma
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
LITE = os.path.dirname(HERE)
ROOT = os.path.dirname(LITE)
sys.path.insert(0, LITE)

import build


@unittest.skipUnless(shutil.which('dpkg-deb') and shutil.which('strip'), 'needs dpkg-deb and strip')
class PackageTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.deb = build.build(out_dir=cls.tmp.name)
        data = subprocess.run(['dpkg-deb', '--fsys-tarfile', cls.deb], check=True, capture_output=True).stdout
        with tarfile.open(fileobj=io.BytesIO(data)) as tar:
            cls.members = {m.name.lstrip('./'): m for m in tar.getmembers()}
        cls.control = subprocess.run(['dpkg-deb', '-f', cls.deb], check=True, capture_output=True, text=True).stdout

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_small_enough_to_email(self):
        self.assertLessEqual(os.path.getsize(self.deb), 18_000_000)

    def test_nothing_a_mail_service_blocks(self):
        for name in self.members:
            self.assertFalse(name.lower().endswith(('.js', '.sh', '.bat', '.exe')), name)

    def test_contents(self):
        for name in ('usr/bin/kumquat-lite', 'usr/share/applications/kumquat-lite.desktop', 'usr/share/nemo/actions/kumquat-lite.nemo_action',
                     'usr/share/doc/kumquat-lite/copyright', 'usr/share/doc/kumquat-lite/changelog.gz',
                     'usr/lib/kumquat-lite/page/app.script', 'usr/lib/kumquat-lite/page/bridge.script',
                     'usr/lib/kumquat-lite/kumquat_lite/catalog.json', 'usr/lib/kumquat-lite/python/helper.py',
                     'usr/lib/kumquat-lite/vendor/pymupdf/_mupdf.so', 'usr/lib/kumquat-lite/vendor/typing_extensions.py',
                     'usr/lib/kumquat-lite/vendor/docx/templates/default.docx'):
            self.assertIn(name, self.members)
        for member in self.members.values():
            self.assertEqual((member.uid, member.gid), (0, 0), member.name)
            self.assertFalse(member.mode & 0o022, member.name)
        self.assertEqual(self.members['usr/bin/kumquat-lite'].mode, 0o755)
        self.assertFalse([n for n in self.members if '__pycache__' in n or n.endswith(('.h', '.pyc'))])

    def test_control(self):
        with open(os.path.join(ROOT, 'package.json'), encoding='utf-8') as f:
            package = json.load(f)
        for line in ('Package: kumquat-lite', 'Architecture: amd64', f"Maintainer: {package['build']['linux']['maintainer']}",
                     f"Version: {package['version']}"):
            self.assertIn(line + '\n', self.control)
        for name in ('gir1.2-webkit2-4.1', 'libreoffice-impress', 'ffmpeg', 'pandoc'):
            self.assertIn(name, self.control.split('Depends:')[1].split('\n')[0])

    def test_runs_from_the_package_tree(self):
        folder = os.path.join(self.tmp.name, 'root')
        subprocess.run(['dpkg-deb', '-x', self.deb, folder], check=True)
        lib = os.path.join(folder, 'usr', 'lib', 'kumquat-lite')
        code = ('import sys; sys.path[:0] = [sys.argv[1], sys.argv[1] + "/vendor"]\n'
                'from kumquat_lite import window, engines\nimport pymupdf, docx\n'
                'routes, bridge = window.page_files()\n'
                'assert all(f.startswith(sys.argv[1]) for f, _ in routes.values()), routes\n'
                'assert bridge.startswith(sys.argv[1])\nfor f, _ in routes.values(): open(f).close()\n'
                'assert engines.detect()["pdf"]\n')
        done = subprocess.run([sys.executable, '-I', '-B', '-c', code, lib], capture_output=True, text=True)
        if 'No module named' in done.stderr and 'lxml' in done.stderr:
            self.skipTest('no lxml for this Python')
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_nemo_action(self):
        with open(os.path.join(LITE, 'packaging', 'kumquat-lite.nemo_action'), encoding='utf-8') as f:
            lines = f.read().split('\n')
        for line in ('Exec=kumquat-lite %F', 'Selection=notnone', 'Extensions=any;'):
            self.assertIn(line, lines)
        self.assertFalse([line for line in lines if line.startswith('Quote=')], 'Nemo escapes the paths itself when unquoted')


if __name__ == '__main__':
    unittest.main()

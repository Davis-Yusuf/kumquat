# SPDX-License-Identifier: AGPL-3.0-or-later
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
LITE = os.path.dirname(HERE)
sys.path[:0] = [LITE, HERE]

from kumquat_lite import __version__
from kumquat_lite.cli import parse_args, run_headless
from test_window_fake import backend


def lite(*args, cwd=None):
    env = dict(os.environ, PYTHONPATH=LITE)
    return subprocess.run([sys.executable, '-m', 'kumquat_lite', *args], capture_output=True, text=True, env=env, cwd=cwd)


class ParseTest(unittest.TestCase):
    def test_window(self):
        args = parse_args(['a b.pdf', '/x/é%20.docx', 'file:///tmp/100%25%20done.png'], cwd='/home/u')
        self.assertEqual(args.command, 'window')
        self.assertEqual(args.files, ['/home/u/a b.pdf', '/x/é%20.docx', '/tmp/100% done.png'])
        self.assertIsNone(args.to)

    def test_headless(self):
        args = parse_args(['--headless', '--to=PDF', '--out-dir=out', '--', '-odd.docx'], cwd='/w')
        self.assertEqual((args.command, args.to, args.out_dir, args.files), ('headless', 'pdf', '/w/out', ['/w/-odd.docx']))

    def test_mistakes(self):
        for argv in (['--headless'], ['--headless', '--to=pdf'], ['--to=pdf'], ['--out-dir=/x', 'a'], ['--engines', 'a'],
                     ['--nope'], ['--to=', 'a'], ['--to=a/b', 'a'], ['--install-menu'], ['--headless', '--engines'],
                     ['file://otherhost/x']):
            self.assertEqual(parse_args(argv).command, 'error', argv)

    def test_version_matches_package_json(self):
        with open(os.path.join(os.path.dirname(LITE), 'package.json'), encoding='utf-8') as f:
            self.assertEqual(json.load(f)['version'], __version__)

    def test_process(self):
        self.assertEqual(lite('--version').stdout, f'Kumquat Lite {__version__}\n')
        self.assertIn('kumquat-lite --headless', lite('--help').stdout)
        bad = lite('--bogus')
        self.assertEqual(bad.returncode, 2)
        self.assertIn('Unknown or incomplete option', bad.stderr)


class HeadlessTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.said, self.complained = [], []

    def tearDown(self):
        self.tmp.cleanup()

    def run_on(self, names, to):
        paths = []
        for name in names:
            paths.append(os.path.join(self.tmp.name, name))
            with open(paths[-1], 'wb') as f:
                f.write(b'x')
        args = parse_args(['--headless', f'--to={to}', *paths])
        return run_headless(args, backend(), self.said.append, self.complained.append)

    def test_writes_and_prints(self):
        self.assertEqual(self.run_on(['a.docx', 'b.docx'], 'pdf'), 0)
        self.assertEqual(sorted(map(os.path.basename, self.said)), ['a.pdf', 'b.pdf'])

    def test_already_in_the_format(self):
        self.assertEqual(self.run_on(['a.png', 'b.jpg'], 'png'), 0)
        self.assertEqual(list(map(os.path.basename, self.said)), ['b.png'])
        self.assertIn('already PNG', self.complained[0])

    def test_failures(self):
        self.assertEqual(self.run_on(['a.docx', 'b.xyz', 'broken.docx', 'locked.docx'], 'pdf'), 1)
        self.assertEqual(len(self.said), 1)
        text = '\n'.join(self.complained)
        for part in ('b.xyz: cannot be converted to pdf', 'This file is damaged', 'Open it in the Kumquat window'):
            self.assertIn(part, text)


if __name__ == '__main__':
    unittest.main()

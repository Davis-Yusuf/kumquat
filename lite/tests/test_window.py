# SPDX-License-Identifier: AGPL-3.0-or-later
"""The checks between the page and the app (the window itself is tried by hand, see test_window_gui.py)."""
import os
import re
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
LITE = os.path.dirname(HERE)
ROOT = os.path.dirname(LITE)
sys.path[:0] = [LITE, HERE]

from kumquat_lite import window
from test_window_fake import backend


class ApiTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.events, self.opened = [], []
        self.settings = window.Settings(os.path.join(self.tmp.name, 'config', 'settings.json'))
        self.api = window.Api(backend(), self.settings, lambda channel, payload: self.events.append(payload),
                              lambda p: self.opened.append(p) or True, self.opened.append)

    def tearDown(self):
        self.api.queue.cancel_all()
        self.api.queue.wait_idle(5)
        self.tmp.cleanup()

    def make(self, name):
        path = os.path.join(self.tmp.name, name)
        with open(path, 'wb') as f:
            f.write(b'x')
        return path

    def refused(self, call, *args):
        with self.assertRaises(window.BadRequest, msg=f'{call.__name__}{args}'):
            call(*args)

    def test_describe(self):
        found = self.api.describe([self.make('a.docx'), self.make('locked.docx'), '/nowhere/x.pdf', '/dev/null'])
        self.assertEqual([f['name'] for f in found['files']], ['a.docx', 'locked.docx'])
        self.assertEqual(found['files'][1]['locked'], 'needed')
        self.assertEqual([t['ext'] for t in found['targets']], ['pdf', 'md', 'txt'])
        self.assertIsNone(found['reason'])

    def test_refuses(self):
        pdf = self.make('a.pdf')
        for paths in (['relative.txt'], 'a', [1], ['/a\0b'], ['/' + 'a' * 5000], ['/a'] * 5001):
            self.refused(self.api.describe, paths)
            self.refused(self.api.targetsFor, paths)
        item = {'id': 'a', 'path': pdf, 'to': 'docx'}
        for request in (None, {}, {'items': []}, {'items': [item], 'outDir': '/etc'}, {'items': [{**item, 'id': 'a b'}]},
                        {'items': [{**item, 'path': 'a.pdf'}]}, {'items': [{**item, 'to': 'exe'}]}, {'items': [item, 'x']},
                        {'items': [{**item, 'password': 'a\nb'}]}, {'items': [{**item, 'password': 5}]}):
            self.refused(self.api.convert, request)
        self.assertFalse(self.api.queue.busy(), 'nothing started')
        self.refused(self.api.cancel, {})
        self.refused(self.api.setOutDir, '/etc')
        self.refused(self.api.setMenuInstalled, 'yes')
        self.refused(self.api.setMenuInstalled, True)

    def test_opens_only_what_was_written(self):
        pdf = self.make('a.pdf')
        self.assertFalse(self.api.openFile(pdf))
        self.assertFalse(self.api.showInFolder('/etc/passwd'))
        self.api.convert({'items': [{'id': 'f1', 'path': pdf, 'to': 'txt'}], 'outDir': None})
        self.assertTrue(self.api.queue.wait_idle(5))
        out = self.events[-1]['outputs'][0]
        self.assertTrue(self.api.openFile(out))
        self.assertTrue(self.api.showInFolder(out))
        self.assertEqual(self.opened, [out, out])
        os.remove(out)
        self.assertFalse(self.api.openFile(out))

    def test_only_picked_folders(self):
        folder = os.path.join(self.tmp.name, 'out')
        os.mkdir(folder)
        self.refused(self.api.setOutDir, folder)
        self.api.add_picked(folder)
        self.api.setOutDir(folder)
        self.assertEqual(window.Settings(self.settings.path).get('outDir'), folder)
        self.api.convert({'items': [{'id': 'f1', 'path': self.make('a.pdf'), 'to': 'txt'}], 'outDir': folder})
        self.assertTrue(self.api.queue.wait_idle(5))
        self.assertTrue(os.path.isfile(os.path.join(folder, 'a.txt')))
        self.api.setOutDir(None)
        self.assertIsNone(self.api.getState()['outDir'])

    def test_state_says_what_is_true_for_lite(self):
        state = self.api.getState()
        self.assertTrue(state['menuFromPackage'], 'there is no menu switch')
        self.assertEqual(state['texts']['name'], 'Kumquat Lite')
        self.assertIn('Nemo', state['texts']['menu'])
        self.assertNotIn('Dolphin', str(state['texts']))
        self.assertIsNone(state['texts']['help'])
        missing = window.texts({'ffmpeg': '/usr/bin/ffmpeg'})
        command = missing['help']['commands'][0]
        self.assertTrue(command.startswith('sudo apt install libreoffice-writer'), command)
        self.assertNotIn('ffmpeg', command)


class PageTest(unittest.TestCase):
    def test_bridge_has_every_function_of_the_preload(self):
        with open(os.path.join(ROOT, 'src', 'features', 'window', 'preload.js'), encoding='utf-8') as f:
            names = re.findall(r'^  (\w+):', f.read(), re.M)
        with open(os.path.join(LITE, 'bridge.js'), encoding='utf-8') as f:
            bridge = f.read()
        self.assertEqual(len(names), 16)
        for name in names:
            self.assertRegex(bridge, rf'\n    {name}: ')
            if f"invoke('{name}')" in bridge:
                self.assertTrue(name in window.DIALOGS or name in window.QUEUE_CALLS | window.LOOK_CALLS, name)

    def test_page_files_exist(self):
        routes, bridge = window.page_files()
        for path, _mime in routes.values():
            self.assertTrue(os.path.isfile(path), path)
        self.assertTrue(os.path.isfile(bridge))
        self.assertIn('kumquat://app' + next(iter(routes)), window.PAGE_URI)

    def test_dark(self):
        for theme, scheme, prefer, dark in (('Mint-Y-Aqua', '', False, False), ('Mint-Y-Dark-Aqua', '', False, True),
                                            ('Adwaita-dark', 'default', False, True), ('Mint-Y-Darker', '', False, False),
                                            ('Mint-Y', 'prefer-dark', False, True), ('Mint-Y-Dark', 'prefer-light', False, False),
                                            ('Adwaita:dark', '', False, True), ('Mint-X', '', True, True)):
            self.assertEqual(window.wants_dark(theme, scheme, prefer), dark, (theme, scheme, prefer))


if __name__ == '__main__':
    unittest.main()

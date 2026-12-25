# SPDX-License-Identifier: AGPL-3.0-or-later
import errno
import os
import sys
import tempfile
import threading
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]

from kumquat_lite.jobs import Queue, make_run
from test_window_fake import backend, wait


class QueueTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.events = []
        self.queue = Queue(make_run(backend()), on_job=self.events.append, concurrency=3,
                           is_video=lambda job: job.path.endswith('.mp4'))

    def tearDown(self):
        self.queue.cancel_all()
        self.queue.wait_idle(5)
        self.tmp.cleanup()

    def make(self, name):
        path = os.path.join(self.tmp.name, name)
        with open(path, 'wb') as f:
            f.write(b'x')
        return path

    def states(self, job_id):
        return [e['state'] for e in self.events if e['id'] == job_id]

    def last(self, job_id):
        return [e for e in self.events if e['id'] == job_id][-1]

    def test_done_with_rising_progress(self):
        self.queue.add('a', self.make('a.docx'), 'pdf')
        self.assertTrue(self.queue.wait_idle(5))
        self.assertEqual(self.states('a')[:2], ['queued', 'running'])
        self.assertEqual(self.last('a')['state'], 'done')
        self.assertEqual(self.last('a')['progress'], 1)
        self.assertTrue(os.path.isfile(self.last('a')['outputs'][0]))
        progress = [e['progress'] for e in self.events if e['progress'] is not None]
        self.assertEqual(progress, sorted(progress))

    def test_three_at_once_and_one_video(self):
        for i in range(2):
            self.queue.add(f'v{i}', self.make(f'slow{i}.mp4'), 'mp3')
        for i in range(3):
            self.queue.add(f'd{i}', self.make(f'slow{i}.docx'), 'pdf')
        self.assertEqual(len(self.queue.running), 3)
        self.assertEqual(sorted(self.queue.running), ['d0', 'd1', 'v0'])

    def test_cancel_waiting_and_running(self):
        for i in range(4):
            self.queue.add(i, self.make(f'slow{i}.docx'), 'pdf')
        self.queue.cancel(3)
        self.assertEqual(self.states(3), ['queued', 'cancelled'])
        self.queue.cancel_all()
        self.assertTrue(self.queue.wait_idle(5))
        for i in range(4):
            self.assertEqual(self.last(i)['state'], 'cancelled')
        self.assertFalse([f for f in os.listdir(self.tmp.name) if f.endswith('.pdf')])

    def test_password(self):
        path = self.make('locked.xlsx')
        for job_id, password, state in (('none', None, 'password'), ('wrong', bytearray(b'no'), 'password'), ('right', bytearray(b'secret'), 'done')):
            self.queue.add(job_id, path, 'pdf', password=password)
            self.assertTrue(self.queue.wait_idle(5))
            self.assertEqual(self.last(job_id)['state'], state)
            if password is not None:
                self.assertEqual(password, bytearray(len(password)), 'the password is wiped')

    def test_failures_in_words(self):
        self.queue.add('broken', self.make('broken.pdf'), 'txt')
        self.queue.add('gone', os.path.join(self.tmp.name, 'gone.pdf'), 'txt')
        self.queue.add('folder', self.make('a.pdf'), 'txt', out_dir=os.path.join(self.tmp.name, 'nowhere'))

        def full(*args, **kwargs):
            raise OSError(errno.ENOSPC, 'No space left on device')
        other = Queue(make_run(backend(convert_file=full)), on_job=self.events.append)
        other.add('full', self.make('b.pdf'), 'txt')
        self.assertTrue(self.queue.wait_idle(5) and other.wait_idle(5))
        self.assertEqual(self.last('broken')['error'], 'This file is damaged')
        self.assertEqual(self.last('gone')['error'], 'The file is no longer there')
        self.assertIn('not available', self.last('folder')['error'])
        self.assertEqual(self.last('full')['error'], 'There is no space left on the disk')

    def test_the_same_id_twice(self):
        path = self.make('slow.docx')
        self.assertTrue(self.queue.add('a', path, 'pdf'))
        self.assertFalse(self.queue.add('a', path, 'pdf'))


if __name__ == '__main__':
    unittest.main()

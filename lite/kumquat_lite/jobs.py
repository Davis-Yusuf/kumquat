# SPDX-License-Identifier: AGPL-3.0-or-later
"""The conversion queue: a few jobs at once, video one at a time, each cancellable (the rules of src/features/jobs).

Every change of a job is reported to on_job as {id, state, progress: 0..1 or None, outputs, error}. on_job is called with the
queue's lock held, so that the events of a job arrive in order: it must hand the event on and not block."""

import errno
import math
import os
import threading
from dataclasses import dataclass, field

# Error codes from the file system, in words.
PLAIN = {
    errno.ENOSPC: 'There is no space left on the disk',
    errno.EACCES: 'Kumquat is not allowed to write there. Choose another folder to save to',
    errno.EPERM: 'Kumquat is not allowed to write there. Choose another folder to save to',
    errno.EROFS: 'That place is read-only. Choose another folder to save to',
    errno.ENOENT: 'The file is no longer there',
}
# PasswordError kinds that typing a (different) password can fix.
ASKABLE = {'needed', 'wrong'}


class _LockError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind


_LockError.__name__ = 'PasswordError'


def wipe(password):
    if isinstance(password, bytearray):
        password[:] = bytes(len(password))


@dataclass
class Job:
    id: object
    path: str
    to: str
    out_dir: str = None
    password: bytearray = None
    cancel: threading.Event = field(default_factory=threading.Event)
    progress: float = None
    video: bool = False


def make_run(converter):
    """What one job does: makes sure the file and folder are there and the password (if one is needed) fits, then converts.
    converter has convert_file, probe_locked and check_password (the API of convert.py)."""
    def run(job, progress):
        if not os.path.exists(job.path):
            raise RuntimeError('The file is no longer there')
        if job.out_dir and not os.path.isdir(job.out_dir):
            raise RuntimeError('The folder chosen for saving is not available. Choose another one')
        locked = converter.probe_locked(job.path)
        if locked == 'unsupported':
            raise _LockError(locked, "This file's protection is not supported")
        if locked == 'engine':
            raise _LockError(locked, 'This file is protected, and the tool that opens protected files is not installed')
        password = None
        if locked == 'needed':
            if not job.password:
                raise _LockError('needed', 'This file is protected. Type its password')
            password = bytes(job.password)
            if not converter.check_password(job.path, password):
                raise _LockError('wrong', 'That password is not correct')
        return converter.convert_file(job.path, job.to, out_dir=job.out_dir or None, password=password,
                                      progress=progress, cancel=job.cancel)
    return run


class Queue:
    """run(job, progress) -> [paths written]; job.cancel is set to stop it. is_video(job): must not run beside another video."""

    def __init__(self, run, on_job=lambda event: None, is_video=lambda job: False, concurrency=None):
        self.run = run
        self.on_job = on_job
        self.is_video = is_video
        self.concurrency = concurrency or min(3, os.cpu_count() or 1)
        self.waiting = []
        self.running = {}                                 # id -> Job
        self._lock = threading.RLock()
        self._idle = threading.Condition(self._lock)

    def has(self, job_id):
        with self._lock:
            return job_id in self.running or any(j.id == job_id for j in self.waiting)

    def busy(self):
        with self._lock:
            return bool(self.running or self.waiting)

    def wait_idle(self, timeout=None):
        """True once nothing is queued or running, so after cancel_all() the partial files are gone."""
        with self._idle:
            return self._idle.wait_for(lambda: not (self.running or self.waiting), timeout)

    def add(self, id, path, to, out_dir=None, password=None):
        """The queue owns the password (a bytearray) and overwrites it when the job ends."""
        with self._lock:
            if self.has(id):
                wipe(password)
                return False
            self.waiting.append(Job(id, path, to, out_dir, password))
            self._emit(id, 'queued')
            self._pump()
            return True

    def cancel(self, job_id):
        with self._lock:
            for index, job in enumerate(self.waiting):
                if job.id == job_id:
                    del self.waiting[index]
                    wipe(job.password)
                    self._emit(job_id, 'cancelled')
                    self._settle()
                    return
            if job_id in self.running:
                self.running[job_id].cancel.set()      # reported once the conversion has stopped and cleaned up

    def cancel_all(self):
        with self._lock:
            for job_id in [j.id for j in self.waiting] + list(self.running):
                self.cancel(job_id)

    def _emit(self, job_id, state, progress=None, outputs=(), error=None):
        try:
            self.on_job({'id': job_id, 'state': state, 'progress': progress, 'outputs': list(outputs), 'error': error})
        except Exception as e:                            # a lost listener must not stall the queue
            print(f'kumquat-lite: job event lost: {e}', file=__import__('sys').stderr)

    def _settle(self):
        if not (self.running or self.waiting):
            self._idle.notify_all()

    def _pump(self):
        while len(self.running) < self.concurrency:
            video_running = any(j.video for j in self.running.values())
            index = next((i for i, j in enumerate(self.waiting) if not (video_running and self.is_video(j))), None)
            if index is None:
                return
            job = self.waiting.pop(index)
            job.video = self.is_video(job)
            self.running[job.id] = job
            self._emit(job.id, 'running')
            threading.Thread(target=self._work, args=(job,), daemon=True, name=f'convert-{job.id}').start()

    def _progress(self, job, value):
        if not isinstance(value, (int, float)) or not math.isfinite(value):
            return
        with self._lock:
            if job.cancel.is_set() or self.running.get(job.id) is not job:
                return
            job.progress = max(job.progress or 0, min(1, value))
            self._emit(job.id, 'running', progress=job.progress)

    def _work(self, job):
        try:
            outputs = self.run(job, lambda value: self._progress(job, value))
            result = {'state': 'done', 'progress': 1, 'outputs': outputs}
        except BaseException as e:
            name = type(e).__name__
            if job.cancel.is_set() or name == 'Cancelled':
                result = {'state': 'cancelled'}
            elif name == 'PasswordError' and getattr(e, 'kind', None) in ASKABLE:
                result = {'state': 'password', 'error': str(e)}
            elif isinstance(e, OSError) and e.errno in PLAIN:
                result = {'state': 'failed', 'error': PLAIN[e.errno]}
            else:
                result = {'state': 'failed', 'error': str(e) or 'The conversion failed'}
        wipe(job.password)
        with self._lock:
            del self.running[job.id]
            self._emit(job.id, **result)
            self._pump()
            self._settle()

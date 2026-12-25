# SPDX-License-Identifier: AGPL-3.0-or-later
"""A stand-in for the conversion modules, so that the queue, the command line and the window are tested on their own."""
import os
import time
import types


class Cancelled(Exception):
    pass


class PasswordError(Exception):
    def __init__(self, message, kind):
        super().__init__(message)
        self.kind = kind


class ConversionError(Exception):
    pass


TARGETS = {'docx': ['pdf', 'md', 'txt'], 'pdf': ['docx', 'txt'], 'png': ['jpg', 'pdf'], 'jpg': ['png', 'pdf'], 'mp4': ['mp3'], 'xlsx': ['pdf', 'csv']}
GROUPS = {'docx': 'doc', 'pdf': 'pdf', 'png': 'image', 'jpg': 'image', 'mp4': 'video', 'xlsx': 'sheet', 'md': 'doc', 'txt': 'doc'}


def ext_of(path):
    return 'folder' if os.path.isdir(path) else os.path.splitext(path)[1][1:].lower()


def targets_for(paths):
    per = [TARGETS.get(ext_of(p), []) for p in paths]
    common = [t for t in per[0] if all(t in other for other in per[1:])] if per else []
    return [{'id': t, 'ext': t, 'label': t.upper(), 'sub': ''} for t in common]


def probe_locked(path):
    return 'needed' if 'locked' in os.path.basename(path) else None


def check_password(path, password):
    return password == b'secret'


def convert_file(src, to, *, out_dir=None, password=None, progress=None, cancel=None):
    name = os.path.basename(src)
    if 'broken' in name:
        raise ConversionError('This file is damaged')
    for step in range(1, 100 if 'slow' in name else 3):
        if cancel is not None and cancel.wait(0.02):
            raise Cancelled()
        if progress:
            progress(step / 100)
    out = os.path.join(out_dir or os.path.dirname(src), f'{os.path.splitext(name)[0]}.{to}')
    with open(out, 'wb') as f:
        f.write(b'converted')
    return [out]


def backend(**changes):
    values = dict(ext_of=ext_of, group_of=GROUPS.get, targets_for=targets_for, explain_no_targets=lambda paths: {'title': 'no', 'detail': ''},
                  detect=lambda: dict.fromkeys(('soffice', 'pandoc', 'pdf', 'ocr', 'unlock', 'heic', 'ffmpeg', 'sevenZip'), '/usr/bin/x'),
                  convert_file=convert_file, probe_locked=probe_locked, check_password=check_password)
    values.update(changes)
    return types.SimpleNamespace(**values)


def wait(condition, seconds=5):
    end = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > end:
            raise AssertionError('timed out')
        time.sleep(0.01)

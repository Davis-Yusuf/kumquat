# SPDX-License-Identifier: AGPL-3.0-or-later
"""Runs a task of worker.py in a process of its own: PyMuPDF is not thread-safe, a cancel must stop the work at once, and a
file that brings a decoder down must not take the app with it."""
import json

from . import layout, proc
from .errors import ConversionError


def run(task, params, cancel=None, progress=None, timeout=3600):
    lines = []

    def on_line(line):
        if line.startswith("KUMQUAT_PROGRESS "):
            if progress:
                progress(min(0.99, float(line.split()[1])))
        elif line.startswith("KUMQUAT_RESULT "):
            lines.append(line[15:])

    env = layout.python_env(layout.PACKAGE_ROOT)
    try:
        proc.run([layout.python(), "-W", "ignore", "-B", "-s", "-m", "kumquat_lite.converters.worker", task], cancel=cancel,
                 input=json.dumps(params).encode("ascii"), env=env, cwd=layout.PACKAGE_ROOT, on_line=on_line, timeout=timeout)
    except proc.Failed as e:
        if e.code is not None and e.code < 0:
            raise ConversionError("The converter stopped unexpectedly: this file may be damaged or too large")
        raise
    return json.loads(lines[-1]) if lines else None

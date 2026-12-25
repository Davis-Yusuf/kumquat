# SPDX-License-Identifier: AGPL-3.0-or-later
"""The work done in Python itself, each task in a process of its own (worker_call.py starts it): pictures, PDF pages,
spreadsheet cells, and writing the Word, Excel and PowerPoint files that the desktop app writes in JavaScript.

usage: python -m kumquat_lite.converters.worker <task>   with the task's parameters as JSON on standard input"""
import json
import os
import sys


def main():
    from . import documents, pictures, tables, slides

    tasks = {**documents.TASKS, **pictures.TASKS, **tables.TASKS, **slides.TASKS}
    params = json.loads(sys.stdin.buffer.read())
    try:
        result = tasks[sys.argv[1]](**params)
    except Exception as e:                                           # one line, which the app shows
        message = str(e).replace("\n", " ").strip() or type(e).__name__
        if isinstance(e, MemoryError):
            message = "This file is too large to convert"
        elif isinstance(e, OSError) and e.errno == 28:
            message = "ENOSPC: No space left on device"
        sys.stderr.write(message[:300] + "\n")
        sys.exit(1)
    print("\nKUMQUAT_RESULT " + json.dumps(result), flush=True)


if __name__ == "__main__":
    main()

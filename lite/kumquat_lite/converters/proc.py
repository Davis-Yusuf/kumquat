# SPDX-License-Identifier: AGPL-3.0-or-later
"""Running helper programs. Every helper starts in a process group of its own, so that stopping it also stops what it started
(soffice starts soffice.bin). Every one is tracked, so quitting in the middle of a job leaves none running."""
import atexit
import collections
import os
import re
import signal
import subprocess
import threading
import time

from .errors import Cancelled, ConversionError

GRACE = 2.0
_running = set()
_lock = threading.Lock()


class Failed(ConversionError):
    """A helper ended badly. `tail` holds the last lines it wrote, `code` its exit status."""

    def __init__(self, message, code=None, tail=()):
        super().__init__(message)
        self.code = code
        self.tail = list(tail)


def helper_env(extra=None):
    """The environment helpers get. A value of None in `extra` removes the variable."""
    env = dict(os.environ)
    env["LC_ALL"] = "C.UTF-8"                                    # file names with accents, and messages in English
    env.pop("LANGUAGE", None)
    for name, value in (extra or {}).items():
        if value is None:
            env.pop(name, None)
        else:
            env[name] = value
    return env


def _signal_group(process, sig):
    try:
        os.killpg(process.pid, sig)
    except (ProcessLookupError, PermissionError):
        pass


def stop(process):
    """SIGTERM to the helper's group, then SIGKILL to whatever is left of it two seconds later."""
    _signal_group(process, signal.SIGTERM)
    end = time.monotonic() + GRACE
    while time.monotonic() < end:
        process.poll()
        try:
            os.killpg(process.pid, 0)
        except (ProcessLookupError, PermissionError):
            break
        time.sleep(0.02)
    _signal_group(process, signal.SIGKILL)
    process.wait()


def kill_all():
    with _lock:
        processes = list(_running)
    for p in processes:
        _signal_group(p, signal.SIGKILL)


atexit.register(kill_all)


def _meaningful(lines, fallback):
    for line in reversed(lines):
        line = line.strip()
        if re.search(r"[A-Za-z]{3}", line) and not re.match(r"\[(INFO|WARNING)\]", line):
            return line[:300]
    return fallback


def run(args, *, cancel=None, cwd=None, env=None, input=None, on_line=None, timeout=180, max_output=16 * 1024 * 1024):
    """Runs a program and returns its stdout. `on_line(line)` sees every line of both streams as it arrives (a carriage return ends
    a line too). `input` (bytes) goes to standard input, which is always closed afterwards: 7-Zip waits at its password prompt for
    as long as the pipe stays open. Raises Cancelled when `cancel` is set, Failed when the program fails."""
    if cancel is not None and cancel.is_set():
        raise Cancelled()
    try:
        process = subprocess.Popen(args, cwd=cwd, env=helper_env(env), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, start_new_session=True)
    except OSError as e:
        raise Failed("Could not start %s: %s" % (os.path.basename(args[0]), e.strerror))
    with _lock:
        _running.add(process)
    out, tails = [], {0: collections.deque(maxlen=30), 1: collections.deque(maxlen=30)}
    size = [0]
    overflow = threading.Event()

    def read(stream, index):
        rest = b""
        while True:
            chunk = stream.read1(65536)
            if not chunk:
                break
            if index == 0:
                size[0] += len(chunk)
                if size[0] > max_output:
                    overflow.set()
                else:
                    out.append(chunk)
            parts = re.split(rb"\r\n|\r|\n", rest + chunk)
            rest = parts.pop()[-65536:]
            for part in parts:
                emit(part, index)
        emit(rest, index)

    def emit(part, index):
        if not part:
            return
        line = part.decode("utf-8", "replace")
        tails[index].append(line)
        if on_line:
            try:
                on_line(line)
            except Exception:                                      # a bad progress parser must never fail a conversion
                pass

    threads = [threading.Thread(target=read, args=(s, i), daemon=True) for i, s in enumerate((process.stdout, process.stderr))]
    failure = None
    try:
        for t in threads:
            t.start()
        try:
            if input:
                process.stdin.write(input)
            process.stdin.close()
        except OSError:
            pass
        end = time.monotonic() + timeout
        while True:
            try:
                process.wait(0.05)
                break
            except subprocess.TimeoutExpired:
                pass
            if cancel is not None and cancel.is_set():
                stop(process)
                raise Cancelled()
            if overflow.is_set():
                failure = "The program wrote too much output"
            elif time.monotonic() > end:
                failure = "The program took too long and was stopped"
            if failure:
                stop(process)
                break
        for t in threads:
            t.join(5)
        if any(t.is_alive() for t in threads):                     # something it started still holds the pipes
            _signal_group(process, signal.SIGKILL)
            for t in threads:
                t.join(5)
    finally:
        if process.poll() is None:
            stop(process)
        with _lock:
            _running.discard(process)
        for stream in (process.stdout, process.stderr):
            try:
                stream.close()
            except OSError:
                pass
    if cancel is not None and cancel.is_set():
        raise Cancelled()
    if process.returncode == 0 and not failure and not overflow.is_set():
        return b"".join(out).decode("utf-8", "replace")
    code = process.returncode
    fallback = "The program ended with %s" % ("signal %d" % -code if code < 0 else "code %d" % code)
    tail = list(tails[1] or tails[0])
    raise Failed(failure or _meaningful(tail, fallback), code, list(tails[0]) + list(tails[1]))

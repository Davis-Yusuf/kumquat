# SPDX-License-Identifier: AGPL-3.0-or-later
"""The command line: reading it, and converting without a window (the rules of src/app/cli.js). No GTK in here."""

import json
import os
import re
import signal
import sys
import types
import urllib.parse
from dataclasses import dataclass, field

from . import __version__
from .jobs import Queue, make_run

USAGE = """Usage:
  kumquat-lite [files...]                 open the window with the files loaded
  kumquat-lite --to=FORMAT files...       open the window and convert the files at once
  kumquat-lite --headless --to=FORMAT [--out-dir=DIR] files...
                                          convert without a window, print the files written
  kumquat-lite --engines                  print the converters found, as JSON
  kumquat-lite --version                  print the version
  kumquat-lite --help                     print this text
"""


def backend():
    """The conversion modules. Imported when first needed, so --help and --version start at once."""
    from . import catalog, convert, engines
    return types.SimpleNamespace(
        ext_of=catalog.ext_of, group_of=catalog.group_of, targets_for=catalog.targets_for,
        explain_no_targets=catalog.explain_no_targets, detect=engines.detect,
        convert_file=convert.convert_file, probe_locked=convert.probe_locked, check_password=convert.check_password)


@dataclass
class Args:
    command: str = 'window'           # window | headless | engines | help | version | error
    files: list = field(default_factory=list)
    to: str = None
    out_dir: str = None
    error: str = None


def _from_uri(uri):
    parts = urllib.parse.urlsplit(uri)
    if parts.netloc not in ('', 'localhost'):
        raise ValueError(uri)
    path = os.fsdecode(urllib.parse.unquote_to_bytes(parts.path))
    if not path or '\0' in path:
        raise ValueError(uri)
    return path


def parse_args(argv, cwd=None):
    cwd = cwd or os.getcwd()
    args = Args()
    commands = []
    options_over = False

    def fail(error):
        return Args(command='error', error=error)

    def absolute(path):
        return os.path.normpath(os.path.join(cwd, path))

    for arg in argv:
        if not options_over and arg == '--':
            options_over = True
        elif not options_over and arg.startswith('-') and arg != '-':
            name, equals, value = arg.partition('=')
            if name in ('--headless', '--engines', '--help', '-h', '--version') and not equals:
                commands.append('help' if name == '-h' else name[2:])
            elif name == '--to' and re.fullmatch(r'[A-Za-z0-9]{1,8}', value):
                args.to = value.lower()
            elif name == '--out-dir' and value:
                args.out_dir = absolute(value)
            else:
                return fail(f'Unknown or incomplete option: {arg}')
        elif arg:
            try:
                args.files.append(_from_uri(arg) if arg.startswith('file://') else absolute(arg))
            except ValueError:
                return fail(f'Not a local file: {arg}')
    if 'help' in commands:
        return Args(command='help')
    if 'version' in commands:
        return Args(command='version')
    if len(commands) > 1:
        return fail('Use only one of --headless and --engines')
    if commands:
        args.command = commands[0]
    if args.command == 'headless' and not (args.to and args.files):
        return fail('--headless needs --to=FORMAT and at least one file')
    if args.command == 'window' and args.to and not args.files:
        return fail('--to needs at least one file')
    if args.command != 'headless' and args.out_dir:
        return fail('--out-dir only works with --headless')
    if args.command not in ('window', 'headless') and (args.files or args.to):
        return fail(f'--{args.command} takes no files or format')
    return args


def target_ids(targets):
    return [t if isinstance(t, str) else t['id'] for t in targets]


def run_headless(args, be, say, complain, on_queue=lambda queue: None):
    """Converts every file and returns the exit code: 0, or 1 if any failed."""
    failed = []

    def fail(path, why):
        failed.append(path)
        complain(f'{path}: {why}')

    def on_job(event):
        state, path = event['state'], args.files[event['id']]
        if state == 'done':
            for output in event['outputs']:
                say(output)
        elif state == 'failed':
            fail(path, event['error'])
        elif state == 'password':
            fail(path, f"{event['error']}. Open it in the Kumquat window to type the password")
        elif state == 'cancelled':
            fail(path, 'cancelled')

    queue = Queue(make_run(be), on_job=on_job, is_video=lambda job: be.group_of(be.ext_of(job.path)) == 'video')
    on_queue(queue)
    for index, path in enumerate(args.files):
        # Already what was asked for (a menu entry on a mix of formats): left alone, and no failure.
        if be.ext_of(path) == args.to and os.path.exists(path):
            complain(f'{path}: already {args.to.upper()}, so it is left as it is')
            continue
        targets = target_ids(be.targets_for([path]))
        if args.to in targets:
            queue.add(index, path, args.to, out_dir=args.out_dir)
        else:
            fail(path, f'cannot be converted to {args.to}' + (f" (possible: {', '.join(targets)})" if targets else ''))
    # a timeout, so that signals are handled while waiting
    while not queue.wait_idle(0.2):
        pass
    return 1 if failed else 0


def _say(stream):
    def write(line):
        # surrogateescape: a file name that is not UTF-8 is written as it is on disk
        stream.buffer.write(os.fsencode(line) + b'\n')
        stream.flush()
    return write


def _headless(args):
    queues = []
    stopped = []

    # Ctrl+C or a logout: stop the conversions first, so their partial files are removed.
    def stop(number, _frame):
        stopped.append(number)
        for queue in queues:
            queue.cancel_all()

    for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, stop)
    code = run_headless(args, backend(), _say(sys.stdout), _say(sys.stderr), on_queue=queues.append)
    return 1 if stopped else code


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    if args.command == 'error':
        _say(sys.stderr)(f'{args.error}\n\n{USAGE}'.rstrip('\n'))
        return 2
    if args.command == 'help':
        sys.stdout.write(USAGE)
    elif args.command == 'version':
        print(f'Kumquat Lite {__version__}')
    elif args.command == 'engines':
        print(json.dumps(backend().detect(), indent=2))
    elif args.command == 'headless':
        return _headless(args)
    else:
        try:
            from . import window
            return window.run(args)
        except (ImportError, ValueError) as e:
            print(f'Kumquat Lite could not open its window: {e}', file=sys.stderr)
            return 1
    return 0

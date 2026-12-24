// SPDX-License-Identifier: AGPL-3.0-or-later
// The command line: reading it, and converting without a window. No Electron in here, so it is tested on its own.
const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');
const { Queue } = require('../features/jobs');

const USAGE = `Usage:
  kumquat [files...]                 open the window with the files loaded
  kumquat --to=FORMAT files...       open the window and convert the files at once
  kumquat --headless --to=FORMAT [--out-dir=DIR] files...
                                     convert without a window, print the files written
  kumquat --install-menu             add the Dolphin right-click and app menu entries
  kumquat --remove-menu              remove them
  kumquat --engines                  print the converters found, as JSON
  kumquat --version                  print the version
  kumquat --help                     print this text
`;

// Switches that Chromium and Electron read themselves (some are added by launchers such as AppImage).
const CHROMIUM = /^--(no-sandbox|disable-[\w-]+|enable-[\w-]+|ozone-platform(-hint)?|inspect(-brk)?|remote-debugging-port|user-data-dir|password-store|force-device-scale-factor|js-flags|trace-warnings|no-zygote|in-process-gpu|use-gl|use-angle|lang|class|allow-file-access-from-files|original-process-start-time|xdg-portal-required-version)(=.*)?$/;

// Our own arguments from process.argv: without the program, Chromium's switches and, from source, the app folder.
function userArgs(argv, isPackaged) {
  const args = argv.slice(1);
  const end = args.indexOf('--');
  const head = (end < 0 ? args : args.slice(0, end)).filter((a) => !CHROMIUM.test(a));
  const all = end < 0 ? head : [...head, ...args.slice(end)];
  if (!isPackaged) {
    const app = all.findIndex((a) => !a.startsWith('-'));
    if (app >= 0) all.splice(app, 1);
  }
  return all;
}

// -> { command: 'window' | 'headless' | 'install-menu' | 'remove-menu' | 'engines' | 'help' | 'version' | 'error', files, to, outDir, error }
function parseArgs(args, cwd = process.cwd()) {
  const result = { command: 'window', files: [], to: null, outDir: null, error: null };
  const fail = (error) => ({ ...result, command: 'error', error });
  const commands = [];
  let optionsOver = false;
  for (const arg of args) {
    if (!optionsOver && arg === '--') optionsOver = true;
    else if (!optionsOver && arg.startsWith('-') && arg !== '-') {
      const eq = arg.indexOf('=');
      const name = eq < 0 ? arg : arg.slice(0, eq);
      const value = eq < 0 ? null : arg.slice(eq + 1);
      if (['--headless', '--install-menu', '--remove-menu', '--engines', '--help', '-h', '--version'].includes(name) && value === null) commands.push(name === '-h' ? 'help' : name.slice(2));
      else if (name === '--to' && value && /^[a-z0-9]{1,8}$/i.test(value)) result.to = value.toLowerCase();
      else if (name === '--out-dir' && value) result.outDir = path.resolve(cwd, value);
      else return fail(`Unknown or incomplete option: ${arg}`);
    } else if (arg) {
      try { result.files.push(arg.startsWith('file://') ? fileURLToPath(arg) : path.resolve(cwd, arg)); } catch { return fail(`Not a local file: ${arg}`); }
    }
  }
  if (commands.includes('help')) return { ...result, command: 'help' };
  if (commands.includes('version')) return { ...result, command: 'version' };
  if (commands.length > 1) return fail('Use only one of --headless, --install-menu, --remove-menu and --engines');
  if (commands.length) result.command = commands[0];
  if (result.command === 'headless' && (!result.to || !result.files.length)) return fail('--headless needs --to=FORMAT and at least one file');
  if (result.command === 'window' && result.to && !result.files.length) return fail('--to needs at least one file');
  if (result.command !== 'headless' && result.outDir) return fail('--out-dir only works with --headless');
  if (!['window', 'headless'].includes(result.command) && (result.files.length || result.to)) return fail(`--${result.command} takes no files or format`);
  return result;
}

// Converts every file and resolves with the exit code: 0, or 1 if any failed. say: a written path; complain: what went wrong.
// run: what a job does (features/jobs/run.js). onQueue: handed the queue, so a signal can cancel it.
async function runHeadless({ files, to, outDir }, { conversion, run, say, complain, onQueue }) {
  let failed = 0;
  const fail = (file, why) => { failed++; complain(`${file}: ${why}`); };
  const queue = new Queue({
    run,
    isVideo: (job) => conversion.groupOf(conversion.extOf(job.path)) === 'video',
    onJob: ({ id, state, outputs, error }) => {
      if (state === 'done') outputs.forEach(say);
      else if (state === 'failed') fail(files[id], error);
      else if (state === 'password') fail(files[id], `${error}. Open it in the Kumquat window to type the password`);
      else if (state === 'cancelled') fail(files[id], 'cancelled');
    },
  });
  onQueue?.(queue);
  files.forEach((file, id) => {
    // Already what was asked for (a menu entry on a mix of formats): left alone, and no failure.
    if (conversion.extOf(file) === to && fs.existsSync(file)) return complain(`${file}: already ${to.toUpperCase()}, so it is left as it is`);
    const targets = conversion.targetsFor([file]);
    if (targets.some((t) => t.id === to)) queue.add({ id, path: file, to, outDir });
    else fail(file, `cannot be converted to ${to}${targets.length ? ` (possible: ${targets.map((t) => t.id).join(', ')})` : ''}`);
  });
  await queue.idle();
  return failed ? 1 : 0;
}

module.exports = { USAGE, userArgs, parseArgs, runHeadless };

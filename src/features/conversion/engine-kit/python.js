// SPDX-License-Identifier: AGPL-3.0-or-later
// Python helpers: finding a Python that has the packages an engine needs, and running one of Pomelo's scripts with it.
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { run } = require('./run');
const log = require('#shared/node/log');
const { pyenvPython, scriptPath, vendorRoots } = require('#shared/node/paths');
const { where } = require('#shared/node/which');

// Every package findPython is asked for must be listed: one look at a Python reports them all.
const MODULES = ['pymupdf', 'docx', 'rapidocr', 'msoffcrypto', 'pillow_heif', 'PIL'];

// find_spec looks for a package without importing it: importing PyMuPDF and onnxruntime cold costs seconds.
const PROBE = 'import importlib.util as u, json, sys; print(json.dumps({m: u.find_spec(m) is not None for m in sys.argv[1:]}))';

// Pomelo's own environment, then a developer's vendor/pyenv, then a Python on PATH. The Microsoft Store's python.exe in WindowsApps is
// a placeholder that opens the Store, not a Python.
function pythons() {
  const envs = [pyenvPython(), ...vendorRoots().map((v) => pyenvPython(v))].filter((p) => fs.existsSync(p));
  const onPath = ['python.exe', 'py.exe'].map(where).filter((p) => p && !/\\WindowsApps\\/i.test(p));
  return [...envs, ...onPath];
}

// A virtual environment's packages can be read from its folder, which saves starting its Python: a third of Pomelo's start-up.
// null when `py` is not in an environment that keeps to its own packages.
function packagesInEnv(py) {
  const env = path.dirname(path.dirname(py));
  let config;
  try { config = fs.readFileSync(path.join(env, 'pyvenv.cfg'), 'utf8'); } catch { return null; }
  const base = /^home\s*=\s*(.+?)\s*$/m.exec(config)?.[1];
  if (!base || !/^include-system-site-packages\s*=\s*false\s*$/m.test(config)) return null;
  if (!fs.existsSync(path.join(base, 'python.exe'))) return {};        // the Python it was made from was removed, so it cannot start
  return Object.fromEntries(MODULES.map((m) => [m, fs.existsSync(path.join(env, 'Lib', 'site-packages', m))]));
}

function askPython(py) {
  const started = Date.now();
  try {
    return JSON.parse(childProcess.execFileSync(py, ['-W', 'ignore', '-c', PROBE, ...MODULES], { windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }));
  } catch {
    return {};
  } finally {
    log('probed a Python in', log.took(started));
  }
}

const probed = new Map();

function packagesOf(py) {
  if (!probed.has(py)) probed.set(py, packagesInEnv(py) ?? askPython(py));
  return probed.get(py);
}

// The answers are kept until the next detection pass starts, so each Python is looked at once however many engines ask.
const forgetPythons = () => probed.clear();

// First Python that has all of `modules` (a comma-separated list of names from MODULES), or null. Whether they import is not checked
// here: the installer does that, and a conversion that cannot import reports it.
function findPython(modules) {
  const wanted = modules.split(',').map((m) => m.trim());
  return pythons().find((py) => wanted.every((m) => packagesOf(py)[m])) ?? null;
}

// Turns a script's output into a 0..1 progress figure: the scripts print "POMELO_PROGRESS 0.4" as they go.
function progressReader(onProgress) {
  if (!onProgress) return undefined;
  return (line) => {
    const own = /^POMELO_PROGRESS ([0-9.]+)/.exec(line);
    if (own) onProgress(Math.min(0.99, +own[1]));
  };
}

// A long PDF (or a scan, which is read page by page) needs longer than a short one: ten minutes, and two more for every ten pages.
function timeoutFor(src) {
  let pages = 1;
  try { pages = Math.max(1, Math.ceil(fs.statSync(src).size / 60000)); } catch { /* the script reports a missing file */ }
  return Math.min(4 * 3600 * 1000, 600000 + Math.ceil(pages / 10) * 120000);
}

// Runs python/<script> with `python`. The time limit comes from the size of `src`, unless `timeout` is given. input: written to the script's standard input.
function runHelper(python, script, args, { src, onProgress, timeout, input } = {}) {
  // PYTHONSAFEPATH (Python 3.11+) would keep the script's own folder off sys.path, and the scripts import their neighbours from it.
  return run(python, ['-W', 'ignore', scriptPath(script), ...args], { timeout: timeout ?? timeoutFor(src), onLine: progressReader(onProgress), env: { PYTHONSAFEPATH: '' }, input });
}

module.exports = { findPython, forgetPythons, runHelper, progressReader, timeoutFor };

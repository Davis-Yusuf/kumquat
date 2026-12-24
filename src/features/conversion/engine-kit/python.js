// SPDX-License-Identifier: AGPL-3.0-or-later
// Python helpers: finding a Python that has the packages an engine needs, and running one of Kumquat's scripts with it.
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { run } = require('./run');
const log = require('#shared/node/log');
const { helperEnv } = require('#shared/node/env');
const { engineRoots, scriptPath } = require('#shared/node/paths');
const { where, isProgram } = require('#shared/node/which');

// Every package findPython is asked for must be listed: one look at a Python reports them all.
const MODULES = ['pymupdf', 'docx', 'rapidocr', 'msoffcrypto', 'pillow_heif', 'PIL'];

// find_spec looks for a package without importing it: importing PyMuPDF and onnxruntime cold costs seconds.
const PROBE = 'import importlib.util as u, json, sys; print(json.dumps({m: u.find_spec(m) is not None for m in sys.argv[1:]}))';

// KUMQUAT_PYTHON when set, then the shipped Python, then python3 on PATH.
function pythons() {
  const shipped = engineRoots().map((r) => path.join(r, 'python', 'bin', 'python3'));
  return [process.env.KUMQUAT_PYTHON, ...shipped, where('python3')].filter((p) => p && isProgram(p));
}

// The shipped Python sees only its own packages: nothing of the user's site folder, PYTHONHOME or PYTHONPATH. Another Python is the
// user's to set up, and may well have the packages in just those places.
function pythonEnv(py) {
  const shipped = engineRoots().some((r) => py.startsWith(path.join(r, 'python') + path.sep));
  return shipped ? { PYTHONNOUSERSITE: '1', PYTHONHOME: undefined, PYTHONPATH: undefined } : {};
}

function askPython(py) {
  const started = Date.now();
  try {
    return JSON.parse(childProcess.execFileSync(py, ['-W', 'ignore', '-c', PROBE, ...MODULES], { timeout: 30000, env: helperEnv(pythonEnv(py)), stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }));
  } catch {
    return {};
  } finally {
    log('probed a Python in', log.took(started));
  }
}

const probed = new Map();

function packagesOf(py) {
  if (!probed.has(py)) probed.set(py, askPython(py));
  return probed.get(py);
}

// The answers are kept until the next detection pass starts, so each Python is looked at once however many engines ask.
const forgetPythons = () => probed.clear();

// First Python that has all of `modules` (a comma-separated list of names from MODULES), or null. Whether they import is not checked
// here: a conversion that cannot import reports it.
function findPython(modules) {
  const wanted = modules.split(',').map((m) => m.trim());
  return pythons().find((py) => wanted.every((m) => packagesOf(py)[m])) ?? null;
}

// Turns a script's output into a 0..1 progress figure: the scripts print "KUMQUAT_PROGRESS 0.4" as they go.
function progressReader(onProgress) {
  if (!onProgress) return undefined;
  return (line) => {
    const own = /^KUMQUAT_PROGRESS ([0-9.]+)/.exec(line);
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
  return run(python, ['-W', 'ignore', scriptPath(script), ...args], { timeout: timeout ?? timeoutFor(src), onLine: progressReader(onProgress), env: { ...pythonEnv(python), PYTHONSAFEPATH: '' }, input });
}

module.exports = { findPython, forgetPythons, runHelper, progressReader, timeoutFor, pythonEnv };

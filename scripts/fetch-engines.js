#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Fills vendor/engines/ with the helper programs Kumquat ships: ffmpeg, ffprobe, 7zz, pandoc and a relocatable Python with
// the packages of python/requirements.txt. Every download is pinned in engines.json by URL and SHA-256; a mismatch aborts.
// Safe to run again: it does nothing when vendor/engines matches the pins, and downloads are kept in vendor/cache/.
//   node scripts/fetch-engines.js [--force]
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PINS_FILE = path.join(__dirname, 'engines.json');
const PINS = JSON.parse(fs.readFileSync(PINS_FILE, 'utf8'));
const CACHE = path.join(ROOT, 'vendor', 'cache');
const OUT = path.join(ROOT, 'vendor', 'engines');
const WORK = path.join(ROOT, 'vendor', 'engines.partial');
const REQUIREMENTS = path.join(ROOT, 'python', 'requirements.txt');
const HOSTS = new Set(['github.com', 'pypi.org', 'files.pythonhosted.org']);      // files.pythonhosted.org is where PyPI serves files from

const say = (text) => console.log(`fetch-engines: ${text}`);
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options });

// Changes to the pins, the package list or this script rebuild the folder.
const stampText = () => crypto.createHash('sha256').update([PINS_FILE, REQUIREMENTS, __filename].map(sha256).join()).digest('hex');

// The wheels are pinned one by one, so requirements.txt is only the list they must agree with.
function checkRequirements() {
  const norm = (name) => name.toLowerCase().replace(/[-_.]+/g, '-');
  const pinned = new Map(PINS.pythonPackages.map((p) => [norm(p.name), p.version]));
  for (const line of fs.readFileSync(REQUIREMENTS, 'utf8').split('\n')) {
    const m = /^\s*([A-Za-z0-9_.-]+)\s*==\s*([^\s#;]+)/.exec(line);
    if (m && pinned.get(norm(m[1])) !== m[2]) throw new Error(`python/requirements.txt wants ${m[1]}==${m[2]}, which scripts/engines.json does not pin`);
    if (!m && line.trim() && !line.trim().startsWith('#')) throw new Error(`Cannot read this line of python/requirements.txt: ${line.trim()}`);
  }
}

// -> the path of the verified file in vendor/cache
function download({ url, sha256: want }) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !HOSTS.has(parsed.hostname)) throw new Error(`Not an allowed download host: ${url}`);
  if (!/^[0-9a-f]{64}$/.test(want)) throw new Error(`No SHA-256 pinned for ${url}`);
  const file = path.join(CACHE, decodeURIComponent(path.basename(parsed.pathname)));
  if (fs.existsSync(file) && sha256(file) === want) return file;
  say(`downloading ${url}`);
  const partial = `${file}.part`;
  run('curl', ['--fail', '--location', '--silent', '--show-error', '--retry', '3', '--proto', '=https', '--output', partial, url]);
  const got = sha256(partial);
  if (got !== want) {
    fs.rmSync(partial);
    throw new Error(`${url}\n  has SHA-256 ${got}\n  but       ${want} is pinned. Nothing was installed.`);
  }
  fs.renameSync(partial, file);
  return file;
}

function unpack(archive, ...members) {
  const dir = fs.mkdtempSync(path.join(WORK, 'unpack-'));
  run('tar', ['-xf', archive, '-C', dir, '--no-same-owner', ...members]);
  return dir;
}

function place(from, to, mode = 0o755) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  fs.chmodSync(to, mode);
}

function installPrograms() {
  const bin = path.join(WORK, 'bin');
  const licences = path.join(WORK, 'licenses');

  const ffmpeg = unpack(download(PINS.ffmpeg));
  for (const name of ['ffmpeg', 'ffprobe']) place(path.join(ffmpeg, name), path.join(bin, name));
  place(path.join(ROOT, 'build', 'licenses', 'GPL-3.0.txt'), path.join(licences, 'ffmpeg-GPL-3.0.txt'), 0o644);

  // 7zzs is the statically linked build; the app looks for the name 7zz.
  const seven = unpack(download(PINS.sevenZip), '7zzs', 'License.txt');
  place(path.join(seven, '7zzs'), path.join(bin, '7zz'));
  place(path.join(seven, 'License.txt'), path.join(licences, '7-Zip.txt'), 0o644);

  const top = `pandoc-${PINS.pandoc.version}`;
  const pandoc = unpack(download(PINS.pandoc), `${top}/bin/pandoc`);
  place(path.join(pandoc, top, 'bin', 'pandoc'), path.join(bin, 'pandoc'));
  place(path.join(ROOT, 'build', 'licenses', 'GPL-2.0.txt'), path.join(licences, 'pandoc-GPL-2.0.txt'), 0o644);
}

// Folders of the Python distribution and its packages that nothing runs.
function prunePython(python) {
  const rm = (...parts) => fs.rmSync(path.join(python, ...parts), { recursive: true, force: true });
  const lib = path.join(python, 'lib');
  const stdlib = path.join(lib, `python${PINS.python.version.split('.').slice(0, 2).join('.')}`);
  const site = path.join(stdlib, 'site-packages');

  rm('include');
  rm('share');
  for (const name of fs.readdirSync(lib)) if (/^(tcl|tk|itcl|thread|libtcl|libtk|pkgconfig)/.test(name)) rm('lib', name);
  for (const name of ['test', 'idlelib', 'tkinter', 'turtledemo', 'ensurepip', 'lib2to3', 'pydoc_data']) fs.rmSync(path.join(stdlib, name), { recursive: true, force: true });
  for (const name of fs.readdirSync(stdlib)) if (name.startsWith('config-')) fs.rmSync(path.join(stdlib, name), { recursive: true, force: true });
  for (const name of fs.readdirSync(path.join(stdlib, 'lib-dynload'))) if (name.startsWith('_tkinter')) fs.rmSync(path.join(stdlib, 'lib-dynload', name));
  for (const name of fs.readdirSync(site)) if (/^pip($|-)/.test(name)) fs.rmSync(path.join(site, name), { recursive: true, force: true });
  // Console scripts name the Python they were installed with by absolute path, so they would break when the folder moves.
  for (const name of fs.readdirSync(path.join(python, 'bin'))) if (!/^python(3(\.\d+)?)?$/.test(name)) rm('bin', name);

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (entry.name === 'tests' || entry.name === '__pycache__') fs.rmSync(full, { recursive: true, force: true });
      else walk(full);
    }
  };
  walk(stdlib);
  // pip notes where each wheel was installed from, which is a path on the build machine.
  for (const name of fs.readdirSync(site)) if (name.endsWith('.dist-info')) fs.rmSync(path.join(site, name, 'direct_url.json'), { force: true });
  // C headers and model-building tools that no conversion imports.
  fs.rmSync(path.join(site, 'pymupdf', 'mupdf-devel'), { recursive: true, force: true });
  for (const name of ['quantization', 'tools', 'transformers']) fs.rmSync(path.join(site, 'onnxruntime', name), { recursive: true, force: true });
}

function installPython() {
  const unpacked = unpack(download(PINS.python));
  const python = path.join(WORK, 'python');
  fs.renameSync(path.join(unpacked, 'python'), python);
  const exe = path.join(python, 'bin', 'python3');

  const wheels = PINS.pythonPackages.map(download);
  // -I: nothing from the user's environment or the current folder. --no-deps: engines.json lists every dependency itself.
  run(exe, ['-I', '-m', 'pip', '--isolated', 'install', '--no-index', '--no-deps', '--no-compile', '--no-cache-dir',
    '--disable-pip-version-check', '--no-warn-script-location', ...wheels]);
  run(exe, ['-I', '-m', 'pip', '--isolated', 'check', '--disable-pip-version-check']);

  prunePython(python);
  // Compiled ahead because an AppImage is read-only. The checksum mode keeps the files valid after copying, and -s keeps
  // the build machine's paths out of them.
  run(exe, ['-I', '-m', 'compileall', '-q', '-j', '0', '--invalidation-mode', 'unchecked-hash', '-s', python,
    '-x', 'olefile2\\.py$', path.join(python, 'lib')]);             // olefile2.py is Python 2 code that nothing imports

  // OCR must work offline: RapidOCR's detection, direction and recognition models come inside its wheel.
  const models = path.join(python, 'lib', `python${PINS.python.version.split('.').slice(0, 2).join('.')}`, 'site-packages', 'rapidocr', 'models');
  const found = fs.existsSync(models) ? fs.readdirSync(models).filter((n) => n.endsWith('.onnx')) : [];
  for (const kind of ['det', 'cls', 'rec']) if (!found.some((n) => n.toLowerCase().includes(kind))) throw new Error(`RapidOCR has no ${kind} model in ${models}`);
  say(`OCR models: ${found.join(', ')}`);
}

// Proves what was installed starts, with no environment to lean on.
function check(dir) {
  const quiet = { env: { PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'ignore', 'inherit'] };
  run(path.join(dir, 'bin', 'ffmpeg'), ['-version'], quiet);
  run(path.join(dir, 'bin', 'ffprobe'), ['-version'], quiet);
  run(path.join(dir, 'bin', '7zz'), ['i'], quiet);
  run(path.join(dir, 'bin', 'pandoc'), ['--version'], quiet);
  run(path.join(dir, 'python', 'bin', 'python3'), ['-I', '-c', 'import pymupdf, docx, rapidocr, cv2, onnxruntime, pillow_heif, msoffcrypto, PIL'], quiet);
}

function main() {
  if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('The pinned engines are for x86_64 Linux only');
  checkRequirements();
  const stamp = path.join(OUT, 'stamp');
  const programs = ['bin/ffmpeg', 'bin/ffprobe', 'bin/7zz', 'bin/pandoc', 'python/bin/python3'];
  if (!process.argv.includes('--force') && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === stampText()
      && programs.every((p) => fs.existsSync(path.join(OUT, p)))) {
    say('vendor/engines is up to date');
    return;
  }
  fs.mkdirSync(CACHE, { recursive: true });
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });
  try {
    installPrograms();
    installPython();
    for (const name of fs.readdirSync(WORK)) if (name.startsWith('unpack-')) fs.rmSync(path.join(WORK, name), { recursive: true, force: true });
    check(WORK);
    fs.writeFileSync(path.join(WORK, 'stamp'), stampText());
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.renameSync(WORK, OUT);
    say('vendor/engines is ready');
  } finally {
    fs.rmSync(WORK, { recursive: true, force: true });
  }
}

try {
  main();
} catch (e) {
  console.error(`fetch-engines: ${e.message}`);
  process.exit(1);
}

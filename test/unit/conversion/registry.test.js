// SPDX-License-Identifier: AGPL-3.0-or-later
// detectEngines() builds the engines map from what each engine reports, and finds the Python to use.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
require('../../../src/features/conversion');
const loadedWithTheFeature = Object.keys(require.cache);
const { detectEngines, getEngines } = require('../../../src/features/conversion/engines/registry');
const { findPython, forgetPythons } = require('../../../src/features/conversion/engine-kit/python');
const tmp = require('../../support/tmp');

const KEYS = ['soffice', 'pandoc', 'pdf', 'ocr', 'unlock', 'heic', 'ffmpeg', 'sevenZip'];

test('loading the feature loads no heavy library', () => {
  const heavy = /node_modules[\\/](pdf-lib|docx|xlsx|mammoth|jszip|pdfjs-dist|sharp|@napi-rs|heic-convert|pptxgenjs)[\\/]/;
  assert.deepEqual(loadedWithTheFeature.filter((f) => heavy.test(f)), []);
});

test('the engines map is what the engines report', () => {
  for (const missing of [[], KEYS, ...KEYS.map((k) => [k])]) {
    const map = detectEngines(KEYS.map((k) => ({ detect: () => ({ [k]: missing.includes(k) ? null : `/engines/${k}` }) })));
    assert.deepEqual(Object.keys(map), KEYS);
    assert.deepEqual(KEYS.filter((k) => !map[k]), KEYS.filter((k) => missing.includes(k)));
    assert.equal(getEngines(), map);
  }
});

test('the real engines answer with the eight keys, each a path or null', () => {
  const map = detectEngines();
  assert.deepEqual(Object.keys(map), KEYS);
  for (const [key, value] of Object.entries(map)) assert.ok(value === null || fs.existsSync(value), `${key}: ${value}`);
});

test('KUMQUAT_PYTHON comes before python3 on PATH, and a Python without the packages is passed over', () => {
  const dir = tmp.dir('python');
  const fake = (folder, has) => {
    const file = path.join(dir, folder, 'python3');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, `#!/bin/sh\necho '${JSON.stringify(Object.fromEntries(has.map((m) => [m, true])))}'\n`, { mode: 0o755 });
    return file;
  };
  const chosen = fake('chosen', ['pymupdf', 'docx']);
  const system = fake('system', ['pymupdf', 'docx', 'rapidocr']);
  const saved = { PATH: process.env.PATH, KUMQUAT_PYTHON: process.env.KUMQUAT_PYTHON };
  const shipped = path.join(__dirname, '..', '..', '..', 'vendor', 'engines');
  const access = fs.accessSync;
  fs.accessSync = (p, mode) => { if (String(p).startsWith(shipped)) throw new Error('hidden for this test'); return access(p, mode); };
  process.env.PATH = path.dirname(system);
  process.env.KUMQUAT_PYTHON = chosen;
  try {
    forgetPythons();
    assert.equal(findPython('pymupdf, docx'), chosen);
    assert.equal(findPython('rapidocr'), system);
    assert.equal(findPython('pillow_heif'), null);
  } finally {
    fs.accessSync = access;
    process.env.PATH = saved.PATH;
    if (saved.KUMQUAT_PYTHON === undefined) delete process.env.KUMQUAT_PYTHON; else process.env.KUMQUAT_PYTHON = saved.KUMQUAT_PYTHON;
    forgetPythons();
  }
});

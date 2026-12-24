// SPDX-License-Identifier: AGPL-3.0-or-later
// paths.js and which.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const paths = require('../../../src/shared/node/paths');
const { where, findProgram } = require('../../../src/shared/node/which');
const tmp = require('../../support/tmp');

test('the app root, the Python scripts and an asar path', () => {
  assert.ok(fs.existsSync(path.join(paths.APP_ROOT, 'package.json')));
  const scripts = ['image_to_heic.py', 'pdf_to_text.py', 'pdf_to_layout.py', 'pdf_to_tables.py', 'pdf_to_docx.py', 'unlock.py', 'helper.py', 'pdf_flow/__init__.py'];
  assert.deepEqual(scripts.filter((s) => !fs.existsSync(paths.scriptPath(s))), []);
  assert.equal(paths.bundled('/opt/k/resources/app.asar/python/x.py'), '/opt/k/resources/app.asar.unpacked/python/x.py');
  assert.equal(paths.bundled('/opt/k/resources/app.asar.unpacked/x'), '/opt/k/resources/app.asar.unpacked/x');
});

test('the cache follows XDG_CACHE_HOME and a profile URL is escaped', () => {
  const saved = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = '/tmp/c';
  assert.equal(paths.cacheDir(), '/tmp/c/kumquat');
  assert.equal(paths.profileUrl(2, '/home/Ann Lee #1'), 'file:///home/Ann%20Lee%20%231/lo-profile-2');
  if (saved === undefined) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = saved;
});

test('a program is an executable file, on an absolute PATH entry', () => {
  const dir = tmp.dir('which');
  fs.writeFileSync(path.join(dir, 'kq-tool'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'kq-data'), 'x', { mode: 0o644 });
  fs.mkdirSync(path.join(dir, 'kq-folder'));
  const saved = process.env.PATH;
  process.env.PATH = ['.', dir].join(':');
  try {
    assert.equal(where('kq-tool'), path.join(dir, 'kq-tool'));
    assert.equal(where('kq-data'), null);
    assert.equal(where('kq-folder'), null);
    assert.equal(findProgram(['kq-none', 'kq-tool']), path.join(dir, 'kq-tool'));
    process.env.PATH = '';
    assert.equal(findProgram(['kq-tool'], [dir]), path.join(dir, 'kq-tool'));
    assert.equal(findProgram(['kq-none'], [dir]), null);
  } finally { process.env.PATH = saved; }
});

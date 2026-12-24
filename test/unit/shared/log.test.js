// SPDX-License-Identifier: AGPL-3.0-or-later
// The debug log: lines are appended, a full file is renamed instead of wiped, and only the newest five files are kept.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const log = require('../../../src/shared/node/log');
const tmp = require('../../support/tmp');

test('lines are appended and the full file rotates', () => {
  const dir = tmp.dir('log');
  const file = path.join(dir, 'debug.log');
  log('before the file is set');
  log.setFile(file);
  log('first', { a: 1 });
  assert.match(fs.readFileSync(file, 'utf8'), /^\d\d:\d\d:\d\d\.\d{3} first \{"a":1\}\n$/);
  assert.match(log.took(Date.now() - 5), /^\d+ ms$/);
  for (let i = 0; i < 9; i++) {
    fs.writeFileSync(file, 'y'.repeat(1000001));
    log('again');
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['debug.1.log', 'debug.2.log', 'debug.3.log', 'debug.4.log', 'debug.log']);
});

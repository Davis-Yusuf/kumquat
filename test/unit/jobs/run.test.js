// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert');
const { createRun } = require('../../../src/features/jobs/run');

const converter = (locked, right = 'secret') => ({
  probeLocked: async () => locked,
  checkPassword: async (_file, password) => password.toString() === right,
  convertFile: async () => ['/out'],
});
const go = (conv, job) => createRun(conv)({ path: __filename, to: 'pdf', ...job }, {});

test('a protected file needs the right password', async () => {
  await assert.rejects(go(converter('needed')), { name: 'PasswordError', kind: 'needed' });
  await assert.rejects(go(converter('needed'), { password: Buffer.from('x') }), { name: 'PasswordError', kind: 'wrong' });
  assert.deepStrictEqual(await go(converter('needed'), { password: Buffer.from('secret') }), ['/out']);
  await assert.rejects(go(converter('unsupported')), { kind: 'unsupported' });
});

test('a file or folder that has gone is said to be gone', async () => {
  await assert.rejects(go(converter(null), { path: '/no/such/file' }), /no longer there/);
  await assert.rejects(go(converter(null), { outDir: '/no/such/folder' }), /not available/);
});

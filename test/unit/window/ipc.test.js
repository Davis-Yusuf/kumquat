// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert');
const { registerIpc } = require('../../../src/features/window/ipc');

function setup() {
  const handlers = {}, jobs = [], opened = [];
  let saved = {};
  const ipc = registerIpc({
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    getWindow: () => null,
    conversion: { targetsFor: () => [{ id: 'pdf', ext: 'pdf' }] },
    queue: { add: (job) => jobs.push(job) },
    settings: { get: () => saved, set: (p) => { saved = { ...saved, ...p }; } },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: ['/tmp'] }) },
    shell: { openPath: async (p) => { opened.push(p); return ''; }, showItemInFolder: (p) => opened.push(p) },
  });
  const call = (channel, ...args) => handlers[channel]({}, ...args);
  return { ipc, call, jobs, opened };
}

test('convert checks every item before starting any', () => {
  const { call, jobs } = setup();
  const good = { id: 'f1', path: __filename, to: 'pdf' };
  for (const request of [null, { items: [] }, { items: [good, { ...good, to: 'exe' }] }, { items: [{ ...good, path: 'rel' }] }, { items: [{ ...good, id: '../x' }] },
    { items: [{ ...good, password: 7 }] }, { items: [good], outDir: '/etc' }]) {
    assert.throws(() => call('jobs:convert', request));
  }
  assert.strictEqual(jobs.length, 0);
  call('jobs:convert', { items: [{ ...good, password: 'pw' }] });
  assert.ok(Buffer.isBuffer(jobs[0].password));
});

test('only a folder chosen in the dialog can be saved to', async () => {
  const { call } = setup();
  await assert.rejects(async () => call('output:set', '/etc'));
  assert.strictEqual(await call('output:pick'), '/tmp');
  call('output:set', '/tmp');
  call('output:set', null);
});

test('only what this run has written can be opened', async () => {
  const { ipc, call, opened } = setup();
  assert.strictEqual(await call('output:open', __filename), false);
  assert.strictEqual(call('output:show', __filename), false);
  ipc.noteJob({ state: 'done', outputs: [__filename] });
  assert.strictEqual(await call('output:open', __filename), true);
  assert.deepStrictEqual(opened, [__filename]);
});

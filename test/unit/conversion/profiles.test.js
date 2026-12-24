// SPDX-License-Identifier: AGPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');
const { once } = require('events');
const { acquireProfile } = require('../../../src/features/conversion/engines/libreoffice/profiles');

const MODULE = path.join(__dirname, '../../../src/features/conversion/engines/libreoffice/profiles.js');
const soon = (promise) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, 600, null))]);

// another process that takes `n` profiles and holds them
async function holder(root, n) {
  const code = `const { acquireProfile } = require(${JSON.stringify(MODULE)});
    (async () => { const got = []; for (let i = 0; i < ${n}; i++) got.push((await acquireProfile(${JSON.stringify(root)})).slot); console.log(got.join()); setInterval(() => {}, 1000); })();`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [line] = await once(child.stdout, 'data');
  return { child, slots: String(line).trim() };
}

test('a profile held by another process is not lent, and is free again once that process is killed', async (t) => {
  const root = `/tmp/kumquat-profiles-${process.pid}`;
  const { child, slots } = await holder(root, 2);
  t.after(() => child.kill('SIGKILL'));
  assert.equal(slots, '1,2');
  const third = await acquireProfile(root);
  assert.equal(third.slot, 3);
  const waiting = acquireProfile(root);
  assert.equal(await soon(waiting), null, 'all three are taken');
  child.kill('SIGKILL');
  const taken = await waiting;
  assert.equal(taken.slot, 1);
  taken.release();
  third.release();
});

test('waiting for a profile can be cancelled', async () => {
  const root = `/tmp/kumquat-profiles-cancel-${process.pid}`;
  const held = [await acquireProfile(root), await acquireProfile(root), await acquireProfile(root)];
  const stop = new AbortController();
  const waiting = acquireProfile(root, stop.signal);
  setTimeout(() => stop.abort(), 100);
  await assert.rejects(waiting, { name: 'CancelledError' });
  for (const p of held) p.release();
});

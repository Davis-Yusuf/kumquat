// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert');
const { Queue } = require('../../../src/features/jobs/queue');

const tick = () => new Promise((resolve) => setImmediate(resolve));

// A queue whose jobs end when the test says so.
function setup(options = {}) {
  const events = [], started = new Map();
  const queue = new Queue({
    concurrency: 3, ...options,
    onJob: (e) => events.push(e),
    run: (job, { signal, onProgress }) => new Promise((resolve, reject) => {
      started.set(job.id, { job, resolve, reject, onProgress, signal });
      signal.addEventListener('abort', () => reject(Object.assign(new Error('Cancelled'), { name: 'CancelledError' })));
    }),
  });
  const states = (id) => events.filter((e) => e.id === id).map((e) => e.state);
  return { queue, events, started, states, last: (id) => events.filter((e) => e.id === id).at(-1) };
}

const job = (id, extra) => ({ id, path: `/f/${id}`, to: 'pdf', ...extra });

test('runs up to the limit and starts the next when one ends', async () => {
  const { queue, started, states, last } = setup({ concurrency: 2 });
  for (const id of ['a', 'b', 'c']) queue.add(job(id));
  assert.deepStrictEqual([...started.keys()], ['a', 'b']);
  assert.deepStrictEqual(states('c'), ['queued']);
  started.get('a').resolve(['/f/a.pdf']);
  await tick();
  assert.deepStrictEqual(last('a'), { id: 'a', state: 'done', progress: 1, outputs: ['/f/a.pdf'], error: null });
  assert.ok(started.has('c'));
});

test('videos run one at a time, and do not hold the others back', async () => {
  const { queue, started } = setup({ isVideo: (j) => j.id.startsWith('v') });
  for (const id of ['v1', 'v2', 'a']) queue.add(job(id));
  assert.deepStrictEqual([...started.keys()], ['v1', 'a']);
  started.get('v1').resolve([]);
  await tick();
  assert.ok(started.has('v2'));
});

test('progress is only ever a number from 0 to 1 that grows', () => {
  const { queue, started, last } = setup();
  queue.add(job('a'));
  assert.strictEqual(last('a').progress, null);
  for (const value of [0.5, 0.2, NaN, 7]) started.get('a').onProgress(value);
  assert.strictEqual(last('a').progress, 1);
});

test('cancel: a waiting job at once, a running one when it has stopped', async () => {
  const { queue, started, states } = setup({ concurrency: 1 });
  const password = Buffer.from('secret');
  queue.add(job('a'));
  queue.add(job('b', { password }));
  queue.cancel('b');
  assert.deepStrictEqual(states('b'), ['queued', 'cancelled']);
  assert.ok(password.every((byte) => byte === 0));
  queue.cancel('a');
  assert.ok(started.get('a').signal.aborted);
  await queue.idle();
  assert.deepStrictEqual(states('a'), ['queued', 'running', 'cancelled']);
});

test('cancelAll empties the queue', async () => {
  const { queue, started, events } = setup({ concurrency: 1 });
  queue.add(job('a'));
  queue.add(job('b'));
  queue.cancelAll();
  await queue.idle();
  assert.strictEqual(queue.busy(), false);
  assert.strictEqual(started.size, 1);
  assert.strictEqual(events.filter((e) => e.state === 'cancelled').length, 2);
});

test('failures are told in words, password ones ask again, and passwords are wiped', async () => {
  const { queue, started, last } = setup();
  const password = Buffer.from('nope');
  queue.add(job('a', { password }));
  queue.add(job('b'));
  queue.add(job('c'));
  started.get('a').reject(Object.assign(new Error('Wrong password'), { name: 'PasswordError', kind: 'wrong' }));
  started.get('b').reject(Object.assign(new Error('ENOSPC: no space left'), { code: 'ENOSPC' }));
  started.get('c').reject(Object.assign(new Error('Not supported'), { name: 'PasswordError', kind: 'unsupported' }));
  await queue.idle();
  assert.deepStrictEqual([last('a').state, last('a').error], ['password', 'Wrong password']);
  assert.deepStrictEqual([last('b').state, last('b').error], ['failed', 'There is no space left on the disk']);
  assert.strictEqual(last('c').state, 'failed');
  assert.ok(password.every((byte) => byte === 0));
});

test('an id that is already in the queue is not added twice', () => {
  const { queue, started } = setup();
  assert.strictEqual(queue.add(job('a')), true);
  assert.strictEqual(queue.add(job('a')), false);
  assert.strictEqual(started.size, 1);
});

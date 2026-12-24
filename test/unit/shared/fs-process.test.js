// SPDX-License-Identifier: AGPL-3.0-or-later
// fs.js and process.js: temp files clean up, text decodes, the runner keeps its promises and no process is left behind.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sleep, withTempFile, withTempDir, readText } = require('../../../src/shared/node/fs');
const { runCapture, lastMeaningfulLine, parsePercent, killAll, onHelpers } = require('../../../src/shared/node/process');
const tmp = require('../../support/tmp');

const node = (code, opts) => [process.execPath, ['-e', code], opts];
const alive = (pid) => { try { return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8')); } catch { return false; } };
// A shell that starts a child of its own and writes the child's pid to `file`; `trap` makes both ignore SIGTERM.
const family = (file, trap) => ['/bin/sh', ['-c', `${trap ? "trap '' TERM; " : ''}sleep 30 & echo $! > '${file}'; wait`]];
const pidIn = async (file) => { for (;;) { if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').endsWith('\n')) return Number(fs.readFileSync(file, 'utf8')); await sleep(20); } };

test('temp files and folders are removed, also after an error', async () => {
  let seen;
  await withTempFile('txt', async (f) => { seen = f; fs.writeFileSync(f, 'x'); });
  assert.ok(!fs.existsSync(seen) && path.basename(seen).startsWith('kumquat-'));
  await assert.rejects(withTempDir(async (d) => { seen = d; fs.writeFileSync(path.join(d, 'a'), 'x'); throw new Error('boom'); }), /boom/);
  assert.ok(!fs.existsSync(seen));
});

test('text is read whatever its encoding', () => {
  const dir = tmp.dir('text');
  const read = (bytes) => { const f = path.join(dir, 'a.txt'); fs.writeFileSync(f, bytes); return readText(f); };
  assert.equal(read('héllo €'), 'héllo €');
  assert.equal(read(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('héllo', 'utf16le')])), 'héllo');
  assert.equal(read(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('héllo', 'utf16le').swap16()])), 'héllo');
  assert.equal(read(Buffer.from([0x63, 0x61, 0x66, 0xe9])), 'café');
});

test('reading program output', () => {
  assert.equal(lastMeaningfulLine('Starting\n 42%\nValueError: bad page\n---\n'), 'ValueError: bad page');
  assert.equal(lastMeaningfulLine('Real problem\n[INFO] still going'), 'Real problem');
  assert.equal(parsePercent('  45% 3 + file.txt'), 0.45);
  assert.equal(parsePercent('150%'), 1);
  assert.equal(parsePercent('Scanning the drive'), undefined);
});

test('runCapture', async () => {
  assert.equal((await runCapture(...node("console.log('hello')"))).trim(), 'hello');
  const lines = [];
  await runCapture(...node("console.log('one'); console.error('two')", { onLine: (l) => lines.push(l) }));
  assert.deepEqual(lines.sort(), ['one', 'two']);
  await assert.rejects(runCapture(...node("console.error('Real failure: no good'); process.exit(3)")), { message: 'Real failure: no good' });
  await assert.rejects(runCapture('kumquat-no-such-program', []), /ENOENT/);
  await assert.rejects(runCapture(...node('setTimeout(() => {}, 30000)', { timeout: 300 })), /took too long/);
  await assert.rejects(runCapture(...node("process.stdout.write('x'.repeat(100000))", { maxBuffer: 1000 })), /too much output/);
  await assert.rejects(runCapture(...node("console.log('x')", { signal: AbortSignal.abort() })), /Cancelled/);
  const echoed = await runCapture(...node("let s=''; process.stdin.on('data', (d) => { s += d; }); process.stdin.on('end', () => console.log('got ' + s.trim()));", { input: 'Pa55\n' }));
  assert.equal(echoed.trim(), 'got Pa55');
});

test('cancelling kills what the helper started too', async () => {
  const file = path.join(tmp.dir('group'), 'pid');
  const stop = new AbortController();
  const running = runCapture(...family(file), { signal: stop.signal });
  const grandchild = await pidIn(file);
  stop.abort();
  await assert.rejects(running);
  await sleep(100);
  assert.ok(!alive(grandchild));
});

test('a helper that ignores SIGTERM is killed two seconds later', async () => {
  const file = path.join(tmp.dir('group'), 'pid');
  const stop = new AbortController();
  const running = runCapture(...family(file, true), { signal: stop.signal });
  const grandchild = await pidIn(file);
  const started = Date.now();
  stop.abort();
  await assert.rejects(running);
  const took = Date.now() - started;
  assert.ok(took >= 1800 && took < 5000, `${took} ms`);
  await sleep(100);
  assert.ok(!alive(grandchild));
});

test('killAll stops every helper, and a watcher is told of each', async () => {
  const file = path.join(tmp.dir('group'), 'pid');
  const told = [];
  onHelpers((pid, isRunning) => told.push([pid, isRunning]));
  const running = runCapture(...family(file));
  const grandchild = await pidIn(file);
  killAll();
  await assert.rejects(running);
  await sleep(100);
  onHelpers(null);
  assert.ok(!alive(grandchild));
  assert.equal(told[0][1], true);
  assert.deepEqual(told.at(-1), [told[0][0], false]);
});

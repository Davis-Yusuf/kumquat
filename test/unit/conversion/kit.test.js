// SPDX-License-Identifier: AGPL-3.0-or-later
// The small shared pieces of the conversion feature that the engine suites only reach indirectly.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const conversion = require('../../../src/features/conversion');
const { scaled } = require('../../../src/features/conversion/engine-kit/progress');
const { timeoutFor, progressReader } = require('../../../src/features/conversion/engine-kit/python');
const { assertProduced, uniquePath, removeOutputs, releaseOutputs } = require('../../../src/features/conversion/engine-kit/outputs');
const { withContext, currentContext } = require('../../../src/features/conversion/engine-kit/context');
const { explainNoTargets } = require('../../../src/features/conversion/catalog/explain');
const tmp = require('../../support/tmp');

test('progress: a step is mapped onto its share, and helper lines are read and capped', () => {
  const seen = [];
  scaled((f) => seen.push(f), 0.5, 0.25)(0.4);
  assert.ok(Math.abs(seen[0] - 0.6) < 1e-9);
  assert.equal(scaled(undefined, 0, 1), undefined);
  const lines = [];
  ['KUMQUAT_PROGRESS 0.4', 'chatter', 'KUMQUAT_PROGRESS 1.5'].forEach(progressReader((f) => lines.push(f)));
  assert.deepEqual(lines, [0.4, 0.99]);
});

test('the time limit of a helper grows with the file and stops at four hours', () => {
  const dir = tmp.dir('kit');
  const file = (name, bytes) => { const f = path.join(dir, name); fs.writeFileSync(f, Buffer.alloc(bytes)); return f; };
  assert.equal(timeoutFor(file('small.pdf', 1000)), 720000);
  assert.equal(timeoutFor(file('big.pdf', 60000 * 25)), 960000);
  assert.equal(timeoutFor(path.join(dir, 'nope.pdf')), 720000);
  assert.equal(timeoutFor(file('huge.pdf', 60000 * 2000)), 4 * 3600 * 1000);
});

test('uniquePath never overwrites, never takes a dangling link, and tells upper and lower case apart', () => {
  const dir = tmp.dir('kit');
  assert.throws(() => assertProduced(path.join(dir, 'missing.docx'), 'PDF engine'), /PDF engine produced no output/);
  fs.writeFileSync(path.join(dir, 'a.pdf'), 'x');
  fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(dir, 'b.pdf'));
  const ctx = { outputs: [] };
  withContext(ctx, () => {
    assert.equal(currentContext(), ctx);
    assert.equal(uniquePath(dir, 'a', 'pdf'), path.join(dir, 'a (1).pdf'));
    assert.equal(uniquePath(dir, 'b', 'pdf'), path.join(dir, 'b (1).pdf'));
    assert.equal(uniquePath(dir, 'A', 'pdf'), path.join(dir, 'A.pdf'));
  });
  releaseOutputs(ctx.outputs);
});

test('two conversions running together never get the same name, and each cleans up only its own', () => {
  const dir = tmp.dir('kit');
  const first = { outputs: [] };
  const second = { outputs: [] };
  const a = withContext(first, () => uniquePath(dir, 'sample', 'mp3'));
  const b = withContext(second, () => uniquePath(dir, 'sample', 'mp3'));
  assert.deepEqual([a, b], [path.join(dir, 'sample.mp3'), path.join(dir, 'sample (1).mp3')]);
  fs.writeFileSync(b, 'second');
  removeOutputs(first.outputs);
  assert.ok(fs.existsSync(b) && !fs.existsSync(a));
  assert.equal(uniquePath(dir, 'sample', 'mp3'), a);
  releaseOutputs(second.outputs);
});

test('why there is nothing to offer', () => {
  assert.equal(explainNoTargets(['a.docx', 'b.png']).title, 'These items are different kinds');
  assert.equal(explainNoTargets(['a.desktop']).title, "Shortcuts can't be converted");
  assert.equal(explainNoTargets(['a.xyz']).title, "Can't convert .xyz files");
  assert.equal(explainNoTargets(['README']).title, "Can't convert these files");
  assert.equal(explainNoTargets(['a.docx']).title, 'No converter available for .docx files');
});

test('there is no compress target and no compress export', () => {
  assert.equal(conversion.plansFor('pdf', 'compress', { pdf: true, ffmpeg: true }).length, 0);
  assert.ok(!['readImage', 'writeImage', 'countPages', 'runPdfTool', 'asPdf'].some((name) => name in conversion));
});

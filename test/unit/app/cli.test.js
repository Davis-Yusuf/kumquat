// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert');
const { userArgs, parseArgs, runHeadless } = require('../../../src/app/cli');

const parse = (...args) => parseArgs(args, '/home/u');

test('userArgs drops the program, Chromium switches and, from source, the app folder', () => {
  assert.deepStrictEqual(userArgs(['/usr/bin/kumquat', '--no-sandbox', 'a.pdf'], true), ['a.pdf']);
  assert.deepStrictEqual(userArgs(['electron', '--no-sandbox', '.', '--headless', '--to=pdf', 'a'], false), ['--headless', '--to=pdf', 'a']);
  assert.deepStrictEqual(userArgs(['kumquat', '--ozone-platform=wayland', '--bogus', '--', '--no-sandbox'], true), ['--bogus', '--', '--no-sandbox']);
});

test('files are made absolute, and file URLs become paths', () => {
  assert.deepStrictEqual(parse('a.pdf', '/x/b c.docx', 'file:///x/d%20e.md').files, ['/home/u/a.pdf', '/x/b c.docx', '/x/d e.md']);
  assert.strictEqual(parse().command, 'window');
  assert.deepStrictEqual(parse('--', '-odd.txt').files, ['/home/u/-odd.txt']);
});

test('each command', () => {
  assert.deepStrictEqual(parse('--headless', '--to=PDF', '--out-dir=out', 'a.docx'), { command: 'headless', files: ['/home/u/a.docx'], to: 'pdf', outDir: '/home/u/out', error: null });
  assert.strictEqual(parse('--to=pdf', 'a').command, 'window');
  for (const name of ['install-menu', 'remove-menu', 'engines', 'help']) assert.strictEqual(parse(`--${name}`).command, name);
});

test('what cannot be understood is an error', () => {
  for (const args of [['--frobnicate'], ['-x'], ['--to'], ['--to=', 'a'], ['--to=../x', 'a'], ['--headless', 'a'], ['--headless', '--to=pdf'], ['--to=pdf'],
    ['--out-dir=/tmp', 'a'], ['--engines', 'a'], ['--install-menu', '--remove-menu'], ['--headless=1'], ['file://otherhost/x']]) {
    assert.strictEqual(parse(...args).command, 'error', args.join(' '));
  }
});

const conversion = {
  extOf: (f) => f.split('.').pop(), groupOf: () => null,
  targetsFor: ([f]) => (f.endsWith('.xyz') ? [] : [{ id: 'pdf' }]),
};

async function headless(files, run) {
  const out = [], err = [];
  const code = await runHeadless({ files, to: 'pdf', outDir: null }, { conversion, run, say: (l) => out.push(l), complain: (l) => err.push(l) });
  return { code, out, err };
}

test('headless prints every written path and exits 0', async () => {
  const r = await headless(['/a.docx', '/b.docx'], async (job) => [job.path.replace('docx', 'pdf')]);
  assert.deepStrictEqual([r.code, r.out.sort(), r.err], [0, ['/a.pdf', '/b.pdf'], []]);
});

test('headless exits 1 if any file fails, is locked or cannot become the format', async () => {
  const r = await headless(['/ok.docx', '/bad.docx', '/locked.docx', '/c.xyz'], async (job) => {
    if (job.path === '/bad.docx') throw new Error('damaged');
    if (job.path === '/locked.docx') throw Object.assign(new Error('Protected'), { name: 'PasswordError', kind: 'needed' });
    return ['/ok.pdf'];
  });
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(r.out, ['/ok.pdf']);
  assert.strictEqual(r.err.length, 3);
  assert.ok(r.err.includes('/c.xyz: cannot be converted to pdf'));
  assert.ok(r.err.includes('/bad.docx: damaged'));
});

test('headless: a file already in the format asked for is skipped, not a failure', async () => {
  const out = [], err = [], ran = [];
  const code = await runHeadless({ files: [__filename, '/x/a.pdf.docx'], to: 'js', outDir: null }, {
    conversion: { ...conversion, targetsFor: () => [{ id: 'js' }] },
    run: async (job) => { ran.push(job.path); return ['/x/a.js']; }, say: (l) => out.push(l), complain: (l) => err.push(l),
  });
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(ran, ['/x/a.pdf.docx']);
  assert.deepStrictEqual(out, ['/x/a.js']);
  assert.match(err.join(), /already JS, so it is left as it is/);
});

test('--version is a command of its own', () => {
  assert.equal(require('../../../src/app/cli').parseArgs(['--version']).command, 'version');
});

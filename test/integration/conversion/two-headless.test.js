// SPDX-License-Identifier: AGPL-3.0-or-later
// Two --headless runs at once on one LibreOffice profile folder: they must share the profiles without collisions. The second also
// gets a file that is already in the format asked for, which is skipped and is no failure. Needs LibreOffice.
//   xvfb-run -a electron --no-sandbox test/integration/conversion/two-headless.test.js
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { expect } = require('../../support/expect');
const finish = require('../../support/finish');
const tmp = require('../../support/tmp');

const ROOT = path.join(__dirname, '..', '..', '..');

app.whenReady().then(async () => {
  const dir = tmp.dir('two');
  const env = { ...process.env, XDG_CACHE_HOME: path.join(dir, 'cache'), XDG_CONFIG_HOME: path.join(dir, 'config') };
  const headless = (name, files) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['--no-sandbox', ROOT, '--headless', '--to=pdf', `--out-dir=${path.join(dir, name)}`, ...files], { env });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ code, written: out.split('\n').filter((l) => l.endsWith('.pdf')), err }));
  });
  const documents = (name) => [1, 2, 3, 4].map((i) => {
    const file = path.join(dir, `${name}-${i}.rtf`);
    fs.writeFileSync(file, `{\\rtf1 Letter ${i} of ${name}}`);
    return file;
  });
  for (const name of ['a', 'b']) fs.mkdirSync(path.join(dir, name));
  const already = path.join(dir, 'already.pdf');
  fs.writeFileSync(already, '%PDF-1.4\n');

  const [a, b] = await Promise.all([headless('a', documents('a')), headless('b', [...documents('b'), already])]);
  for (const [name, run] of [['first', a], ['second', b]]) {
    expect(`the ${name} run succeeds`, run.code === 0, run.code === 0 ? '' : run.err);
    expect(`and writes four PDFs`, run.written.length === 4 && run.written.every((f) => fs.readFileSync(f).subarray(0, 5).toString() === '%PDF-'), `${run.written.length}`);
  }
  expect('the PDF already there is reported and skipped', b.err.includes('already.pdf: already PDF, so it is left as it is'), b.err);
  const profiles = fs.readdirSync(path.join(dir, 'cache', 'kumquat')).filter((n) => n.startsWith('lo-profile-'));
  expect('no more than three profiles are used', profiles.length >= 1 && profiles.length <= 3, profiles.join(' '));
  finish();
});

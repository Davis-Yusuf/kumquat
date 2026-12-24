// SPDX-License-Identifier: AGPL-3.0-or-later
// In the AppImage, opening a result must not hand the image's folders to the program that opens it. Run against a fake xdg-open.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cleanShell } = require('../../../src/shared/electron/shell');

test('outside an AppImage the shell is used as it is', (t) => {
  const saved = process.env.APPDIR;
  delete process.env.APPDIR;
  t.after(() => { if (saved !== undefined) process.env.APPDIR = saved; });
  const shell = {};
  assert.equal(cleanShell(shell), shell);
});

test('in an AppImage xdg-open gets the cleaned environment, also when D-Bus cannot show the folder', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumquat-shell-'));
  const saved = { APPDIR: process.env.APPDIR, PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH };
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const seen = path.join(dir, 'seen');
  fs.writeFileSync(path.join(dir, 'xdg-open'), `#!/bin/sh\necho "$1 [$LD_LIBRARY_PATH]" >> '${seen}'\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'dbus-send'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  Object.assign(process.env, { APPDIR: '/tmp/.mount_x', LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib', PATH: `${dir}:/usr/bin:/bin` });
  const shell = cleanShell({});
  assert.equal(await shell.openPath('/home/u/a.pdf'), '');
  await shell.showItemInFolder('/home/u/b.pdf');
  assert.equal(fs.readFileSync(seen, 'utf8'), '/home/u/a.pdf []\n/home/u []\n');
});

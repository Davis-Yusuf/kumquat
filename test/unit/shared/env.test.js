// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { cleanEnv } = require('../../../src/shared/node/env');
const { runCapture } = require('../../../src/shared/node/process');
const { pythonEnv } = require('../../../src/features/conversion/engine-kit/python');
const { engineRoots } = require('../../../src/shared/node/paths');

const APPDIR = '/tmp/.mount_Kumqua1';
// what AppRun exports, on top of the user's own
const inImage = {
  APPDIR, HOME: '/home/u', OWD: '/home/u',
  PATH: `${APPDIR}:${APPDIR}/usr/sbin:/usr/bin`,
  XDG_DATA_DIRS: `${APPDIR}/usr/share/:/opt/mine:/usr/share/`,
  LD_LIBRARY_PATH: `${APPDIR}/usr/lib`,
  GSETTINGS_SCHEMA_DIR: `${APPDIR}/usr/share/glib-2.0/schemas:/home/u/schemas`,
  OTHER: `${APPDIR}-not-inside:/x`,
};

test('only the entries inside the AppImage are removed', () => {
  assert.deepEqual(cleanEnv(inImage), {
    HOME: '/home/u', OWD: '/home/u', PATH: '/usr/bin', XDG_DATA_DIRS: '/opt/mine:/usr/share/', GSETTINGS_SCHEMA_DIR: '/home/u/schemas', OTHER: `${APPDIR}-not-inside:/x`,
  });
  const plain = { LD_LIBRARY_PATH: '/opt/lib', PATH: '/usr/bin' };
  assert.deepEqual(cleanEnv(plain), plain);
});

test('a helper program gets the cleaned environment', async (t) => {
  const saved = { ...process.env };
  t.after(() => { for (const k of ['APPDIR', 'LD_LIBRARY_PATH', 'KQ_USER']) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  Object.assign(process.env, { APPDIR, LD_LIBRARY_PATH: `${APPDIR}/usr/lib`, KQ_USER: 'kept' });
  const out = await runCapture('/bin/sh', ['-c', 'echo "[$LD_LIBRARY_PATH][$KQ_USER][$EXTRA]"'], { env: { EXTRA: 'added' } });
  assert.equal(out.trim(), '[][kept][added]');
});

test("the shipped Python does not see the user's packages, another Python does", () => {
  const shipped = path.join(engineRoots().at(-1), 'python', 'bin', 'python3');
  assert.deepEqual(pythonEnv(shipped), { PYTHONNOUSERSITE: '1', PYTHONHOME: undefined, PYTHONPATH: undefined });
  assert.deepEqual(pythonEnv('/usr/bin/python3'), {});
});

// SPDX-License-Identifier: AGPL-3.0-or-later
// A Flatpak LibreOffice has its own /tmp: its input, output and profile must be in a folder it can see. Run against a fake flatpak.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const libreoffice = require('../../../src/features/conversion/engines/libreoffice');
const tmp = require('../../support/tmp');

test('a Flatpak build is run through flatpak with a folder under the cache', async () => {
  const dir = tmp.dir('flatpak');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const seen = path.join(dir, 'args');
  fs.writeFileSync(path.join(bin, 'flatpak'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${seen}'\nout=''\nwhile [ $# -gt 0 ]; do [ "$1" = --outdir ] && out="$2"; last="$1"; shift; done\ncp "$last" "$out/result.pdf"\n`, { mode: 0o755 });
  const src = path.join(dir, 'letter.docx');
  fs.writeFileSync(src, 'words');
  const saved = { PATH: process.env.PATH, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME };
  process.env.PATH = `${bin}:${saved.PATH}`;
  process.env.XDG_CACHE_HOME = path.join(dir, 'cache');
  try {
    const [out] = await libreoffice.run({ src, from: 'docx', to: 'pdf', dir, base: 'letter', engines: { soffice: '/var/lib/flatpak/exports/bin/org.libreoffice.LibreOffice' } });
    const args = fs.readFileSync(seen, 'utf8').trim().split('\n');
    const cache = path.join(dir, 'cache', 'kumquat');
    assert.deepEqual(args.slice(0, 3), ['run', `--filesystem=${cache}`, 'org.libreoffice.LibreOffice']);
    assert.ok(args[3].startsWith(`-env:UserInstallation=file://${cache}/lo-profile-`), args[3]);
    assert.ok(args.at(-1).startsWith(`${cache}/tmp/`) && args.at(-1).endsWith('/in/letter.docx'), args.at(-1));
    assert.ok(args[args.indexOf('--outdir') + 1].startsWith(`${cache}/tmp/`));
    assert.equal(fs.readFileSync(out, 'utf8'), 'words');
    assert.deepEqual(fs.readdirSync(path.join(cache, 'tmp')), []);
  } finally {
    process.env.PATH = saved.PATH;
    if (saved.XDG_CACHE_HOME === undefined) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = saved.XDG_CACHE_HOME;
  }
});

// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { TARGET_ORDER, groupOf, extsInGroup, ALIASES } = require('../../../src/features/conversion/catalog/formats.js');
const { GROUPS, ALL_MIME_TYPES, MAX_ACTIONS } = require('../../../src/features/desktop/groups.js');
const { MIME_BY_EXT } = require('../../../src/features/desktop/mime.js');

const SHARED_MIME = '/usr/share/mime/packages';
const haveSharedMime = fs.existsSync(`${SHARED_MIME}/freedesktop.org.xml`);

test('groups cover every catalog source extension exactly once', () => {
  const sources = Object.keys(TARGET_ORDER);
  const seen = GROUPS.flatMap((g) => g.members);
  assert.deepEqual([...new Set(seen)].sort(), [...new Set(sources)].sort());
  assert.equal(seen.length, new Set(seen).size, 'an extension is in two groups');
  for (const g of GROUPS) {
    assert.deepEqual(g.members, extsInGroup(g.key));
    for (const e of g.members) assert.equal(groupOf(e), g.key);
  }
});

test('every action is possible for every member of its group (or is the member itself)', () => {
  for (const g of GROUPS) {
    for (const a of g.actions) {
      for (const e of g.members) {
        assert.ok(e === a.ext || (TARGET_ORDER[e] || []).includes(a.ext), `${g.key}: ${e} cannot become ${a.ext}`);
      }
    }
  }
});

test('each group has at most 7 actions and one action per target', () => {
  for (const g of GROUPS) {
    assert.ok(g.actions.length >= 1 && g.actions.length <= MAX_ACTIONS, `${g.key} has ${g.actions.length}`);
    assert.equal(new Set(g.actions.map((a) => a.ext)).size, g.actions.length);
  }
});

test('the expected groups exist', () => {
  assert.deepEqual(GROUPS.map((g) => g.key), ['doc', 'pdf', 'sheet', 'slide', 'image', 'subtitle', 'archive', 'folder', 'video', 'audio']);
});

test('folders use inode/directory only', () => {
  const folder = GROUPS.find((g) => g.key === 'folder');
  assert.deepEqual(folder.mimeTypes, ['inode/directory']);
});

test('no wildcard MIME types anywhere', () => {
  for (const t of ALL_MIME_TYPES) assert.ok(!t.includes('*'), t);
  for (const g of GROUPS) for (const t of g.mimeTypes) assert.ok(!t.includes('*'), t);
});

test('video and audio list their exact types', () => {
  const video = GROUPS.find((g) => g.key === 'video').mimeTypes;
  const audio = GROUPS.find((g) => g.key === 'audio').mimeTypes;
  for (const t of ['video/mp4', 'video/quicktime', 'video/x-matroska', 'video/webm', 'video/x-msvideo', 'video/x-ms-wmv', 'video/x-flv', 'video/mpeg']) {
    assert.ok(video.includes(t), t);
  }
  for (const t of ['audio/mpeg', 'audio/x-wav', 'audio/ogg', 'audio/mp4', 'audio/flac', 'audio/x-aiff', 'audio/x-ms-wma', 'audio/aac']) {
    assert.ok(audio.includes(t), t);
  }
});

test('every source extension has a MIME entry, and aliases resolve to a known extension', () => {
  for (const ext of Object.keys(TARGET_ORDER)) assert.ok(MIME_BY_EXT[ext], `no MIME for ${ext}`);
  for (const [alias, canonical] of Object.entries(ALIASES)) assert.ok(MIME_BY_EXT[canonical], `${alias} -> ${canonical}`);
});

test('every MIME type is registered in the installed shared-mime-info database', { skip: !haveSharedMime && 'shared-mime-info not installed' }, () => {
  const db = fs.readFileSync(`${SHARED_MIME}/freedesktop.org.xml`, 'utf8') +
    (fs.existsSync(`${SHARED_MIME}/libreoffice.xml`) ? fs.readFileSync(`${SHARED_MIME}/libreoffice.xml`, 'utf8') : '');
  for (const t of ALL_MIME_TYPES) {
    assert.ok(db.includes(`type="${t}"`), `${t} is not in shared-mime-info`);
  }
});

test('the desktop MIME lists match the shared-mime-info glob for each extension', { skip: !haveSharedMime && 'shared-mime-info not installed' }, () => {
  const globs = fs.readFileSync('/usr/share/mime/globs2', 'utf8').split('\n');
  for (const ext of Object.keys(TARGET_ORDER)) {
    const hit = globs.find((l) => l.toLowerCase().endsWith(`*.${ext}`));
    if (!hit) continue; // not every extension has a glob (folder)
    const primary = hit.split(':')[1];
    assert.ok(MIME_BY_EXT[ext].includes(primary), `${ext}: ${primary} not in ${MIME_BY_EXT[ext]}`);
  }
});

// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const desktop = require('../../../src/features/desktop/index.js');
const { GROUPS } = require('../../../src/features/desktop/groups.js');
const { sandbox, unescapeValue, parseExec, parseFile } = require('./helpers.js');

const EXEC = ['/opt/Kumquat App/kumquat'];
const serviceFile = (data, key) => path.join(data, 'kio', 'servicemenus', `kumquat-${key}.desktop`);
const appFile = (data) => path.join(data, 'applications', 'kumquat.desktop');
const read = (f) => fs.readFileSync(f, 'utf8');
const MARK = 'X-Kumquat-Generated=true';
// Icons bundled with the app (src/features/desktop/icons), installed under $XDG_DATA_HOME/icons.
const ICON_RELS = ['hicolor/scalable/apps/kumquat.svg', 'hicolor/512x512/apps/kumquat.png'];
const iconFiles = (data) => ICON_RELS.map((rel) => path.join(data, 'icons', rel));

test('menuInstalled is false before any install', (t) => {
  sandbox(t);
  assert.equal(desktop.menuInstalled(), false);
});

test('install writes one service menu per group plus the application entry, all mode 0755', (t) => {
  const { data } = sandbox(t);
  const written = desktop.installMenu({ exec: EXEC });
  const desktopFiles = [...GROUPS.map((g) => serviceFile(data, g.key)), appFile(data)];
  assert.deepEqual(written.sort(), [...desktopFiles, ...iconFiles(data)].sort());
  for (const f of desktopFiles) assert.equal(fs.statSync(f).mode & 0o777, 0o755, f);
  for (const f of iconFiles(data)) assert.equal(fs.statSync(f).mode & 0o777, 0o644, f);
  assert.ok(fs.readFileSync(iconFiles(data)[0]).equals(fs.readFileSync(path.join(__dirname, '../../../src/features/desktop/icons', ICON_RELS[0]))));
  assert.equal(desktop.menuInstalled(), true);
});

test('service menus have the KDE keys, exact MIME lists and matching Actions', (t) => {
  const { data } = sandbox(t);
  desktop.installMenu({ exec: EXEC });
  for (const g of GROUPS) {
    const sections = parseFile(read(serviceFile(data, g.key)));
    const main = sections['Desktop Entry'];
    assert.equal(main.Type, 'Service');
    assert.equal(main['X-KDE-Submenu'], 'Convert with Kumquat');
    assert.equal(main[MARK.split('=')[0]], 'true');
    assert.equal(main.MimeType, `${g.mimeTypes.join(';')};`);
    assert.ok(!main.MimeType.includes('*'));
    const ids = main.Actions.replace(/;$/, '').split(';');
    assert.deepEqual(ids, [...g.actions.map((a) => a.id), 'more']);
    for (const id of ids) assert.ok(sections[`Desktop Action ${id}`], `section for ${id}`);
  }
});

test('each convert action runs --to=<ext> %F, and More formats runs the app with %F', (t) => {
  const { data } = sandbox(t);
  desktop.installMenu({ exec: EXEC });
  const video = GROUPS.find((g) => g.key === 'video');
  const sections = parseFile(read(serviceFile(data, 'video')));
  for (const a of video.actions) {
    const args = parseExec(unescapeValue(sections[`Desktop Action to-${a.ext}`].Exec));
    assert.deepEqual(args, ['/opt/Kumquat App/kumquat', `--to=${a.ext}`, '%F']);
    assert.equal(sections[`Desktop Action to-${a.ext}`].Name, a.name);
  }
  const more = parseExec(unescapeValue(sections['Desktop Action more'].Exec));
  assert.deepEqual(more, ['/opt/Kumquat App/kumquat', '%F']);
  assert.equal(sections['Desktop Action more'].Name, 'More formats…');
});

test('application entry: names, categories, keywords, WM class, MIME list, no default-app changes', (t) => {
  const { data } = sandbox(t);
  desktop.installMenu({ exec: EXEC });
  const main = parseFile(read(appFile(data)))['Desktop Entry'];
  assert.equal(main.Type, 'Application');
  assert.equal(main.Name, 'Kumquat');
  assert.equal(main.GenericName, 'File Converter');
  assert.equal(main.Icon, 'kumquat');
  assert.equal(main.Categories, 'Utility;FileTools;');
  assert.ok(main.Keywords.endsWith(';'));
  assert.equal(main.StartupWMClass, 'kumquat');
  assert.ok(main.MimeType.includes('application/pdf;'));
  assert.ok(!main.MimeType.includes('inode/directory'), 'Kumquat never becomes the default for folders');
  assert.equal(main.InitialPreference, '0');
  assert.ok(main.Exec.endsWith(' %F'));
  assert.equal(main[MARK.split('=')[0]], 'true');
  assert.equal(fs.existsSync(path.join(data, 'applications', 'mimeapps.list')), false);
  assert.equal(fs.existsSync(path.join(data, 'mimeapps.list')), false);
});

test('nasty exec paths come back intact from the Exec lines', (t) => {
  const { data } = sandbox(t);
  const nasty = ['/home/user/My "Apps"/Kumquat $HOME `x` 100%/bin\\kumquat', '--note=a b'];
  desktop.installMenu({ exec: nasty });
  const app = parseFile(read(appFile(data)))['Desktop Entry'];
  assert.deepEqual(parseExec(unescapeValue(app.Exec)), [...nasty, '%F']);
  const video = parseFile(read(serviceFile(data, 'video')));
  assert.deepEqual(parseExec(unescapeValue(video['Desktop Action to-mp4'].Exec)), [...nasty, '--to=mp4', '%F']);
});

test('install is repeatable and leaves no temporary files behind', (t) => {
  const { data } = sandbox(t);
  desktop.installMenu({ exec: EXEC });
  desktop.installMenu({ exec: ['/usr/bin/kumquat'] });
  assert.equal(desktop.menuInstalled(), true);
  assert.ok(read(appFile(data)).includes('Exec=/usr/bin/kumquat %F'));
  const leftovers = [];
  for (const dir of [path.join(data, 'kio', 'servicemenus'), path.join(data, 'applications')]) {
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.tmp')) leftovers.push(f);
  }
  assert.deepEqual(leftovers, []);
});

test('install rejects a bad exec before writing anything', (t) => {
  const { data } = sandbox(t);
  assert.throws(() => desktop.installMenu({ exec: [] }), TypeError);
  assert.throws(() => desktop.installMenu({ exec: 'kumquat' }), TypeError);
  assert.throws(() => desktop.installMenu({ exec: ['ok', 3] }), TypeError);
  assert.equal(fs.existsSync(data), false);
});

test('install refuses to overwrite a foreign file and writes nothing', (t) => {
  const { data } = sandbox(t);
  const foreign = serviceFile(data, 'pdf');
  fs.mkdirSync(path.dirname(foreign), { recursive: true });
  fs.writeFileSync(foreign, '[Desktop Entry]\nType=Service\nName=Mine\n');
  assert.throws(() => desktop.installMenu({ exec: EXEC }), /not written by Kumquat/);
  assert.equal(read(foreign), '[Desktop Entry]\nType=Service\nName=Mine\n');
  assert.equal(fs.existsSync(appFile(data)), false);
});

test('XDG_DATA_HOME is honoured, a relative value is ignored, and the default is ~/.local/share', (t) => {
  const { root } = sandbox(t);
  const home = path.join(root, 'home');
  process.env.XDG_DATA_HOME = 'relative/dir';
  process.env.HOME = home;
  desktop.installMenu({ exec: EXEC });
  assert.ok(fs.existsSync(path.join(home, '.local', 'share', 'applications', 'kumquat.desktop')));
  delete process.env.XDG_DATA_HOME;
  assert.equal(desktop.menuInstalled(), true);
});

test('removeMenu deletes only files we wrote and leaves foreign files alone', (t) => {
  const { data } = sandbox(t);
  desktop.installMenu({ exec: EXEC });
  const sm = path.join(data, 'kio', 'servicemenus');
  const apps = path.join(data, 'applications');
  // Foreign files: no marker, a marker only in a comment, another name, and an unrelated app entry.
  const foreign = [
    path.join(sm, 'kumquat-notes.desktop'),
    path.join(sm, 'kumquat-commented.desktop'),
    path.join(sm, 'other-tool.desktop'),
    path.join(apps, 'other.desktop'),
  ];
  fs.writeFileSync(foreign[0], '[Desktop Entry]\nType=Service\nName=Mine\n');
  fs.writeFileSync(foreign[1], '[Desktop Entry]\n# X-Kumquat-Generated=true\nType=Service\n');
  fs.writeFileSync(foreign[2], `[Desktop Entry]\nType=Service\n${MARK}\n`);
  fs.writeFileSync(foreign[3], '[Desktop Entry]\nType=Application\nName=Other\n');
  const removed = desktop.removeMenu();
  assert.equal(removed.length, GROUPS.length + 1 + ICON_RELS.length);
  for (const f of iconFiles(data)) assert.equal(fs.existsSync(f), false, f);
  for (const f of foreign) assert.ok(fs.existsSync(f), `${f} should remain`);
  assert.equal(fs.existsSync(appFile(data)), false);
  for (const g of GROUPS) assert.equal(fs.existsSync(serviceFile(data, g.key)), false);
  assert.equal(desktop.menuInstalled(), false);
});

test('removeMenu does not follow a symlink to a file we wrote', (t) => {
  const { root, data } = sandbox(t);
  desktop.installMenu({ exec: EXEC });
  const target = path.join(root, 'target.desktop');
  fs.renameSync(serviceFile(data, 'pdf'), target);
  fs.symlinkSync(target, serviceFile(data, 'pdf'));
  desktop.removeMenu();
  assert.ok(fs.lstatSync(serviceFile(data, 'pdf')).isSymbolicLink());
  assert.ok(fs.existsSync(target));
});

test('removeMenu on an empty data home is a no-op', (t) => {
  sandbox(t);
  assert.deepEqual(desktop.removeMenu(), []);
});

test('after installing, KDE database rebuild runs once if kbuildsycoca6 is on PATH, and failures are ignored', (t) => {
  const { root } = sandbox(t);
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(root, 'calls.log');
  const fake = path.join(bin, 'kbuildsycoca6');
  fs.writeFileSync(fake, `#!/bin/sh\necho run >> "${log}"\nexit 3\n`, { mode: 0o755 });
  process.env.PATH = bin;
  desktop.installMenu({ exec: EXEC });
  assert.equal(fs.readFileSync(log, 'utf8'), 'run\n');
  desktop.removeMenu();
  assert.equal(fs.readFileSync(log, 'utf8'), 'run\nrun\n');
});

const REAL_PATH = process.env.PATH;
const HAVE_VALIDATOR = spawnSync('sh', ['-c', 'command -v desktop-file-validate'], { encoding: 'utf8', env: { PATH: REAL_PATH } }).status === 0;

// Service menus use MimeType and Actions under Type=Service, which the generic validator rejects;
// those two messages are expected. Anything else is a failure.
test('desktop-file-validate: the application entry is clean and service menus only show the expected KDE messages', { skip: !HAVE_VALIDATOR && 'desktop-file-validate not installed' }, (t) => {
  const { data } = sandbox(t);
  desktop.installMenu({ exec: EXEC });
  const env = { PATH: REAL_PATH };
  const expectedKde = /key "(MimeType|Actions)" is present in group "Desktop Entry", but the type is "Service"/;
  const serviceMessages = [];
  for (const g of GROUPS) {
    const r = spawnSync('desktop-file-validate', [serviceFile(data, g.key)], { encoding: 'utf8', env });
    const lines = `${r.stdout}${r.stderr}`.split('\n').filter(Boolean);
    for (const line of lines) {
      assert.ok(expectedKde.test(line), `unexpected validator output for ${g.key}: ${line}`);
      serviceMessages.push(line);
    }
  }
  assert.equal(serviceMessages.length, GROUPS.length * 2, 'two expected KDE messages per service menu');
  const r = spawnSync('desktop-file-validate', [appFile(data)], { encoding: 'utf8', env });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

test('menus from the package are noticed, and no second set is written', (t) => {
  const { root, data } = sandbox(t);
  const dir = path.join(root, 'system', 'kio', 'servicemenus');
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(desktop.menuFromPackage(), false);
  for (const { name, content } of desktop.serviceMenus(['/opt/Kumquat/kumquat'])) fs.writeFileSync(path.join(dir, name), content);
  assert.deepEqual(fs.readdirSync(dir).sort(), GROUPS.map((g) => `kumquat-${g.key}.desktop`).sort());
  assert.equal(desktop.menuFromPackage(), true);
  assert.equal(desktop.menuInstalled(), true);
  assert.deepEqual(desktop.installMenu({ exec: EXEC }), []);
  assert.equal(fs.existsSync(data), false);
  assert.deepEqual(desktop.removeMenu(), []);
  assert.equal(fs.readdirSync(dir).length, GROUPS.length);
});

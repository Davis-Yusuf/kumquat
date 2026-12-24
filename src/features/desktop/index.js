// SPDX-License-Identifier: AGPL-3.0-or-later
// Desktop integration for Plasma/Dolphin: service menus, the application entry and its icons.
// The deb also ships the service menus system-wide (scripts/make-servicemenus.js); then none are written here.
// Writes only under $XDG_DATA_HOME (default ~/.local/share). Every file we write carries
// X-Kumquat-Generated=true; removeMenu only deletes files that have that line.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { GROUPS, ALL_MIME_TYPES } = require('./groups.js');
const { execValue, serialize } = require('./desktop-entry.js');
const { helperEnv } = require('#shared/node/env');

const MARK = 'X-Kumquat-Generated=true';
const APP_ID = 'kumquat';
const SUBMENU = 'Convert with Kumquat';
// Icons shipped with the app, relative to this folder and to $XDG_DATA_HOME/icons.
const ICON_FILES = ['hicolor/scalable/apps/kumquat.svg', 'hicolor/512x512/apps/kumquat.png'];

function dataHome() {
  const x = process.env.XDG_DATA_HOME;
  return x && path.isAbsolute(x) ? x : path.join(os.homedir(), '.local', 'share');
}

const servicePath = (base, key) => path.join(base, 'kio', 'servicemenus', `${APP_ID}-${key}.desktop`);
const appPath = (base) => path.join(base, 'applications', `${APP_ID}.desktop`);
const iconSource = (rel) => path.join(__dirname, 'icons', rel);
const iconDest = (base, rel) => path.join(base, 'icons', rel);

function checkExec(exec) {
  if (!Array.isArray(exec) || exec.length === 0 || !exec.every((a) => typeof a === 'string')) {
    throw new TypeError('exec must be a non-empty array of strings');
  }
}

function serviceMenu(group, exec) {
  const actions = [...group.actions.map((a) => ({ id: a.id, name: a.name, argv: [...exec, `--to=${a.ext}`] })),
    { id: 'more', name: 'More formats…', argv: [...exec] }];
  const sections = [{
    name: 'Desktop Entry',
    entries: [
      ['Type', 'Service'],
      ['Name', SUBMENU],
      ['Icon', APP_ID],
      ['MimeType', `${group.mimeTypes.join(';')};`],
      ['Actions', `${actions.map((a) => a.id).join(';')};`],
      ['X-KDE-Submenu', SUBMENU],
      ['X-Kumquat-Generated', 'true'],
    ],
  }];
  for (const a of actions) {
    sections.push({
      name: `Desktop Action ${a.id}`,
      entries: [['Name', a.name], ['Icon', APP_ID], ['Exec', execValue(a.argv, '%F')]],
    });
  }
  return serialize(sections);
}

function appEntry(exec) {
  return serialize([{
    name: 'Desktop Entry',
    entries: [
      ['Type', 'Application'],
      ['Name', 'Kumquat'],
      ['GenericName', 'File Converter'],
      ['Comment', 'Convert documents, images, audio, video and archives offline'],
      ['Exec', execValue(exec, '%F')],
      ['Icon', APP_ID],
      ['Terminal', 'false'],
      ['Categories', 'Utility;FileTools;'],
      ['Keywords', 'convert;converter;file;pdf;word;excel;powerpoint;image;video;audio;archive;'],
      ['StartupNotify', 'true'],
      ['StartupWMClass', APP_ID],
      // Folders are left out, so that Kumquat can never become the program that opens them. Their service menu stays.
      ['MimeType', `${ALL_MIME_TYPES.filter((type) => type !== 'inode/directory').join(';')};`],
      ['InitialPreference', '0'],                       // offered under "Open With", never ahead of a viewer
      ['X-Kumquat-Generated', 'true'],
    ],
  }]);
}

// True only for a regular file (not a symlink) whose lines include the marker.
function isOwnedDesktop(file) {
  try {
    if (!fs.lstatSync(file).isFile()) return false;
    return fs.readFileSync(file, 'utf8').split('\n').some((line) => line.trim() === MARK);
  } catch {
    return false;
  }
}

// An icon is ours when it is byte-identical to the copy shipped with the app.
function isOwnedIcon(dest, src) {
  try {
    if (!fs.existsSync(src) || !fs.lstatSync(dest).isFile()) return false;
    return fs.readFileSync(dest).equals(fs.readFileSync(src));
  } catch {
    return false;
  }
}

function bundledIcons(base) {
  return ICON_FILES.filter((rel) => fs.existsSync(iconSource(rel)))
    .map((rel) => ({ src: iconSource(rel), dest: iconDest(base, rel), mode: 0o644 }));
}

function writeAtomic(file, content, mode) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmp, content, { mode });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

function onPath(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const file = path.join(dir, name);
    try {
      if (fs.statSync(file).isFile()) {
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      }
    } catch { /* not here */ }
  }
  return null;
}

// Ask KDE to re-read its service menus and applications. Failure is ignored.
function rebuildSycoca() {
  for (const name of ['kbuildsycoca6', 'kbuildsycoca5']) {
    const exe = onPath(name);
    if (exe) {
      try { spawnSync(exe, [], { stdio: 'ignore', timeout: 120000, env: helperEnv() }); } catch { /* ignore */ }
      return;
    }
  }
}

// The service menus as [{ name, content }], without writing them.
function serviceMenus(exec) {
  checkExec(exec);
  return GROUPS.map((g) => ({ name: path.basename(servicePath('', g.key)), content: serviceMenu(g, exec) }));
}

// Whether a package has put the service menus in a system data folder, where Dolphin already finds them.
function menuFromPackage() {
  const dirs = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter((d) => path.isAbsolute(d));
  return GROUPS.every((g) => dirs.some((d) => isOwnedDesktop(servicePath(d, g.key))));
}

// -> the files written: none when the package provides the menus, so that there is never a second set.
function installMenu({ exec } = {}) {
  checkExec(exec);
  if (menuFromPackage()) return [];
  const base = dataHome();
  const files = [
    ...GROUPS.map((g) => ({ file: servicePath(base, g.key), content: serviceMenu(g, exec), mode: 0o755 })),
    { file: appPath(base), content: appEntry(exec), mode: 0o755 },
  ];
  // Refuse before writing anything if a target exists and is not ours.
  for (const { file } of files) {
    if (fs.existsSync(file) && !isOwnedDesktop(file)) throw new Error(`${file} exists and was not written by Kumquat`);
  }
  const written = [];
  for (const { file, content, mode } of files) {
    writeAtomic(file, content, mode);
    written.push(file);
  }
  for (const icon of bundledIcons(base)) {
    writeAtomic(icon.dest, fs.readFileSync(icon.src), icon.mode);
    written.push(icon.dest);
  }
  rebuildSycoca();
  return written;
}

function removeMenu() {
  const base = dataHome();
  const removed = [];
  for (const file of [...GROUPS.map((g) => servicePath(base, g.key)), appPath(base)]) {
    if (isOwnedDesktop(file)) {
      fs.unlinkSync(file);
      removed.push(file);
    }
  }
  for (const icon of bundledIcons(base)) {
    if (isOwnedIcon(icon.dest, icon.src)) {
      fs.unlinkSync(icon.dest);
      removed.push(icon.dest);
    }
  }
  if (removed.length) rebuildSycoca();
  return removed;
}

function menuInstalled() {
  if (menuFromPackage()) return true;
  const base = dataHome();
  return [...GROUPS.map((g) => servicePath(base, g.key)), appPath(base)].every(isOwnedDesktop);
}

module.exports = { installMenu, removeMenu, menuInstalled, menuFromPackage, serviceMenus };

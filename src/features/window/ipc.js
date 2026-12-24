// SPDX-License-Identifier: AGPL-3.0-or-later
// The window's IPC. The page is not trusted: every argument is checked here, and it can only open what this run has written.
const fs = require('fs');
const path = require('path');
const { ipcMain } = require('electron');
const { fromWindow } = require('#shared/electron/ipc');
const { passwordBuffer } = require('#shared/node/secrets');

const MAX_FILES = 5000;

const bad = (what) => { throw new Error(`bad request: ${what}`); };
const isPath = (p) => typeof p === 'string' && p.length <= 4096 && !p.includes('\0') && path.isAbsolute(p);
const pathList = (list) => (Array.isArray(list) && list.length <= MAX_FILES && list.every(isPath) ? list : bad('paths'));
const isId = (id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id);
const statOf = (p) => { try { return fs.statSync(p); } catch { return null; } };

// allowed(sender): whether it is the app window. getWindow(): that window. desktop(): the desktop feature. exec: how its entries
// start Kumquat. ipc: replaces the guarded ipcMain in tests. Returns { noteJob }, which the app calls for every job event.
function registerIpc({ allowed, ipc = fromWindow(allowed), getWindow, conversion, converter, queue, settings, dialog, shell, version, desktop, exec, log = () => {} }) {
  const produced = new Set();      // the files and folders this run has written
  const picked = new Set();        // folders the user chose in the dialog this run
  const savedDir = () => { const dir = settings.get().outDir; return isPath(dir) ? dir : null; };

  async function choose(properties, title) {
    const { canceled, filePaths } = await dialog.showOpenDialog(getWindow(), { title, properties });
    return canceled ? [] : filePaths;
  }

  const targets = (paths) => (paths.length ? conversion.targetsFor(paths).map(({ ext, label, sub }) => ({ ext, label, sub })) : []);

  async function describe(paths) {
    const files = [];
    for (const file of pathList(paths)) {
      const stat = statOf(file);
      if (!stat || !(stat.isFile() || stat.isDirectory())) continue;
      const ext = conversion.extOf(file);
      files.push({
        path: file, name: path.basename(file), size: stat.isFile() ? stat.size : null, ext, group: conversion.groupOf(ext),
        locked: stat.isFile() ? await converter.probeLocked(file) : null,
      });
    }
    const found = files.map((f) => f.path);
    const common = targets(found);
    return { files, targets: common, reason: !common.length && found.length ? conversion.explainNoTargets(found) : null };
  }

  function convert(request) {
    const { items, outDir = null } = request || {};
    if (!Array.isArray(items) || !items.length || items.length > MAX_FILES) bad('items');
    if (outDir !== null && outDir !== savedDir()) bad('folder');
    // everything is checked before anything starts
    for (const item of items) {
      if (!item || !isId(item.id) || !isPath(item.path) || typeof item.to !== 'string') bad('item');
      if (statOf(item.path) && !conversion.targetsFor([item.path]).some((t) => t.id === item.to)) bad('format');
    }
    const jobs = items.map(({ id, path: file, to, password }) => ({ id, path: file, to, outDir, password: password ? passwordBuffer(password) : null }));
    for (const job of jobs) queue.add(job);
  }

  async function state() {
    conversion.detectEngines();      // so that a converter installed while Kumquat runs is found
    let menuInstalled = false;
    let menuFromPackage = false;
    try {
      menuFromPackage = !!(await desktop().menuFromPackage());
      menuInstalled = !!(await desktop().menuInstalled());
    } catch (e) { log('menu state unknown:', e.message); }
    return { engines: conversion.getEngines(), menuInstalled, menuFromPackage, outDir: savedDir(), version };
  }

  const written = (file) => (produced.has(file) && fs.existsSync(file) ? file : null);

  ipc.handle('files:pick', () => choose(['openFile', 'multiSelections'], 'Choose files'));
  ipc.handle('files:pickFolder', () => choose(['openDirectory', 'multiSelections'], 'Choose a folder'));
  ipc.handle('files:describe', (_e, paths) => describe(paths));
  ipc.handle('files:targets', (_e, paths) => targets(pathList(paths).filter(statOf)));
  ipc.handle('jobs:convert', (_e, request) => convert(request));
  ipc.handle('jobs:cancel', (_e, id) => { if (!isId(id)) bad('id'); queue.cancel(id); });
  ipc.handle('jobs:cancelAll', () => queue.cancelAll());
  ipc.handle('output:pick', async () => {
    const [dir] = await choose(['openDirectory', 'createDirectory'], 'Save converted files in');
    if (dir) picked.add(dir);
    return dir || null;
  });
  ipc.handle('output:set', (_e, dir) => {
    if (dir !== null && !picked.has(dir) && dir !== savedDir()) bad('folder');
    settings.set({ outDir: dir });
  });
  // Both answer whether the file was still there.
  ipc.handle('output:open', async (_e, file) => !!written(file) && !(await shell.openPath(file)));
  ipc.handle('output:show', (_e, file) => { if (!written(file)) return false; shell.showItemInFolder(file); return true; });
  ipc.handle('state:get', state);
  ipc.handle('menu:set', async (_e, on) => {
    if (typeof on !== 'boolean') bad('menu');
    if (on) await desktop().installMenu({ exec });
    else await desktop().removeMenu();
  });

  return { noteJob: (job) => { if (job.state === 'done') for (const out of job.outputs) produced.add(out); } };
}

module.exports = { registerIpc };

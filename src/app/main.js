// SPDX-License-Identifier: AGPL-3.0-or-later
// Kumquat's entry point (package.json "main"): reads the command line, starts the features and connects them. Features never import
// each other; what one needs from another is handed in here. Nothing is converted in this process.
const path = require('path');
const { app, dialog, session, shell, utilityProcess } = require('electron');
const { USAGE, userArgs, parseArgs, runHeadless } = require('./cli');
const { goOffline, noDictionaries } = require('../shared/electron/offline');

const APP_ROOT = path.join(__dirname, '..', '..');
const cli = parseArgs(userArgs(process.argv, app.isPackaged));

app.setName('Kumquat');
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'kumquat'));
app.setDesktopName?.('kumquat.desktop');
goOffline(app);

// exits once what was written has reached a pipe
function finish(code, text = '', stream = process.stdout) {
  stream.write(text, () => process.stdout.write('', () => app.exit(code)));
}

function start() {
  const log = require('#shared/node/log');
  const { userDataFile, createSettings } = require('#shared/electron/user-data');
  log.setFile(userDataFile('debug.log'));
  const conversion = require('../features/conversion');
  const { Queue, createRun } = require('../features/jobs');
  const { createConverter } = require('./converter');

  // One page is printed at a time: two printToPDF calls at once crash Electron in --headless mode.
  let printing = Promise.resolve();
  const print = (...args) => {
    const next = printing.then(() => conversion.htmlToPdf(...args));
    printing = next.catch(() => {});
    return next;
  };
  const converter = createConverter({
    fork: () => utilityProcess.fork(require.resolve('../features/conversion/worker'), [], { serviceName: 'Kumquat conversions' }),
    getEngines: conversion.getEngines, print, log,
  });
  return { log, userDataFile, createSettings, conversion, converter, Queue, createRun };
}

const loadDesktop = () => require('../features/desktop');
// How the desktop entries start Kumquat.
const launcher = () => (process.env.APPIMAGE ? [process.env.APPIMAGE] : app.isPackaged ? [process.execPath] : [process.execPath, APP_ROOT]);

async function menuCommand(command) {
  const desktop = loadDesktop();
  const paths = command === 'install-menu' ? await desktop.installMenu({ exec: launcher() }) : await desktop.removeMenu();
  if (command === 'install-menu' && desktop.menuFromPackage()) return 'The menu is already installed with the package.\n';
  return paths.map((p) => `${p}\n`).join('');
}

async function headless() {
  const { conversion, converter, createRun } = start();
  let queue;
  // Ctrl+C or a logout: stop the conversions first, so their partial files are removed.
  app.on('before-quit', (e) => {
    if (!queue?.busy()) return;
    e.preventDefault();
    queue.cancelAll();
  });
  app.on('will-quit', () => converter.stop());
  await app.whenReady();
  noDictionaries(session.defaultSession);
  conversion.detectEngines();
  const code = await runHeadless(cli, {
    conversion, run: createRun(converter), onQueue: (q) => { queue = q; },
    say: (line) => process.stdout.write(`${line}\n`),
    complain: (line) => process.stderr.write(`${line}\n`),
  });
  converter.stop();
  finish(code);
}

function windowed() {
  // A second start hands its files to the running window.
  if (!app.requestSingleInstanceLock({ files: cli.files, to: cli.to })) return app.exit(0);

  const { log, userDataFile, createSettings, conversion, converter, Queue, createRun } = start();
  const { createWindow, registerIpc, PAGE, PRELOAD } = require('../features/window');
  const { cleanShell } = require('#shared/electron/shell');
  const settings = createSettings(userDataFile('settings.json'));
  let win = null;
  let ready = false;                 // the page has loaded and listens
  let quitting = false;
  let asking = false;
  const waiting = [];                // files that arrived before the page was ready

  const send = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };
  const addFiles = (files, to) => {
    if (!files?.length) return;
    if (ready) send('files:add', { paths: files, to });
    else waiting.push({ paths: files, to });
  };

  const queue = new Queue({
    run: createRun(converter),
    isVideo: (job) => conversion.groupOf(conversion.extOf(job.path)) === 'video',
    onJob: (job) => { ipc.noteJob(job); send('job', job); },
  });
  const ipc = registerIpc({
    allowed: (sender) => !!win && !win.isDestroyed() && sender === win.webContents,
    getWindow: () => win, conversion, converter, queue, settings, dialog, shell: cleanShell(shell),
    version: app.getVersion(), desktop: loadDesktop, exec: launcher(), log,
  });

  // Closing or quitting during a conversion asks first; agreeing cancels, which removes the partial files.
  async function askToQuit() {
    if (asking) return;
    asking = true;
    const options = {
      type: 'question', title: 'Kumquat', message: 'Stop converting and quit?', detail: 'Unfinished files are removed. Finished files are kept.',
      buttons: ['Keep converting', 'Stop and quit'], defaultId: 0, cancelId: 0, noLink: true,
    };
    const { response } = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
    asking = false;
    if (response !== 1) return;
    quitting = true;
    queue.cancelAll();
    await Promise.race([queue.idle(), new Promise((resolve) => setTimeout(resolve, 10000))]);
    app.quit();
  }
  const guard = (e) => {
    if (quitting || !queue.busy()) return;
    e.preventDefault();
    askToQuit().catch((error) => log('quit question failed:', error.message));
  };

  app.on('second-instance', (_e, _argv, _cwd, data) => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    addFiles(data?.files, data?.to);
  });
  app.on('before-quit', guard);
  app.on('will-quit', () => converter.stop());
  app.on('window-all-closed', () => app.quit());

  app.whenReady().then(() => {
    noDictionaries(session.defaultSession);
    log(`--- started v${app.getVersion()}`);
    conversion.detectEngines();
    addFiles(cli.files, cli.to);
    win = createWindow({ page: PAGE, preload: PRELOAD, icon: path.join(APP_ROOT, 'assets', 'icon.png') });
    win.on('close', guard);
    win.on('closed', () => { win = null; });
    win.webContents.on('did-finish-load', () => {
      ready = true;
      for (const batch of waiting.splice(0)) send('files:add', batch);
    });
  }).catch((e) => {
    log('start failed:', e.stack);
    finish(1, `Kumquat could not start: ${e.message}\n`, process.stderr);
  });
}

const failed = (e) => finish(1, `${e.message}\n`, process.stderr);

// Everything but the window works without a display, so over SSH or from a script too. (Chromium reads --headless itself.)
if (cli.command === 'headless') {
  app.disableHardwareAcceleration();
  app.on('window-all-closed', () => { /* printing opens and closes a hidden window: keep running */ });
}

if (cli.command === 'error') finish(2, `${cli.error}\n\n${USAGE}`, process.stderr);
else if (cli.command === 'help') finish(0, USAGE);
else if (cli.command === 'version') finish(0, `Kumquat ${app.getVersion()}\n`);
else if (cli.command === 'engines') {
  try { finish(0, `${JSON.stringify(require('../features/conversion').detectEngines(), null, 2)}\n`); } catch (e) { failed(e); }
} else if (cli.command === 'install-menu' || cli.command === 'remove-menu') menuCommand(cli.command).then((text) => finish(0, text), failed);
else if (cli.command === 'headless') headless().catch(failed);
else windowed();

// SPDX-License-Identifier: AGPL-3.0-or-later
// Drives the real page, preload, IPC and queue in Electron (with the stand-ins of fake.js), checks what happens and saves
// screenshots in test/out.   xvfb-run -a npx electron --no-sandbox test/ui/shots.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, nativeTheme } = require('electron');
const { createWindow, registerIpc, PAGE, PRELOAD } = require('../../src/features/window');
const { Queue, createRun } = require('../../src/features/jobs');
const { fakeConversion, fakeConverter } = require('./fake');

const OUT = path.join(__dirname, '..', 'out');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kumquat-ui-'));
app.setPath('userData', path.join(tmp, 'profile'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const make = (name, size) => { const file = path.join(tmp, name); fs.writeFileSync(file, Buffer.alloc(size, 1)); return file; };

async function main() {
  await app.whenReady();
  fs.mkdirSync(OUT, { recursive: true });
  const engines = { soffice: '/usr/bin/soffice', pandoc: '/usr/bin/pandoc', pdf: '/usr/bin/python3', ocr: null, unlock: '/usr/bin/python3', heic: null, ffmpeg: '/usr/bin/ffmpeg', sevenZip: '/usr/bin/7z' };
  const conversion = fakeConversion(engines);
  const converter = fakeConverter();
  let win, ipc, menu = false, fromPackage = false, saved = {};
  const opened = [];
  const queue = new Queue({ run: createRun(converter), isVideo: (j) => j.path.endsWith('.mp4'), concurrency: 3, onJob: (job) => { ipc.noteJob(job); win.webContents.send('job', job); } });
  ipc = registerIpc({
    allowed: (sender) => sender === win.webContents, getWindow: () => win, conversion, converter, queue, version: '0.1.0', exec: 'kumquat',
    settings: { get: () => saved, set: (p) => { saved = { ...saved, ...p }; } },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    shell: { openPath: async (p) => { opened.push(p); return ''; }, showItemInFolder: (p) => opened.push(p) },
    desktop: () => ({ menuFromPackage: () => fromPackage, menuInstalled: () => menu, installMenu: () => { menu = true; }, removeMenu: () => { menu = false; } }),
  });
  win = createWindow({ page: PAGE, preload: PRELOAD, width: 1000, height: 720 });
  const problems = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') problems.push(e.message); });
  await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));

  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (code, what) => {
    for (let i = 0; i < 100; i++) { if (await js(code)) return; await sleep(50); }
    throw new Error(`timed out waiting for ${what}`);
  };
  const shot = async (name) => {
    for (const theme of ['light', 'dark']) {
      nativeTheme.themeSource = theme;
      for (const width of [1000, 480]) {
        win.setContentSize(width, 720);
        await sleep(250);
        fs.writeFileSync(path.join(OUT, `${name}-${theme}-${width}.png`), (await win.webContents.capturePage()).toPNG());
        assert.ok(await js('document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("main,#settings")].every((e) => e.scrollWidth <= e.clientWidth)'), `${name} scrolls sideways at ${width}`);
      }
    }
    nativeTheme.themeSource = 'light';
    win.setContentSize(1000, 720);
  };
  const add = (files, to = null) => win.webContents.send('files:add', { paths: files, to });
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const key = async (keyCode, modifiers = []) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (keyCode.length === 1 || keyCode === 'Return') win.webContents.sendInputEvent({ type: 'char', keyCode: keyCode === 'Return' ? '\r' : keyCode, modifiers });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await sleep(80);
  };
  const clear = async () => { queue.cancelAll(); await queue.idle(); await sleep(100); await js('document.querySelector("#clear").click()'); };

  await shot('empty');

  // a real drop, with real files, through webUtils.getPathForFile
  const mixed = [make('Quarterly report with a rather long name that will not fit on a narrow window.docx', 48000), make('invoice.pdf', 230000), make('holiday.mp4', 18400000), make('cat.jpg', 2100000), make('logo.png', 31000), make('notes.xyz', 12)];
  win.webContents.debugger.attach();
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await win.webContents.debugger.sendCommand('Input.dispatchDragEvent', { type, x: 300, y: 300, data: { items: [], files: mixed, dragOperationsMask: 1 } });
  }
  win.webContents.debugger.detach();
  await until('document.querySelectorAll(".file").length === 6', 'the dropped files');
  assert.strictEqual(await js('document.querySelector("#convert").textContent'), 'Convert 4 files', 'cat.jpg is already JPG, notes.xyz cannot be converted');
  await shot('mixed');

  // keyboard: tab reaches the format buttons, arrows move between them
  await js('document.querySelector("[data-key^=fmt-pdf]").focus()');
  await key('Right');
  assert.strictEqual(await js('document.activeElement.getAttribute("data-key")'), 'fmt-pdf-pptx');
  assert.strictEqual(await js('document.activeElement.getAttribute("aria-checked")'), 'true');
  await key('Tab');
  assert.strictEqual(await js('document.activeElement.getAttribute("data-key")'), 'more-pdf', 'one tab stop per group of formats');
  await click('[data-key=more-pdf]');
  assert.ok(await js('document.querySelectorAll("[data-key^=fmt-pdf]").length > 4'));
  await shot('mixed-more');

  await clear();
  add([make('slow film.mp4', 4800000), make('quiet song.wav', 4000000), make('second slow film.mp4', 3000000), make('quiet picture.png', 5000)]);
  await until('document.querySelectorAll(".file").length === 4', 'files');
  await click('#convert');
  await until('document.querySelector("[aria-valuenow]") !== null && document.querySelector(".progress.indeterminate") !== null', 'progress bars');
  await shot('converting');
  await click('[aria-label="Cancel quiet song.wav"]');
  await until('document.body.textContent.includes("Cancelled")', 'one cancelled');
  await click('#cancel-all');
  await until('document.querySelector("#convert").textContent === "Convert 4 files"', 'all cancelled');

  await clear();
  add([make('letter.docx', 24000), make('broken scan.pdf', 90000)], 'md');       // as from the command line with --to
  await until('document.body.textContent.includes("damaged") && document.body.textContent.includes("Saved as letter.md")', 'done and failed');
  await shot('done');
  await click('[aria-label="Open letter.md"]');
  await click('[aria-label="Show letter.md in folder"]');
  await sleep(100);
  assert.deepStrictEqual(opened, [path.join(tmp, 'letter.md'), path.join(tmp, 'letter.md')]);
  assert.strictEqual(await js(`kumquat.openFile(${JSON.stringify(path.join(tmp, 'letter.docx'))})`), false, 'only what this run wrote can be opened');

  await clear();
  add([make('locked salaries.xlsx', 15000), make('locked will.pdf', 60000)]);
  await until('document.querySelectorAll("input[type=password]").length === 2', 'password fields');
  await click('#convert');
  await until('document.body.textContent.includes("This file is protected. Type its password") && document.querySelectorAll("[data-key^=go-]").length === 2', 'asking for passwords');
  await js('document.querySelector("input[type=password]").focus()');
  for (const c of 'wrong') await key(c);
  await key('Return');
  await until('document.body.textContent.includes("not correct")', 'wrong password');
  await shot('password');
  await js('document.querySelector("input[type=password]").focus()');
  for (const c of 'secret') await key(c);
  await key('Return');
  await until('document.body.textContent.includes("Saved as locked will")', 'unlocked');

  // IPC refuses what the page should never send
  for (const call of ['kumquat.describe(["relative.txt"])', 'kumquat.convert({ items: [{ id: "a", path: "/etc/hostname", to: "exe" }] })',
    'kumquat.convert({ items: [], outDir: null })', 'kumquat.setOutDir("/etc")', `kumquat.convert({ items: [{ id: "a", path: ${JSON.stringify(mixed[1])}, to: "docx" }], outDir: "/etc" })`,
    'kumquat.cancel({})', 'kumquat.setMenuInstalled("yes")']) {
    assert.ok(await js(`${call}.then(() => false, () => true)`), `${call} was accepted`);
  }

  await clear();
  await click('#settings-button');
  await until('document.querySelectorAll("#engines li").length > 0', 'settings');
  await click('#menu-toggle');
  await sleep(150);
  assert.ok(menu);
  await shot('settings');
  await key('Escape');
  assert.ok(await js('document.querySelector("#settings").hidden && document.activeElement.id === "settings-button"'));

  // the menu a package installed is stated, not switched
  fromPackage = true;
  await click('#settings-button');
  await until('!document.querySelector("#menu-package").hidden && document.querySelector("#menu-choice").hidden', 'the package note');
  assert.ok(await js('document.querySelector("#menu-choice").offsetParent === null'), 'the switch is still shown');
  await shot('settings-package');
  await key('Escape');
  fromPackage = false;

  // "Convert to PNG" on a PNG, alone and in a mix: left as it is, with words that say so, and the rest still converts
  await clear();
  add([make('already.png', 4000)], 'png');
  await until('document.body.textContent.includes("Already PNG, so it is left as it is.")', 'the skipped picture');
  assert.ok(await js('document.querySelector("#notice").textContent.includes("already.png is already PNG")'));
  assert.ok(await js('document.querySelector("#convert").disabled'), 'a skipped file can still be converted by the button');
  await clear();
  add([make('same.png', 4000), make('other.jpg', 4000)], 'png');
  await until('document.body.textContent.includes("Saved as other.png") && document.body.textContent.includes("Already PNG")', 'the mixed pictures');
  assert.ok(!(await js('document.body.textContent.includes("failed")')));
  await clear();

  engines.soffice = null;
  add([mixed[0]]);
  await until('document.querySelectorAll(".file").length === 1', 'file');
  await click('#settings-button');
  await until('!document.querySelector("#office-help").hidden', 'LibreOffice help');
  await shot('settings-no-libreoffice');

  assert.deepStrictEqual(problems, []);
  console.log('UI checks passed; screenshots in', OUT);
}

main().then(() => 0, (e) => { console.error(e); return 1; }).then((code) => { fs.rmSync(tmp, { recursive: true, force: true }); app.exit(code); });

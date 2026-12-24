// SPDX-License-Identifier: AGPL-3.0-or-later
// Opening a written file. Electron's shell starts xdg-open with this process's environment, which in the AppImage points into the
// image (shared/node/env.js), so there the programs are started here instead, with the cleaned one.
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { helperEnv } = require('../node/env');

// -> '' or what went wrong. A program still running after a few seconds (xdg-open can wait for what it opened) counts as started.
function start(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', env: helperEnv() });
    const timer = setTimeout(() => { child.unref(); resolve(''); }, 3000);
    const done = (error) => { clearTimeout(timer); resolve(error); };
    child.on('error', (e) => done(e.message));
    child.on('exit', (code) => done(code === 0 ? '' : `${cmd} failed`));
  });
}

// -> an object with shell's openPath and showItemInFolder. Outside an AppImage it is `shell` itself.
function cleanShell(shell) {
  if (!process.env.APPDIR) return shell;
  return {
    openPath: (file) => start('xdg-open', [file]),
    showItemInFolder: async (file) => {
      const uri = pathToFileURL(file).href.replace(/,/g, '%2C');      // dbus-send splits an array at commas
      const failed = await start('dbus-send', ['--session', '--print-reply', '--dest=org.freedesktop.FileManager1', '/org/freedesktop/FileManager1',
        'org.freedesktop.FileManager1.ShowItems', `array:string:${uri}`, 'string:']);
      if (failed) await start('xdg-open', [path.dirname(file)]);
    },
  };
}

module.exports = { cleanShell };

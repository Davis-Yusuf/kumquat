// SPDX-License-Identifier: AGPL-3.0-or-later
// IPC channels that answer only the window they belong to. A message from any other page is refused: an invoke rejects and a send
// is dropped, so a page that was compromised (or a PDF window) cannot reach Settings, the updater or the toast.
const { ipcMain } = require('electron');

// allowed(sender): whether this webContents may use the channels.
function fromWindow(allowed) {
  return {
    handle: (channel, fn) => ipcMain.handle(channel, (e, ...args) => {
      if (!allowed(e.sender)) throw new Error(`${channel} is not available to this window`);
      return fn(e, ...args);
    }),
    on: (channel, fn) => ipcMain.on(channel, (e, ...args) => { if (allowed(e.sender)) fn(e, ...args); }),
  };
}

module.exports = { fromWindow };

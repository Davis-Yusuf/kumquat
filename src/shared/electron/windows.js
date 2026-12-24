// SPDX-License-Identifier: AGPL-3.0-or-later
// Window safety rules, shared by the app window and the hidden window that prints HTML to PDF.

// A page of Kumquat's own never navigates away and never opens another window.
function lockNavigation(win) {
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

// A page built from a user's document must not be able to call out to the internet (remote images, tracking pixels). Local files
// stay readable.
function blockNetwork(session) {
  session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*'] }, (_details, callback) => callback({ cancel: true }));
}

module.exports = { lockNavigation, blockNetwork };

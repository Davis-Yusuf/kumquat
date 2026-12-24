// SPDX-License-Identifier: AGPL-3.0-or-later
// The one app window: the native title bar, a sandboxed page, no network and no permissions.
const { BrowserWindow, Menu, nativeTheme, session } = require('electron');
const { lockNavigation, blockNetwork } = require('#shared/electron/windows');
const { noDictionaries } = require('#shared/electron/offline');

const background = () => (nativeTheme.shouldUseDarkColors ? '#202326' : '#eff0f1');

function createWindow({ page, preload, icon, width = 900, height = 660, show = true }) {
  Menu.setApplicationMenu(null);
  const ses = session.fromPartition('kumquat-window');
  blockNetwork(ses);
  noDictionaries(ses);
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const win = new BrowserWindow({
    width, height, minWidth: 480, minHeight: 420, title: 'Kumquat', icon, show: false, backgroundColor: background(), useContentSize: true,
    webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, session: ses, spellcheck: false },
  });
  const restyle = () => { if (!win.isDestroyed()) win.setBackgroundColor(background()); };
  nativeTheme.on('updated', restyle);
  win.on('closed', () => nativeTheme.off('updated', restyle));
  lockNavigation(win);
  if (show) win.once('ready-to-show', () => win.show());
  win.loadFile(page);
  return win;
}

module.exports = { createWindow };

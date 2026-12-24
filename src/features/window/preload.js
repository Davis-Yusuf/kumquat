// SPDX-License-Identifier: AGPL-3.0-or-later
// window.kumquat: everything the page can ask of the app (docs/ARCHITECTURE.md).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const listen = (channel) => (callback) => { ipcRenderer.on(channel, (_e, payload) => callback(payload)); };

contextBridge.exposeInMainWorld('kumquat', {
  pickFiles: invoke('files:pick'),
  pickFolder: invoke('files:pickFolder'),
  pickOutputDir: invoke('output:pick'),
  pathsOf: (files) => Array.from(files, (file) => webUtils.getPathForFile(file)).filter(Boolean),
  describe: invoke('files:describe'),
  targetsFor: invoke('files:targets'),
  convert: invoke('jobs:convert'),
  cancel: invoke('jobs:cancel'),
  cancelAll: invoke('jobs:cancelAll'),
  onJob: listen('job'),
  openFile: invoke('output:open'),
  showInFolder: invoke('output:show'),
  getState: invoke('state:get'),
  setOutDir: invoke('output:set'),
  setMenuInstalled: invoke('menu:set'),
  onAddFiles: listen('files:add'),
});

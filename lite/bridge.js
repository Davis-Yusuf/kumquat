// SPDX-License-Identifier: AGPL-3.0-or-later
// window.kumquat for Kumquat Lite: the functions of src/features/window/preload.js, as promises over a WebKit script message
// handler. window.py injects it before the page's own scripts and answers through window.__kumquat.
(() => {
  'use strict';

  const handler = window.webkit.messageHandlers.kumquat;
  const pending = new Map();
  const listeners = { job: [], 'files:add': [] };
  let next = 0;

  const post = (message) => handler.postMessage(JSON.stringify(message));
  const invoke = (method) => (...args) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    post({ id, method, args });
  });

  window.kumquat = Object.freeze({
    pickFiles: invoke('pickFiles'),
    pickFolder: invoke('pickFolder'),
    pickOutputDir: invoke('pickOutputDir'),
    // WebKitGTK tells a page nothing about where a dropped file is: window.py takes drops itself and sends them to onAddFiles.
    pathsOf: () => [],
    describe: invoke('describe'),
    targetsFor: invoke('targetsFor'),
    convert: invoke('convert'),
    cancel: invoke('cancel'),
    cancelAll: invoke('cancelAll'),
    onJob: (callback) => { listeners.job.push(callback); },
    openFile: invoke('openFile'),
    showInFolder: invoke('showInFolder'),
    getState: invoke('getState'),
    setOutDir: invoke('setOutDir'),
    setMenuInstalled: invoke('setMenuInstalled'),
    onAddFiles: (callback) => { listeners['files:add'].push(callback); post({ method: 'ready' }); },
  });

  Object.defineProperty(window, '__kumquat', {
    value: Object.freeze({
      reply(id, ok, value) {
        const call = pending.get(id);
        if (!call) return;
        pending.delete(id);
        if (ok) call.resolve(value);
        else call.reject(new Error(value));
      },
      emit(channel, payload) { for (const callback of listeners[channel] || []) callback(payload); },
      // the page's own look while files are dragged over the window
      hover(on) { document.body.classList.toggle('dragging', on); },
    }),
  });

  window.close = () => post({ method: 'close' });
})();

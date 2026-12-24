// SPDX-License-Identifier: AGPL-3.0-or-later
// The app's side of the conversion process: starts it when something first needs it, sends it each request and settles the request
// with the answer. A process that dies fails what it was doing, and the next request starts a new one.
const path = require('path');
const { killTreeNow } = require('#shared/node/process');

// fork(): start conversion's worker.js as a utility process. getEngines(): the engines found, sent with every request, so one that
// was installed meanwhile is used. print(html, out, options): print a page to a PDF, which needs a window. log(...)
function createConverter({ fork, getEngines, print, log }) {
  let child = null;
  let requests = 0;
  const helpers = new Set();       // the process groups of the programs the process has running
  const waiting = new Map();       // request id -> { resolve, reject, onProgress }

  async function printFor(from, { print: number, html, out, options }) {
    let error;
    try {
      if (typeof html !== 'string' || typeof out !== 'string' || !path.isAbsolute(out)) throw new Error('bad request');
      await print(html, out, { landscape: options?.landscape === true });
    } catch (e) {
      error = e.message;
    }
    if (from === child) from.postMessage({ printed: number, error });
  }

  function receive(from, message) {
    if (typeof message?.log === 'string') return log(message.log);
    if (Number.isInteger(message?.helper) && message.helper > 1) {
      if (from !== child) return undefined;
      return message.running ? helpers.add(message.helper) : helpers.delete(message.helper);
    }
    if (Number.isInteger(message?.print)) return printFor(from, message);
    const request = waiting.get(message?.id);
    if (!request) return;
    if ('progress' in message) {
      if (Number.isFinite(message.progress)) request.onProgress?.(message.progress);
      return;
    }
    waiting.delete(message.id);
    if (message.error) request.reject(Object.assign(new Error(), message.error));
    else request.resolve(message.value);
  }

  function start() {
    const started = fork();
    started.on('message', (message) => receive(started, message));
    started.once('exit', (code) => {
      if (started !== child) return;          // stopped on purpose
      child = null;
      stopHelpers();
      log('conversion process ended with code', code);
      for (const request of waiting.values()) request.reject(new Error('The conversion stopped unexpectedly. Try again'));
      waiting.clear();
    });
    return started;
  }

  function call(op, args, { onProgress, signal } = {}) {
    if (signal?.aborted) return Promise.reject(Object.assign(new Error('Cancelled'), { name: 'CancelledError' }));
    child ??= start();
    const id = ++requests;
    const cancel = () => child?.postMessage({ cancel: id });
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject, onProgress });
      signal?.addEventListener('abort', cancel, { once: true });
      child.postMessage({ id, op, args, engines: getEngines() });
    }).finally(() => signal?.removeEventListener('abort', cancel));
  }

  // A message carries all the memory a buffer is a view of, and a small Buffer is a view of a pool it shares with others. So a
  // password is sent as a copy of its own, wiped once it has gone.
  function withSecret(secret, send) {
    const own = secret && new Uint8Array(secret);
    const sent = send(own);
    own?.fill(0);
    return sent;
  }

  // Helpers lead process groups of their own, so they outlive the process that started them unless they are killed here.
  function stopHelpers() {
    for (const pid of helpers) killTreeNow(pid);
    helpers.clear();
  }

  function stop() {
    const stopping = child;
    child = null;
    stopHelpers();
    stopping?.kill();
  }

  return {
    convertFile: (src, to, { onProgress, signal, outDir, password } = {}) => withSecret(password, (own) => call('convertFile', [src, to, { outDir, password: own }], { onProgress, signal })),
    probeLocked: (file) => call('probeLocked', [file]).catch(() => null),     // never rejects: the conversion says what is wrong
    checkPassword: (file, password) => withSecret(password, (own) => call('checkPassword', [file, own])),
    busy: () => waiting.size > 0,
    stop,
  };
}

module.exports = { createConverter };

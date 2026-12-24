// SPDX-License-Identifier: AGPL-3.0-or-later
// The conversion process, an Electron utility process: it does the app's conversions (src/app/converter.js asks),
// so the main process is never too busy to draw its window. It asks the app back for the one thing that needs a window,
// printing a page.

// pdf.js takes an Electron process other than the main one for a web page, and then looks for a browser's worker and canvas.
delete process.type;

// sharp warns on every start under Electron on Linux, to no effect here. That one warning is dropped; all others are shown.
const emitWarning = process.emitWarning;
process.emitWarning = (warning, ...rest) => {
  if (rest[0]?.code !== 'SharpElectronLinux') emitWarning.call(process, warning, ...rest);
};

const path = require('path');
const conversion = require('./index');
const { useEngines } = require('./engines/registry');
const { printWith } = require('./lib/print-pdf');
const log = require('#shared/node/log');
const { onHelpers, killAll } = require('#shared/node/process');

const port = process.parentPort;
const isPath = (value) => typeof value === 'string' && path.isAbsolute(value);
const isBytes = (value) => value instanceof Uint8Array;

const REQUESTS = {
  convertFile: ([src, to, { outDir, password }]) => isPath(src) && typeof to === 'string' && (!outDir || isPath(outDir)) && (!password || isBytes(password)),
  probeLocked: ([file]) => isPath(file),
  checkPassword: ([file, password]) => isPath(file) && isBytes(password),
};

const running = new Map();     // request id -> its AbortController
const printing = new Map();    // print number -> { resolve, reject }
let prints = 0;

async function answer({ id, op, args, engines }) {
  const controller = new AbortController();
  running.set(id, controller);
  let password;
  try {
    if (!Object.hasOwn(REQUESTS, op) || !REQUESTS[op](args)) throw new Error('bad request');
    useEngines(engines);
    password = op === 'convertFile' ? args[2].password : op === 'checkPassword' ? args[1] : null;
    if (op === 'convertFile') args[2] = { ...args[2], signal: controller.signal, onProgress: (progress) => port.postMessage({ id, progress }) };
    port.postMessage({ id, value: await conversion[op](...args) });
  } catch ({ name, message, code, kind }) {
    port.postMessage({ id, error: { name, message, code, kind } });
  } finally {
    password?.fill(0);
    running.delete(id);
  }
}

function printed(number, error) {
  const waiting = printing.get(number);
  printing.delete(number);
  if (error) waiting?.reject(new Error(error));
  else waiting?.resolve();
}

log.forwardTo((line) => port.postMessage({ log: line }));
onHelpers((helper, isRunning) => port.postMessage({ helper, running: isRunning }));
// Stopped from outside (or by Ctrl+C in a terminal): the helpers lead their own process groups, so they are killed first.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => { killAll(); process.exit(0); });
printWith((html, out, options) => new Promise((resolve, reject) => {
  const print = ++prints;
  printing.set(print, { resolve, reject });
  port.postMessage({ print, html, out, options });
}));
// A library's forgotten promise would otherwise end the process, and every conversion in it.
process.on('unhandledRejection', (e) => log('conversion process: unhandled rejection:', e?.message));

port.on('message', ({ data }) => {
  if (Number.isInteger(data?.cancel)) running.get(data.cancel)?.abort();
  else if (Number.isInteger(data?.printed)) printed(data.printed, data.error);
  else if (Number.isInteger(data?.id) && Array.isArray(data.args)) answer(data);
});

log('conversion process ready after', `${Math.round(process.uptime() * 1000)} ms`);

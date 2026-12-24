// SPDX-License-Identifier: AGPL-3.0-or-later
// The conversion process, started for real: requests and answers, printing (which it asks the main process for), cancelling, a
// crash, the helper programs that must not outlive it, and that the main process loads none of the conversion libraries.
//   xvfb-run -a electron --no-sandbox test/integration/conversion/process.test.js
const { app, utilityProcess } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const conversion = require('../../../src/features/conversion');
const { createConverter } = require('../../../src/app/converter');
const { sleep } = require('../../../src/shared/node/fs');
const { expect } = require('../../support/expect');
const finish = require('../../support/finish');
const tmp = require('../../support/tmp');

app.on('window-all-closed', () => {});

// A 24-bit BMP: orange, with noise when `noisy`, so that it takes a while to compress.
function bmp(width, height, noisy = false) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * height);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(width, 18); b.writeInt32LE(height, 22);
  b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  let seed = 1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    seed = (seed * 16807) % 2147483647;
    b.set([noisy ? seed & 255 : 31, noisy ? (seed >> 8) & 255 : 138, noisy ? (seed >> 16) & 255 : 255], 54 + y * row + x * 3);
  }
  return b;
}

const failure = (promise) => promise.then(() => null, (e) => e);

app.whenReady().then(async () => {
  const dir = tmp.dir('process');
  const f = (n) => path.join(dir, n);
  const lines = [];
  const sent = [];
  let forked;
  let forks = 0;
  let engines = {};
  const converter = createConverter({
    fork: () => {
      forks++;
      forked = utilityProcess.fork(conversion.workerFile);
      const post = forked.postMessage.bind(forked);
      forked.postMessage = (message) => { sent.push(structuredClone(message)); post(message); };
      return forked;
    },
    getEngines: () => engines, print: conversion.htmlToPdf, log: (...parts) => lines.push(parts.join(' ')),
  });
  fs.writeFileSync(f('orange.bmp'), bmp(60, 40));
  fs.writeFileSync(f('big.bmp'), bmp(3000, 2000, true));
  fs.writeFileSync(f('page.html'), '<h1>Printed by the main process</h1>');
  fs.writeFileSync(f('empty.txt'), '');

  console.log('requests');
  expect('nothing is started before the first request', forks === 0);
  const [png] = await converter.convertFile(f('orange.bmp'), 'png');
  expect('a BMP is converted', fs.statSync(png).size > 0);
  const [printed] = await converter.convertFile(f('page.html'), 'pdf');
  expect('a page is printed to a PDF', fs.readFileSync(printed).subarray(0, 5).toString() === '%PDF-');
  expect('and which needs no password', await converter.probeLocked(printed) === null);
  expect('one process serves them all', forks === 1);
  expect('its log lines arrive', lines.some((l) => l.startsWith('converted bmp to png')) && lines.some((l) => l.startsWith('conversion process ready after')));

  console.log('failures keep their words');
  const empty = await failure(converter.convertFile(f('empty.txt'), 'pdf'));
  expect('a conversion\'s message', empty?.message === 'This file is empty', empty?.message);
  const relative = await failure(converter.convertFile('page.html', 'pdf'));
  expect('a path that is not absolute is refused', relative?.message === 'bad request', relative?.message);
  await failure(converter.checkPassword(f('orange.bmp'), Buffer.from('secret')));
  const secret = sent.at(-1).args[1];
  expect('a password is sent without the memory around it', Buffer.from(secret).toString() === 'secret' && secret.buffer.byteLength === 6, `${secret.buffer.byteLength} bytes`);

  console.log('cancelling');
  const stop = new AbortController();
  const cancelled = failure(converter.convertFile(f('big.bmp'), 'avif', { signal: stop.signal }));
  expect('the app knows it is busy', converter.busy());
  await sleep(100);
  stop.abort();
  expect('a cancelled conversion says so', (await cancelled)?.name === 'CancelledError');
  expect('and leaves no file', !fs.existsSync(f('big.avif')));
  expect('and nothing is left running', !converter.busy());

  console.log('a process that dies');
  const dying = failure(converter.convertFile(f('big.bmp'), 'avif'));
  await sleep(100);
  process.kill(forked.pid);
  expect('fails what it was doing', (await dying)?.message === 'The conversion stopped unexpectedly. Try again');
  await converter.convertFile(f('orange.bmp'), 'jpg');
  expect('and the next request starts another', forks === 2);

  console.log('helper programs');
  engines = conversion.detectEngines();
  const video = f('long.mp4');
  execFileSync(engines.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
  const ffmpegRuns = () => spawnSync('pgrep', ['-f', `ffmpeg .*${video}`]).status === 0;
  // the conversion is handed back in a box, so that awaiting start() does not wait for it
  const start = async () => {
    const result = failure(converter.convertFile(video, 'webm'));
    for (let i = 0; i < 100 && !ffmpegRuns(); i++) await sleep(100);
    expect('FFmpeg is running', ffmpegRuns());
    return { result };
  };
  const gone = async () => { for (let i = 0; i < 40 && ffmpegRuns(); i++) await sleep(100); return !ffmpegRuns(); };
  // the three ways a conversion process can end while a helper runs
  let running = await start();
  forked.kill();
  expect('a process stopped from outside takes its helpers with it', await gone());
  await running.result;
  running = await start();
  process.kill(forked.pid, 'SIGKILL');
  expect('and after a crash the app kills them', await gone());
  await running.result;
  running = await start();
  converter.stop();
  expect('stop() leaves no helper behind', await gone());
  await converter.convertFile(f('orange.bmp'), 'gif');

  const heavy = ['sharp', 'pdf-lib', 'docx', 'xlsx', '@napi-rs', 'pdfjs-dist'].filter((name) => Object.keys(require.cache).some((file) => file.includes(`node_modules${path.sep}${name}${path.sep}`)));
  expect('the main process loaded no conversion library', !heavy.length, heavy.join());

  const { pid } = forked;
  converter.stop();
  await sleep(500);
  let alive = true;
  try { process.kill(pid, 0); } catch { alive = false; }
  expect('stopping ends the process', !alive);
  finish();
}).catch((e) => { console.log(e.stack); finish(1); });

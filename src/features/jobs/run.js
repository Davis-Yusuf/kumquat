// SPDX-License-Identifier: AGPL-3.0-or-later
// What one job does: makes sure the file and folder are there and the password (if one is needed) fits, then converts.
const fs = require('fs');

const lockError = (kind, message) => Object.assign(new Error(message), { name: 'PasswordError', kind });

const isDirectory = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// converter: { convertFile, probeLocked, checkPassword } as made by src/app/converter.js.
const createRun = (converter) => async (job, { signal, onProgress }) => {
  if (!fs.existsSync(job.path)) throw new Error('The file is no longer there');
  if (job.outDir && !isDirectory(job.outDir)) throw new Error('The folder chosen for saving is not available. Choose another one');
  const locked = await converter.probeLocked(job.path);
  if (locked === 'unsupported') throw lockError(locked, "This file's protection is not supported");
  if (locked === 'engine') throw lockError(locked, 'This file is protected, and the tool that opens protected files is not installed');
  if (locked === 'needed') {
    if (!job.password) throw lockError('needed', 'This file is protected. Type its password');
    if (!(await converter.checkPassword(job.path, job.password))) throw lockError('wrong', 'That password is not correct');
  }
  return converter.convertFile(job.path, job.to, { signal, onProgress, outDir: job.outDir || undefined, password: job.password || undefined });
};

module.exports = { createRun };

// SPDX-License-Identifier: AGPL-3.0-or-later
// File helpers: temp paths that clean up after themselves and text decoding.
const fs = require('fs');
const os = require('os');
const path = require('path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const tempPath = (ext, root = os.tmpdir()) => path.join(root, `kumquat-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);

// Runs fn(file) with a fresh temp file path and deletes the file afterwards, whether or not fn created it or threw.
async function withTempFile(ext, fn) {
  const file = tempPath(ext);
  try { return await fn(file); } finally { fs.rmSync(file, { force: true }); }
}

// Runs fn(dir) with a fresh empty private folder in `root` (the system temp folder unless given) and deletes it afterwards.
async function withTempDir(fn, root) {
  if (root) fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = tempPath('d', root);
  fs.mkdirSync(dir, { mode: 0o700 });
  try { return await fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Text file -> string: handles UTF-8/UTF-16 BOMs, and falls back to Windows-1252 for legacy files.
function readText(file) {
  const b = fs.readFileSync(file);
  if (b[0] === 0xff && b[1] === 0xfe) return b.slice(2).toString('utf16le');
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.slice(2)).swap16().toString('utf16le');
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.slice(3).toString('utf8');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

module.exports = { sleep, withTempFile, withTempDir, readText };

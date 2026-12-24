// SPDX-License-Identifier: AGPL-3.0-or-later
// Choosing and cleaning up the files a conversion writes.
const fs = require('fs');
const path = require('path');
const { currentContext } = require('./context');

// Names chosen by conversions that are still running. Two conversions that start together find neither file on disk yet, so
// without this they pick the same name and the second overwrites the first.
const reserved = new Set();
const key = (p) => path.resolve(p);

// Whether anything is there, a link that points nowhere included: writing to one would write to wherever it points.
const onDisk = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };

// dir/base.ext, or dir/base (1).ext if that exists or another conversion has chosen it. Never overwrites. Inside a conversion
// the path is noted in its context and held until the conversion lets it go (releaseOutputs).
function uniquePath(dir, base, ext) {
  const dot = ext ? '.' + ext : '';
  const taken = (p) => onDisk(p) || reserved.has(key(p));
  let candidate = path.join(dir, base + dot);
  for (let n = 1; taken(candidate); n++) candidate = path.join(dir, `${base} (${n})${dot}`);
  const ctx = currentContext();
  if (ctx) { ctx.outputs.push(candidate); reserved.add(key(candidate)); }
  return candidate;
}

function releaseOutputs(paths) {
  for (const p of paths) reserved.delete(key(p));
}

// Engines that run another program check afterwards that it really wrote the file.
function assertProduced(out, who) {
  if (!fs.existsSync(out)) throw new Error(`${who} produced no output`);
}

// Delete paths a conversion chose but did not finish (files or folders).
function removeOutputs(paths) {
  for (const p of paths) { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* best effort */ } }
  releaseOutputs(paths);
}

module.exports = { uniquePath, assertProduced, removeOutputs, releaseOutputs };

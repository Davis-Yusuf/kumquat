// SPDX-License-Identifier: AGPL-3.0-or-later
// Temp folders for the suites, removed by finish() or when the process exits.
const fs = require('fs');
const os = require('os');
const path = require('path');

const made = [];
let hooked = false;

function dir(prefix) {
  if (!hooked) { hooked = true; process.on('exit', cleanup); }
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `kumquat-test-${prefix}-`));
  made.push(d);
  return d;
}

function cleanup() {
  for (const d of made.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { console.log(`  warning: could not remove ${d} (${e.code})`); }
  }
}

module.exports = { dir, cleanup };

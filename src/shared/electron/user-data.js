// SPDX-License-Identifier: AGPL-3.0-or-later
// Files in Kumquat's user-data folder (~/.config/kumquat): settings.json, debug.log.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const userDataFile = (name) => path.join(app.getPath('userData'), name);

// A small JSON settings file. A missing or damaged file reads as empty, and a failed write is not worth stopping for.
function createSettings(file) {
  let data = {};
  try { const read = JSON.parse(fs.readFileSync(file, 'utf8')); if (read && typeof read === 'object') data = read; } catch { /* first start */ }
  return {
    get: () => ({ ...data }),
    set(patch) {
      data = { ...data, ...patch };
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); } catch { /* kept for this run */ }
    },
  };
}

module.exports = { userDataFile, createSettings };

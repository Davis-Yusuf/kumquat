// SPDX-License-Identifier: AGPL-3.0-or-later
// Finding an installed program.
const fs = require('fs');
const path = require('path');
const { vendorRoots, enginesRoot } = require('./paths');

// The first match for `name` (a file name with its extension) on PATH, or null. Reads the folders itself: starting where.exe costs
// seconds on a PC that has not run it yet, and start-up waits for this.
function where(name) {
  const dirs = (process.env.PATH || '').split(path.delimiter).map((d) => d.replace(/^"|"$/g, '')).filter(Boolean);
  const dir = dirs.find((d) => fs.existsSync(path.join(d, name)));
  return dir ? path.join(dir, name) : null;
}

// Looks in Pomelo's own folders first (vendor/ and the engines folder, which holds the LibreOffice that Pomelo unpacked), then
// the usual install spots and PATH.
function findExe(name, subdirs) {
  const roots = [...vendorRoots(), enginesRoot()];
  const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  const candidates = [
    ...roots.flatMap((r) => subdirs.map((d) => path.join(r, d, name))),
    ...pf.flatMap((p) => subdirs.map((d) => path.join(p, d, name))),
  ];
  return candidates.find((c) => fs.existsSync(c)) || where(name);
}

module.exports = { where, findExe };

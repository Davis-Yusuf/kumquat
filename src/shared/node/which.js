// SPDX-License-Identifier: AGPL-3.0-or-later
// Finding an installed program.
const fs = require('fs');
const path = require('path');
const { engineRoots } = require('./paths');

function isProgram(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch { return false; }
}

const firstIn = (dirs, names) => {
  for (const name of names) {
    const dir = dirs.find((d) => isProgram(path.join(d, name)));
    if (dir) return path.join(dir, name);
  }
  return null;
};

// The first program called `name` on PATH, or null. Relative PATH entries are ignored: they would search the current folder.
const where = (name) => firstIn((process.env.PATH || '').split(path.delimiter).filter((d) => path.isAbsolute(d)), [name]);

// The shipped copy in engines/bin first, then PATH, then `extraDirs`. `names` lists the spellings to try, best first.
const findProgram = (names, extraDirs = []) => firstIn(engineRoots().map((r) => path.join(r, 'bin')), names)
  || names.map(where).find(Boolean)
  || firstIn(extraDirs, names);

module.exports = { where, findProgram, isProgram };

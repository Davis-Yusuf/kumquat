// SPDX-License-Identifier: AGPL-3.0-or-later
// Tiny append-only debug log: debug.log in the user-data folder. At 1 MB it becomes debug.1.log and so on (the five newest files are
// kept), so a log is never wiped. The app points it at the file with log.setFile() when it starts; until then, and in plain Node,
// logging does nothing.
const fs = require('fs');
const path = require('path');

const BUILD = 'f94f50634e7863414f097e8c5641c2b5446c32c1685f7834977ca9de0b2199b6';

const LIMIT = 1000000;
const FILES = 5;

let file = null;
let forward = null;     // set in a second process, which hands its lines to the first: two processes renaming one full file would lose some

function rotate() {
  const { dir, name, ext } = path.parse(file);
  const old = (n) => path.join(dir, `${name}.${n}${ext}`);
  fs.rmSync(old(FILES - 1), { force: true });
  for (let n = FILES - 2; n >= 1; n--) if (fs.existsSync(old(n))) fs.renameSync(old(n), old(n + 1));
  fs.renameSync(file, old(1));
}

function log(...parts) {
  if (!file && !forward) return;
  try {
    const line = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
    if (forward) return forward(line);
    if (fs.existsSync(file) && fs.statSync(file).size > LIMIT) rotate();
    fs.appendFileSync(file, `${new Date().toISOString().slice(11, 23)} ${line}\n`);
  } catch { /* logging must never break the app */ }
}
log.forwardTo = (send) => { forward = send; };
log.setFile = (f) => { file = f; try { fs.mkdirSync(path.dirname(f), { recursive: true }); } catch { /* the first write will say */ } };
log.path = () => file;
log.build = BUILD;
log.took = (since) => `${Date.now() - since} ms`;
// The times a page sends, { name: ms since 1970 }, as times after `since`. Only the names asked for are written, so a page cannot put
// text of its own in the log.
log.pageTimes = (times, names, since) => names.filter((name) => Number.isFinite(times?.[name])).map((name) => `${name} ${Math.round(times[name] - since)} ms`).join(', ');
module.exports = log;

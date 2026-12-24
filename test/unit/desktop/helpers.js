// SPDX-License-Identifier: AGPL-3.0-or-later
// Test helpers: an isolated environment and a reader for Desktop Entry values and Exec lines.
const fs = require('fs');
const os = require('os');
const path = require('path');

// Temporary XDG_DATA_HOME and HOME, PATH emptied (so no real kbuildsycoca runs). Restored by t.after.
function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kumquat-desktop-'));
  const saved = { XDG_DATA_HOME: process.env.XDG_DATA_HOME, HOME: process.env.HOME, PATH: process.env.PATH, XDG_DATA_DIRS: process.env.XDG_DATA_DIRS };
  const data = path.join(root, 'data');
  process.env.XDG_DATA_HOME = data;
  process.env.HOME = path.join(root, 'home');
  process.env.PATH = '';
  process.env.XDG_DATA_DIRS = path.join(root, 'system');      // not the machine's own, where a package may have put menus
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, data };
}

// Undo the string escapes of a Desktop Entry value.
function unescapeValue(v) {
  let out = '';
  for (let i = 0; i < v.length; i++) {
    if (v[i] !== '\\') { out += v[i]; continue; }
    const n = v[++i];
    out += { s: ' ', n: '\n', t: '\t', r: '\r', '\\': '\\' }[n] ?? n;
  }
  return out;
}

// Split an Exec value (already unescaped) into arguments the way the spec describes.
// Returns the argument list; a field code such as %F comes back as its own argument.
function parseExec(exec) {
  const args = [];
  let cur = null;
  let quoted = false;
  for (let i = 0; i < exec.length; i++) {
    const c = exec[i];
    if (quoted) {
      if (c === '"') { quoted = false; continue; }
      if (c === '\\') { cur += exec[++i]; continue; }
      if (c === '%' && exec[i + 1] === '%') { cur += '%'; i++; continue; }
      cur += c;
      continue;
    }
    if (c === ' ') { if (cur !== null) args.push(cur); cur = null; continue; }
    if (c === '"') { quoted = true; cur = cur ?? ''; continue; }
    if (c === '%' && exec[i + 1] === '%') { cur = (cur ?? '') + '%'; i++; continue; }
    cur = (cur ?? '') + c;
  }
  if (quoted) throw new Error(`unterminated quote in Exec: ${exec}`);
  if (cur !== null) args.push(cur);
  return args;
}

// Parse a desktop file into { section name: { key: raw value } }; keeps one value per key.
function parseFile(text) {
  const sections = {};
  let current = null;
  for (const line of text.split('\n')) {
    if (!line) continue;
    const m = /^\[(.+)]$/.exec(line);
    if (m) { current = sections[m[1]] = {}; continue; }
    const eq = line.indexOf('=');
    current[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return sections;
}

module.exports = { sandbox, unescapeValue, parseExec, parseFile };

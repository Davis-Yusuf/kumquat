// SPDX-License-Identifier: AGPL-3.0-or-later
// The environment helper programs get. In the AppImage, AppRun puts folders of the mounted image on PATH, LD_LIBRARY_PATH,
// XDG_DATA_DIRS and GSETTINGS_SCHEMA_DIR: system programs (soffice, python, flatpak, xdg-open) must not load anything from there.
const path = require('path');

// A copy of `env` without the entries inside $APPDIR. Everything else, the user's own entries included, stays.
function cleanEnv(env = process.env) {
  const clean = { ...env };
  if (!env.APPDIR || !path.isAbsolute(env.APPDIR)) return clean;
  const appDir = path.resolve(env.APPDIR);
  if (appDir === '/') return clean;
  const inside = (entry) => entry === appDir || entry.startsWith(`${appDir}/`);
  for (const [name, value] of Object.entries(env)) {
    const entries = String(value).split(':');
    if (!entries.some(inside)) continue;
    const kept = entries.filter((e) => !inside(e)).join(':');
    if (kept) clean[name] = kept;
    else delete clean[name];
  }
  return clean;
}

// extra: variables to add; one set to undefined is left out of the child's environment.
const helperEnv = (extra) => ({ ...cleanEnv(), ...extra });

module.exports = { cleanEnv, helperEnv };

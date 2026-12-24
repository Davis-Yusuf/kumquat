// SPDX-License-Identifier: AGPL-3.0-or-later
// Where Kumquat's own files live: the app root, the Python scripts, the helper programs it ships and the user's cache folder.
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const APP_ROOT = path.join(__dirname, '..', '..', '..');

// The packaged app is an asar archive, which only Node and Electron can read. What another program opens (the helper programs, the
// Python scripts) is unpacked next to it. (A path that is already unpacked is left alone.)
const bundled = (p) => p.replace(/app\.asar(?!\.unpacked)/, 'app.asar.unpacked');
const inApp = (...parts) => bundled(path.join(APP_ROOT, ...parts));
const scriptPath = (name) => inApp('python', name);

// The shipped helpers: <resources>/engines in the packaged app, vendor/engines when run from source.
const engineRoots = () => [process.resourcesPath && path.join(process.resourcesPath, 'engines'), inApp('vendor', 'engines')].filter(Boolean);

const cacheDir = () => {
  const xdg = process.env.XDG_CACHE_HOME;
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), '.cache'), 'kumquat');
};

// The private LibreOffice profile in slot 1 to 3, as the file URL that soffice's -env:UserInstallation takes.
const profileUrl = (slot, root = cacheDir()) => pathToFileURL(path.join(root, `lo-profile-${slot}`)).href;

module.exports = { APP_ROOT, bundled, inApp, scriptPath, engineRoots, cacheDir, profileUrl };

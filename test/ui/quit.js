// SPDX-License-Identifier: AGPL-3.0-or-later
// Closes the real app during a real conversion and agrees to the question. The partial file must be gone afterwards:
//   xvfb-run -a npx electron --no-sandbox test/ui/quit.js
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, dialog, BrowserWindow } = require('electron');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kumquat-quit-'));
const video = path.join(tmp, 'long.mp4');
execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=200:s=1280x720', '-c:v', 'mpeg4', video]);
app.commandLine.appendSwitch('user-data-dir', path.join(tmp, 'profile'));
app.setPath('userData', path.join(tmp, 'profile'));
process.argv.push('--to=webm', video);

let asked = 0;
let partial = false;
dialog.showMessageBox = async () => { asked++; return { response: 1 }; };
require('../../src/app/main');

const timer = setInterval(() => {
  if (!fs.existsSync(path.join(tmp, 'long.webm'))) return;
  clearInterval(timer);
  partial = true;
  BrowserWindow.getAllWindows()[0].close();
}, 100);
setTimeout(() => app.exit(1), 60000).unref();

app.on('will-quit', () => {
  try {
    assert.ok(partial);
    assert.strictEqual(asked, 1);
    assert.ok(!fs.existsSync(path.join(tmp, 'long.webm')), 'the partial file is still there');
    console.log('quit check passed');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

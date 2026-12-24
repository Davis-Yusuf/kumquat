// SPDX-License-Identifier: AGPL-3.0-or-later
// Nothing leaves the machine: the window and --headless run under strace, with a document that asks for things from the internet,
// and no process of theirs may open a connection or send a packet (DNS included) to anything but this machine. Needs strace.
//   xvfb-run -a electron --no-sandbox test/integration/conversion/offline.test.js
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { expect } = require('../../support/expect');
const finish = require('../../support/finish');
const tmp = require('../../support/tmp');

const ROOT = path.join(__dirname, '..', '..', '..');
const WINDOW_SECONDS = 30;

const HTML = `<!DOCTYPE html><html><head><link rel="preconnect" href="https://preconnect.example.com">
<link rel="dns-prefetch" href="//prefetch.example.org"><link rel="stylesheet" href="http://css.example.net/a.css"></head><body>
<h1>Offline</h1><img src="http://img.example.com/x.png"><img src=http://bare.example.com/y.png><img src="https://93.184.216.34/y.png">
<iframe src="http://frame.example.com/"></iframe></body></html>
`;

// strace's lines for an internet address that is not this machine's own
const outside = (log) => log.split('\n').filter((l) => /sin6?_port=/.test(l) && !/inet_addr\("127\.|"::1"/.test(l));

app.whenReady().then(async () => {
  const dir = tmp.dir('offline');
  const f = (n) => path.join(dir, n);
  fs.writeFileSync(f('page.html'), HTML);
  fs.writeFileSync(f('note.md'), '# Title\n\n![remote](http://md.example.com/a.png)\n');
  // Without a proxy in the environment, so that an attempt shows as what it is.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(https?|all|no)_proxy$/i.test(name)));
  Object.assign(env, { XDG_CACHE_HOME: f('cache'), XDG_CONFIG_HOME: f('config'), XDG_DATA_HOME: f('data') });

  // seconds: stop it after this long (the window stays open); otherwise it ends by itself
  const traced = (name, args, seconds) => new Promise((resolve) => {
    const log = f(`${name}.strace`);
    const child = spawn('strace', ['-f', '-e', 'trace=connect,sendto,sendmsg,sendmmsg', '-o', log, process.execPath, '--no-sandbox', ROOT, ...args], { env, detached: true });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.resume();
    const stop = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }, (seconds || 180) * 1000);
    child.on('error', (e) => resolve({ error: e.message, log: '', out }));
    child.on('close', (code, signal) => { clearTimeout(stop); resolve({ code, signal, out, log: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' }); });
  });
  const check = (name, run) => {
    expect(`${name}: traced`, run.log.includes('connect('), run.error || `${run.log.length} bytes of trace`);
    const lines = outside(run.log);
    expect(`${name}: nothing reaches beyond this machine`, !lines.length, `${lines.length}: ${lines.slice(0, 3).join(' | ')}`);
  };

  const window = await traced('window', [f('page.html')], WINDOW_SECONDS);
  expect('the window stays open until stopped', window.signal === 'SIGKILL', `${window.code}`);
  check('window', window);
  for (const to of ['pdf', 'docx', 'epub']) {
    fs.mkdirSync(f(to));
    const run = await traced(to, ['--headless', `--to=${to}`, `--out-dir=${f(to)}`, f('page.html'), f('note.md')]);
    expect(`--headless --to=${to} writes both`, run.code === 0 && run.out.split('\n').filter((l) => l.endsWith(`.${to}`)).length === 2, run.out);
    check(`--headless --to=${to}`, run);
  }
  finish();
});

// SPDX-License-Identifier: AGPL-3.0-or-later
// The output folder: one that cannot be written to is refused in plain words, before any engine runs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { convertFile } = require('../../../src/features/conversion/routing/run-plan');
const { htmlToDocx } = require('../../../src/features/conversion/lib/html');

test('an output folder without write permission is refused and named', { skip: process.getuid() === 0 && 'root may write anywhere' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kq-ro-'));
  t.after(() => { fs.chmodSync(dir, 0o700); fs.rmSync(dir, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(dir, 'a.srt'), '1\n00:00:01,000 --> 00:00:02,000\nhi\n');
  fs.chmodSync(dir, 0o500);
  await assert.rejects(convertFile(path.join(dir, 'a.srt'), 'vtt'), (e) => e.name === 'FolderError' && e.code === 'EACCES' && e.message.includes(`"${dir}"`));
});

test('the built-in DOCX writer fetches no image', async (t) => {
  const http = require('http');
  let requests = 0;
  const server = http.createServer((_q, r) => { requests++; r.end(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `127.0.0.1:${server.address().port}/a.png`;
  await htmlToDocx(`<p>x</p><img src="http://${url}"><img src=http://${url}><img alt="a" src=' //${url}'><img src="//${url}">`);
  assert.equal(requests, 0);
});

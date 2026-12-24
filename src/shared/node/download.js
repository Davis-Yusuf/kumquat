// SPDX-License-Identifier: AGPL-3.0-or-later
// Downloading a file that is only kept if it is the one expected: https, every redirect hop checked, and its size and SHA-256
// verified. The updater and the engine installs both use it.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Where GitHub serves release files from: github.com and the storage hosts it sends downloads on to.
function githubUrl(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && (u.host === 'github.com' || u.host.endsWith('.githubusercontent.com'));
}

// Resolves with the path of the verified file, dir\name. dir is emptied first and removed again if anything goes wrong, so give it a
// folder of its own. allowed(url) says whether an address may be asked. onProgress({ received, total, fraction }).
async function download({ url, sha256, size = 0, dir, name, allowed, onProgress, signal, fetchImpl = fetch }) {
  if (!allowed(url)) throw new Error('Refusing to download from an unexpected address');
  if (!/^[0-9a-f]{64}$/i.test(sha256 || '')) throw new Error('This release has no checksum to verify the download against');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const part = path.join(dir, `${name}.part`);
  const final = path.join(dir, name);
  const hash = crypto.createHash('sha256');
  let received = 0;
  let out = null;
  try {
    // GitHub sends release downloads on to its storage host: follow redirects by hand so every hop is checked before it is requested
    let res, at = url;
    for (let hops = 0; ; hops++) {
      res = await fetchImpl(at, { signal, redirect: 'manual', headers: { 'User-Agent': 'Pomelo-updater' } });
      if (res.status < 300 || res.status >= 400) break;
      const next = res.headers.get('location') && new URL(res.headers.get('location'), at).href;
      if (!next || !allowed(next)) throw new Error('The download was redirected to an unexpected address');
      if (hops >= 5) throw new Error('The download was redirected too many times');
      at = next;
    }
    if (!res.ok || !res.body) throw new Error(`The download server answered ${res.status}`);
    const total = Number(res.headers.get('content-length')) || size || 0;
    // Opened only now and waited for: a file still being opened when a failure deletes the folder raises an error nobody listens to.
    out = fs.createWriteStream(part);
    await new Promise((resolve, reject) => out.once('open', resolve).once('error', reject));
    for await (const chunk of res.body) {
      hash.update(chunk);
      received += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      onProgress?.({ received, total, fraction: total ? Math.min(1, received / total) : 0 });
    }
    await new Promise((resolve, reject) => { out.end((e) => (e ? reject(e) : resolve())); });
    if (size && received !== size) throw new Error('The download is incomplete. Check your internet connection and try again');
    if (hash.digest('hex').toLowerCase() !== sha256.toLowerCase()) throw new Error('The download does not match its checksum, so it was not installed');
    fs.renameSync(part, final);
    return final;
  } catch (e) {
    out?.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
    if (e.name === 'AbortError' || signal?.aborted) { const c = new Error('Cancelled'); c.name = 'AbortError'; throw c; }
    throw e;
  }
}

module.exports = { download, githubUrl };

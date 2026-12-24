// SPDX-License-Identifier: AGPL-3.0-or-later
// Private LibreOffice profiles. Starting LibreOffice with a brand-new profile costs 8 to 10 seconds every time (it builds its
// settings first). Kumquat keeps a few profiles of its own (never the user's) and lends one to each conversion: the first use of a
// profile is slow, the rest take a few seconds. A profile can only serve one LibreOffice at a time, so concurrent conversions
// each take a free one, also across processes (the window and a --headless run).
//
// The lock is a Unix socket in Linux's abstract namespace: only one process can listen on a name, and the kernel frees it when
// that process ends, however it ends. So a crash leaves no stale lock behind.
const crypto = require('crypto');
const net = require('net');
const { CancelledError } = require('../../engine-kit/context');

const PROFILES = 3;
const RETRY_MS = 200;

// -> the listening server, or null when another holds the slot.
function lock(root, slot) {
  const id = crypto.createHash('sha256').update(root).digest('hex').slice(0, 24);
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => socket.destroy());
    server.once('error', (e) => (e.code === 'EADDRINUSE' ? resolve(null) : reject(e)));
    server.listen(`\0kumquat-lo-${process.getuid()}-${id}-${slot}`, () => resolve(server));
  });
}

// root: the folder the profiles are in. -> { slot: 1 to 3, release() }, waiting until one is free.
async function acquireProfile(root, signal) {
  for (;;) {
    for (let slot = 1; slot <= PROFILES; slot++) {
      if (signal?.aborted) throw new CancelledError();
      const server = await lock(root, slot);
      if (server) return { slot, release: () => server.close() };
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
}

module.exports = { acquireProfile };

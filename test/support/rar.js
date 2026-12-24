// SPDX-License-Identifier: AGPL-3.0-or-later
// A tiny stored (uncompressed) RAR5 archive built by hand, so the RAR reader can be tested without WinRAR. With `locked`, the
// block that says the headers are encrypted follows the signature, which is how a RAR with a hidden file list begins.
const zlib = require('zlib');

const vint = (n) => { const out = []; do { let b = n & 0x7f; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n); return Buffer.from(out); };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
function block(...fields) {                        // prefixed with its size and CRC
  const body = Buffer.concat(fields);
  const sized = Buffer.concat([vint(body.length), body]);
  return Buffer.concat([u32(zlib.crc32(sized)), sized]);
}
const SIGNATURE = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);

function rar5(name, data, { locked = false } = {}) {
  if (locked) return Buffer.concat([SIGNATURE, block(vint(4), vint(0), vint(0), vint(0), Buffer.from([15]), Buffer.alloc(16, 7)), Buffer.alloc(64, 9)]);
  const nameBytes = Buffer.from(name);
  const main = block(vint(1), vint(0), vint(0));
  const file = block(vint(2), vint(2), vint(data.length), vint(4), vint(data.length), vint(0), u32(zlib.crc32(data)), vint(0), vint(0), vint(nameBytes.length), nameBytes);
  const end = block(vint(5), vint(0), vint(0));
  return Buffer.concat([SIGNATURE, main, file, data, end]);
}

module.exports = { rar5 };

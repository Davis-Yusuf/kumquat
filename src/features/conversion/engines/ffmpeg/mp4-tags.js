// SPDX-License-Identifier: AGPL-3.0-or-later
// Adds iTunes-style tags to an M4A that FFmpeg wrote: the "----" atoms that players read ReplayGain from.
// FFmpeg writes custom tags only with +use_metadata_tags, and with that flag it cannot write a cover.
const fs = require('fs');

const atom = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const NO_FLAGS = Buffer.alloc(4);
const TEXT = Buffer.from([0, 0, 0, 1, 0, 0, 0, 0]);
const tagAtom = (name, value) => atom('----', atom('mean', NO_FLAGS, Buffer.from('com.apple.iTunes')), atom('name', NO_FLAGS, Buffer.from(name)), atom('data', TEXT, Buffer.from(value)));

// FFmpeg ends the file with moov, so the new atoms go in at the end of the ilst atom inside moov, udta and meta, the four sizes grow, and what follows them
// (the chapter list, for one) moves up. Nothing before moov moves, so no chunk offset changes. Any other layout is left alone and false is returned.
function addTags(file, tags) {
  const fd = fs.openSync(file, 'r+');
  try {
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(8);
    const find = (from, end, type) => {
      for (let at = from; at < end;) {
        fs.readSync(fd, head, 0, 8, at);
        const length = head.readUInt32BE(0);
        if (length < 8 || at + length > end) return null;
        if (head.toString('latin1', 4, 8) === type) return { at, end: at + length };
        at += length;
      }
      return null;
    };
    const moov = find(0, size, 'moov');
    const udta = moov?.end === size && find(moov.at + 8, size, 'udta');
    const meta = udta && find(udta.at + 8, udta.end, 'meta');
    const ilst = meta && find(meta.at + 12, meta.end, 'ilst');
    if (!ilst) return false;
    const added = Buffer.concat(Object.entries(tags).map(([name, value]) => tagAtom(name, value)));
    const after = Buffer.alloc(size - ilst.end);
    fs.readSync(fd, after, 0, after.length, ilst.end);
    for (const { at, end } of [moov, udta, meta, ilst]) {
      const grown = Buffer.alloc(4);
      grown.writeUInt32BE(end - at + added.length);
      fs.writeSync(fd, grown, 0, 4, at);
    }
    fs.writeSync(fd, Buffer.concat([added, after]), 0, added.length + after.length, ilst.end);
    return true;
  } finally { fs.closeSync(fd); }
}

module.exports = { addTags };

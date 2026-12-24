// SPDX-License-Identifier: AGPL-3.0-or-later
// Reading and writing zip files one part at a time, for Office and EPUB files, so memory depends on the part being worked on and not on the
// size of the file. The sizes come from the central directory as 64-bit numbers and are checked before anything is inflated: jszip reads a
// 3 GB part as -1 GB and inflates a part whose header lies about its size in full before it notices.
const fs = require('fs');
const zlib = require('zlib');
const { promisify } = require('util');

const inflateRaw = promisify(zlib.inflateRaw);
const deflateRaw = promisify(zlib.deflateRaw);

const MAX_PARTS = 100000;
const MAX_DIRECTORY = 128 * 1048576;
const CHUNK = 1048576;
const U32 = 0xffffffff;
const DOS_1980 = 0x21;

const DAMAGED = 'damaged';
const damaged = () => Object.assign(new Error('This file is damaged or cannot be read'), { code: DAMAGED });
const tooLarge = () => new Error('This file is too large to compress');
const big = (n) => { if (n > Number.MAX_SAFE_INTEGER) throw damaged(); return Number(n); };

function readAt(fd, length, position) {
  const buf = Buffer.alloc(length);
  if (fs.readSync(fd, buf, 0, length, position) < length) throw damaged();
  return buf;
}

function findDirectory(fd, fileSize) {
  const tailLength = Math.min(fileSize, 22 + 65535);
  const tail = readAt(fd, tailLength, fileSize - tailLength);
  const at = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (at < 0 || at + 22 > tail.length) throw damaged();
  let count = tail.readUInt16LE(at + 10);
  let size = tail.readUInt32LE(at + 12);
  let offset = tail.readUInt32LE(at + 16);
  if (count === 0xffff || size === U32 || offset === U32) {
    const locator = fileSize - tailLength + at - 20;
    if (locator < 0) throw damaged();
    const pointer = readAt(fd, 20, locator);
    if (pointer.readUInt32LE(0) !== 0x07064b50) throw damaged();
    const where = big(pointer.readBigUInt64LE(8));
    if (where + 56 > fileSize) throw damaged();
    const record = readAt(fd, 56, where);
    if (record.readUInt32LE(0) !== 0x06064b50) throw damaged();
    count = big(record.readBigUInt64LE(32));
    size = big(record.readBigUInt64LE(40));
    offset = big(record.readBigUInt64LE(48));
  }
  if (offset + size > fileSize) throw damaged();
  if (count > MAX_PARTS || size > MAX_DIRECTORY) throw tooLarge();
  return { count, size, offset };
}

function parseEntry(dir, pos, fileSize) {
  if (pos + 46 > dir.length || dir.readUInt32LE(pos) !== 0x02014b50) throw damaged();
  const nameLength = dir.readUInt16LE(pos + 28);
  const extraLength = dir.readUInt16LE(pos + 30);
  const commentLength = dir.readUInt16LE(pos + 32);
  const end = pos + 46 + nameLength + extraLength + commentLength;
  if (end > dir.length) throw damaged();
  const entry = {
    flags: dir.readUInt16LE(pos + 8), method: dir.readUInt16LE(pos + 10), time: dir.readUInt16LE(pos + 12), date: dir.readUInt16LE(pos + 14),
    crc: dir.readUInt32LE(pos + 16), packed: dir.readUInt32LE(pos + 20), size: dir.readUInt32LE(pos + 24), offset: dir.readUInt32LE(pos + 42),
    nameBytes: dir.subarray(pos + 46, pos + 46 + nameLength), name: dir.toString('utf8', pos + 46, pos + 46 + nameLength),
  };
  for (let x = pos + 46 + nameLength; x + 4 <= pos + 46 + nameLength + extraLength;) {
    const id = dir.readUInt16LE(x);
    const length = dir.readUInt16LE(x + 2);
    if (id === 1) {
      let v = x + 4;
      for (const field of ['size', 'packed', 'offset']) {
        if (entry[field] !== U32) continue;
        if (v + 8 > x + 4 + length) throw damaged();
        entry[field] = big(dir.readBigUInt64LE(v));
        v += 8;
      }
    }
    x += 4 + length;
  }
  if (entry.offset + 30 + entry.packed > fileSize) throw damaged();
  return { entry, end };
}

function openZip(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const { count, size: dirSize, offset } = findDirectory(fd, size);
    const dir = readAt(fd, dirSize, offset);
    const entries = [];
    for (let pos = 0, n = 0; n < count; n++) {
      const { entry, end } = parseEntry(dir, pos, size);
      entries.push(entry);
      pos = end;
    }
    return { entries, size, fd };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

const closeZip = (zip) => fs.closeSync(zip.fd);

function dataStart(zip, entry) {
  const head = readAt(zip.fd, 30, entry.offset);
  if (head.readUInt32LE(0) !== 0x04034b50) throw damaged();
  const start = entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  if (start + entry.packed > zip.size) throw damaged();
  return start;
}

// A part that inflates to more than its header says is refused without inflating the rest.
async function readPart(zip, entry, limit) {
  if (Math.max(entry.size, entry.packed) > limit) throw tooLarge();
  const packed = readAt(zip.fd, entry.packed, dataStart(zip, entry));
  let data;
  if (entry.method === 0 && entry.packed === entry.size) data = packed;
  else if (entry.method === 8) data = await inflateRaw(packed, { maxOutputLength: Math.max(1, entry.size) }).catch(() => { throw damaged(); });
  else throw damaged();
  if (data.length !== entry.size || zlib.crc32(data) !== entry.crc) throw damaged();
  return data;
}

// The packed bytes of a part, 1 MB at a time, to `write`. Used for the parts that are kept as they are, which may be gigabytes, so the
// main process gets a turn between chunks.
async function copyPacked(zip, entry, write) {
  let at = dataStart(zip, entry);
  for (let left = entry.packed; left > 0;) {
    const chunk = readAt(zip.fd, Math.min(CHUNK, left), at);
    write(chunk);
    at += chunk.length;
    left -= chunk.length;
    await new Promise(setImmediate);
  }
}

async function deflateBest(data) {
  return deflateRaw(data, { level: 9 });
}

function createWriter(file) {
  const fd = fs.openSync(file, 'wx');
  const directory = [];
  let position = 0;
  const write = (buf) => {
    for (let done = 0; done < buf.length;) done += fs.writeSync(fd, buf, done);
    position += buf.length;
  };
  const zip64Extra = (values) => {
    const extra = Buffer.alloc(4 + values.length * 8);
    extra.writeUInt16LE(1, 0);
    extra.writeUInt16LE(values.length * 8, 2);
    values.forEach((v, i) => extra.writeBigUInt64LE(BigInt(v), 4 + i * 8));
    return extra;
  };

  async function add(like, body, put) {
    const wide = body.size >= U32 || body.packed >= U32;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(wide ? 45 : 20, 4);
    local.writeUInt16LE(like.flags & 0x800, 6);
    local.writeUInt16LE(body.method, 8);
    local.writeUInt16LE(like.time, 10);
    local.writeUInt16LE(like.date || DOS_1980, 12);
    local.writeUInt32LE(body.crc, 14);
    local.writeUInt32LE(wide ? U32 : body.packed, 18);
    local.writeUInt32LE(wide ? U32 : body.size, 22);
    local.writeUInt16LE(like.nameBytes.length, 26);
    const extra = wide ? zip64Extra([body.size, body.packed]) : Buffer.alloc(0);
    local.writeUInt16LE(extra.length, 28);
    const offset = position;
    write(local); write(like.nameBytes); write(extra);
    await put(write);
    directory.push({ like, body, wide, offset });
  }

  function finish() {
    const start = position;
    for (const { like, body, wide, offset } of directory) {
      const farOffset = offset >= U32;
      const values = [];
      if (body.size >= U32) values.push(body.size);
      if (body.packed >= U32) values.push(body.packed);
      if (farOffset) values.push(offset);
      const extra = values.length ? zip64Extra(values) : Buffer.alloc(0);
      const head = Buffer.alloc(46);
      head.writeUInt32LE(0x02014b50, 0);
      head.writeUInt16LE(wide || farOffset ? 45 : 20, 4);
      head.writeUInt16LE(wide || farOffset ? 45 : 20, 6);
      head.writeUInt16LE(like.flags & 0x800, 8);
      head.writeUInt16LE(body.method, 10);
      head.writeUInt16LE(like.time, 12);
      head.writeUInt16LE(like.date || DOS_1980, 14);
      head.writeUInt32LE(body.crc, 16);
      head.writeUInt32LE(body.packed >= U32 ? U32 : body.packed, 20);
      head.writeUInt32LE(body.size >= U32 ? U32 : body.size, 24);
      head.writeUInt16LE(like.nameBytes.length, 28);
      head.writeUInt16LE(extra.length, 30);
      head.writeUInt32LE(like.name.endsWith('/') ? 0x10 : 0, 38);
      head.writeUInt32LE(farOffset ? U32 : offset, 42);
      write(head); write(like.nameBytes); write(extra);
    }
    const size = position - start;
    const count = directory.length;
    const far = start >= U32 || count >= 0xffff;
    if (far) {
      const record = Buffer.alloc(56 + 20);
      record.writeUInt32LE(0x06064b50, 0);
      record.writeBigUInt64LE(44n, 4);
      record.writeUInt16LE(45, 12);
      record.writeUInt16LE(45, 14);
      record.writeBigUInt64LE(BigInt(count), 24);
      record.writeBigUInt64LE(BigInt(count), 32);
      record.writeBigUInt64LE(BigInt(size), 40);
      record.writeBigUInt64LE(BigInt(start), 48);
      record.writeUInt32LE(0x07064b50, 56);
      record.writeBigUInt64LE(BigInt(position), 64);
      record.writeUInt32LE(1, 72);
      write(record);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(far ? 0xffff : count, 8);
    end.writeUInt16LE(far ? 0xffff : count, 10);
    end.writeUInt32LE(far ? U32 : size, 12);
    end.writeUInt32LE(far ? U32 : start, 16);
    write(end);
  }

  return { add, finish, close: () => fs.closeSync(fd) };
}

module.exports = { DAMAGED, openZip, closeZip, readPart, copyPacked, deflateBest, createWriter };

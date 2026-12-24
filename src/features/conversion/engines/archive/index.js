// SPDX-License-Identifier: AGPL-3.0-or-later
// Archives: ZIP, 7Z, TAR, GZIP (tar.gz, or a single gzipped file) and RAR (input only), plus folders.
//   - 7-Zip (7zz, 7z or 7za) reads and writes zip / 7z / tar, and reads RAR 3 and 5.
//   - tar.gz is a tar made by 7-Zip, gzipped here with zlib.
//   - Writing RAR needs WinRAR's closed-source compressor, so RAR is input only. RAR with a password is refused.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { currentContext, PasswordError } = require('../../engine-kit/context');
const { sevenZip: runSevenZip } = require('../../engine-kit/seven-zip');
const { scaled } = require('../../engine-kit/progress');
const { uniquePath } = require('../../engine-kit/outputs');
const { withTempDir, withTempFile } = require('#shared/node/fs');
const { findProgram } = require('#shared/node/which');

const FROM = new Set(['zip', '7z', 'tar', 'gz', 'rar']);
const TO = new Set(['zip', '7z', 'tar', 'gz']);
const MAX_ENTRIES = 100000;
const SPARE = 1024 ** 3;                 // left free on the disk, so unpacking never fills it
const LISTING_BUFFER = 128 * 1024 ** 2;  // 7-Zip's listing takes 300 to 700 bytes an entry, so this holds MAX_ENTRIES of them

const room = () => { const s = fs.statfsSync(os.tmpdir()); return s.bavail * s.bsize - SPARE; };
const TOO_BIG = 'This archive would unpack to more than the free space on this computer';

// A name or a link target that starts at the root, or climbs with "..", would land outside the folder it is unpacked to. A
// backslash is an ordinary character in a Linux file name, and 7-Zip keeps it as one.
const escapes = (name) => name.startsWith('/') || name.split('/').includes('..');
const ESCAPES = 'This archive has a file that would be written outside its folder, so it was not extracted';
// A small archive can unpack to millions of files or terabytes, so the listing is checked before anything is written.
function assertFits(entries, bytes, outside) {
  if (outside) throw new Error(ESCAPES);
  if (entries > MAX_ENTRIES) throw new Error(`This archive holds more than ${MAX_ENTRIES.toLocaleString('en-GB')} files, too many to unpack`);
  if (bytes > room()) throw new Error(TOO_BIG);
}

// The listing is counted line by line as it arrives. A listing that outgrows LISTING_BUFFER fails the run, and by then it has
// counted more entries than may be unpacked, so the refusal says that instead of the program's last line.
async function assertListingFits(list, count) {
  try { await list(); } catch (e) { const [entries, bytes, outside] = count(); if (!outside && entries <= MAX_ENTRIES && bytes <= room()) throw e; }
  assertFits(...count());
}

// Whether an entry lies under one that is a link: unpacking it could write through the link to anywhere.
function throughLink(names, links) {
  if (!links.size) return false;
  return names.some((name) => {
    for (let at = name.indexOf('/'); at > 0; at = name.indexOf('/', at + 1)) if (links.has(name.slice(0, at))) return true;
    return false;
  });
}

// 7-Zip's technical listing: an archive block, a line of dashes, then one "Path = " block per entry with its "Size = ", for a tar or
// RAR link its "Symbolic Link = " or "Hard Link = ", and for a zip or 7z link only the "l" of its Unix mode.
function checkListing(engines, file, onEncrypted) {
  let listed = false, entries = 0, bytes = 0, outside = false;
  const names = [];
  const links = new Set();
  const onLine = (line) => {
    if (/^-{10,}$/.test(line)) listed = true;
    if (!listed) return;
    if (line.startsWith('Path = ')) {
      const name = line.slice(7).replace(/^(\.\/)+/, '');
      entries++;
      outside ||= escapes(name);
      if (names.length <= MAX_ENTRIES) names.push(name);
    } else if (line.startsWith('Size = ')) bytes += Number(line.slice(7)) || 0;
    else if (/^(Symbolic|Hard) Link = ./.test(line)) {
      outside ||= escapes(line.slice(line.indexOf('=') + 2));
      if (line.startsWith('Symbolic')) links.add(names.at(-1));
    } else if (/^(Attributes|Mode) = (\S* )?l[-rwxsStT]{9}/.test(line)) links.add(names.at(-1));
    else if (line === 'Encrypted = +') onEncrypted?.();
  };
  const list = () => sevenZip(engines, ['l', '-slt', '-spd', '--', file], { password: currentContext()?.password, onLine, maxBuffer: LISTING_BUFFER });
  return assertListingFits(list, () => [entries, bytes, outside || throughLink(names, links)]);
}

// A gzip stream has no listing, so it is stopped as soon as it outgrows the free space.
function budget() {
  let left = room();
  return new Transform({ transform(chunk, _encoding, done) { left -= chunk.length; done(left < 0 ? new Error(TOO_BIG) : null, chunk); } });
}

const detect = () => findProgram(['7zz', '7z', '7za']);

const sevenZip = (engines, args, opts) => runSevenZip(engines.sevenZip, args, opts);

// A read stream that reports how much of the file has been read (for the steps zlib does itself).
function watched(file, report) {
  const size = fs.statSync(file).size || 1;
  const stream = fs.createReadStream(file);
  if (report) stream.on('data', () => report(Math.min(1, stream.bytesRead / size)));
  return stream;
}

// Is this .gz a tar archive (tar.gz / tgz) rather than one compressed file?
async function gzIsTar(src) {
  if (/\.(tar\.gz|tgz)$/i.test(src)) return true;
  const head = await new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    const gunzip = zlib.createGunzip();
    const done = () => resolve(Buffer.concat(chunks));
    gunzip.on('data', (d) => { chunks.push(d); size += d.length; if (size >= 512) { gunzip.destroy(); done(); } });
    gunzip.on('error', done);
    gunzip.on('end', done);
    fs.createReadStream(src, { end: 65535 }).pipe(gunzip);
  });
  return head.length >= 262 && head.toString('latin1', 257, 262) === 'ustar';
}

// An archive must never write outside the folder it is extracted to ("zip slip"): check what actually landed on disk.
function assertContained(root) {
  const base = fs.realpathSync(root);
  const inside = (p) => p === base || p.startsWith(base + path.sep);
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        let target;
        try { target = fs.realpathSync(full); } catch { target = null; }
        if (!target || !inside(target)) throw new Error('The archive contains a link that points outside itself, so it was not extracted');
      } else if (entry.isDirectory()) walk(full);
    }
  };
  walk(base);
}

// RAR with a password (on the files, or on the list of them too) is not opened.
async function extractRar(src, dest, engines, report) {
  let encrypted = false;
  const unsupported = (e) => { throw e instanceof PasswordError || encrypted ? new PasswordError('unsupported') : e; };
  await checkListing(engines, src, () => { encrypted = true; }).catch(unsupported);
  if (encrypted) throw new PasswordError('unsupported');
  await sevenZip(engines, ['x', `-o${dest}`, '--', src], { report }).catch(unsupported);
}

async function extract(src, from, dest, engines, report) {
  if (from === 'rar') await extractRar(src, dest, engines, report);
  else if (from === 'gz' && !(await gzIsTar(src))) {
    const stripped = path.basename(src).replace(/\.gz$/i, '');
    const name = ['', '.', '..'].includes(stripped) ? 'file' : stripped;
    await pipeline(watched(src, report), zlib.createGunzip(), budget(), fs.createWriteStream(path.join(dest, name)));
  } else if (from === 'gz') {
    await withTempFile('tar', async (tar) => {
      await pipeline(watched(src, scaled(report, 0, 0.5)), zlib.createGunzip(), budget(), fs.createWriteStream(tar));
      await checkListing(engines, tar);
      await sevenZip(engines, ['x', `-o${dest}`, '--', tar], { report: scaled(report, 0.5, 0.5) });
    });
  } else {
    await checkListing(engines, src);
    await sevenZip(engines, ['x', `-o${dest}`, '--', src], { report, password: currentContext()?.password });   // zip, 7z, tar
  }
  assertContained(dest);
}

// Names that a command line could mistake for an option ("-x") or a 7-Zip list file ("@x").
const safeName = (n) => (/^[-@]/.test(n) ? './' + n : n);

// Symbolic links are stored as links, so nothing outside the folder is read, and * or ? in a name is not a wildcard.
const AS_NAMED = ['-snl', '-spd'];

// Put `names` (relative to cwd) into the archive `out`.
async function archive(names, to, out, cwd, engines, report) {
  const list = names.map(safeName);
  if (to === 'gz') {                                                         // tar.gz
    await withTempFile('tar', async (tar) => {
      await sevenZip(engines, ['a', '-ttar', ...AS_NAMED, tar, ...list], { cwd, report: scaled(report, 0, 0.5) });
      await pipeline(watched(tar, scaled(report, 0.5, 0.5)), zlib.createGzip({ level: 9 }), fs.createWriteStream(out));
    });
    return;
  }
  await sevenZip(engines, ['a', `-t${to}`, ...AS_NAMED, ...(to === 'tar' ? [] : ['-mx=5']), out, ...list], { cwd, report });
}

async function pack(dir, to, outDir, base, engines, report) {
  const entries = fs.readdirSync(dir);
  if (!entries.length) throw new Error('The archive is empty');
  if (to === 'gz' && entries.length === 1 && fs.lstatSync(path.join(dir, entries[0])).isFile()) {
    const out = uniquePath(outDir, entries[0], 'gz');                       // report.txt -> report.txt.gz
    await pipeline(watched(path.join(dir, entries[0]), report), zlib.createGzip({ level: 9 }), fs.createWriteStream(out));
    return out;
  }
  const out = uniquePath(outDir, base, to === 'gz' ? 'tar.gz' : to);
  await archive(entries.length > 150 ? ['.'] : entries, to, out, dir, engines, report);
  return out;
}

// A folder -> zip / 7z / tar / tar.gz, stored next to the folder.
async function packFolder(src, to, outDir, base, engines, report) {
  const out = uniquePath(outDir, base, to === 'gz' ? 'tar.gz' : to);
  await archive([path.basename(src)], to, out, path.dirname(src), engines, report);
  return out;
}

// An archive -> a folder next to it. If everything sits inside one top-level folder, that folder is used
// directly (photos.zip containing photos/ gives photos/, not photos/photos/).
async function extractToFolder(src, from, outDir, base, engines, report) {
  return withTempDir(async (work) => {
    await extract(src, from, work, engines, scaled(report, 0, 0.9));
    const entries = fs.readdirSync(work);
    if (!entries.length) throw new Error('The archive is empty');
    const single = entries.length === 1 && fs.lstatSync(path.join(work, entries[0])).isDirectory();
    const out = uniquePath(outDir, single ? entries[0] : base, '');
    if (single) fs.cpSync(path.join(work, entries[0]), out, { recursive: true, verbatimSymlinks: true });        // links stay relative
    else {
      // The temporary folder is private, and copying it would pass that on: the new folder keeps the mode it was made with.
      fs.mkdirSync(out);
      const { mode } = fs.statSync(out);
      fs.cpSync(work, out, { recursive: true, verbatimSymlinks: true });
      fs.chmodSync(out, mode & 0o7777);
    }
    return out;
  });
}

module.exports = {
  name: 'archive',
  detect: () => ({ sevenZip: detect() }),
  supports: (from, to, engines) => !!engines.sevenZip && from !== to
    && ((FROM.has(from) && (TO.has(to) || to === 'folder')) || (from === 'folder' && TO.has(to))),
  async run({ src, from, to, dir, base, engines, onProgress }) {
    if (to === 'folder') return [await extractToFolder(src, from, dir, base, engines, onProgress)];
    if (from === 'folder') return [await packFolder(src, to, dir, base, engines, onProgress)];
    return withTempDir(async (work) => {
      await extract(src, from, work, engines, scaled(onProgress, 0, 0.5));       // unpacking is the first half,
      return [await pack(work, to, dir, base, engines, scaled(onProgress, 0.5, 0.5))];   // packing the second
    });
  },
};

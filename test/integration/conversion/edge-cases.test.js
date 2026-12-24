// SPDX-License-Identifier: AGPL-3.0-or-later
// Edge cases that real files hit: odd names, local and remote images, broken input, parallel jobs.
//   xvfb-run -a electron --no-sandbox test/integration/conversion/edge-cases.test.js
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const http = require('http');
const sharp = require('sharp');
const convert = require('../../../src/features/conversion');
const pdf = require('../../../src/features/conversion/lib/pdfjs');
const { execFileSync, spawnSync } = require('child_process');
const { Queue } = require('../../../src/features/jobs/queue');
const { createRun } = require('../../../src/features/jobs/run');
const { rar5 } = require('../../support/rar');

app.on('window-all-closed', () => {});
const { expect, failed } = require('../../support/expect');
const finish = require('../../support/finish');
const tmp = require('../../support/tmp');
const within = (ms, promise) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(`still running after ${ms / 1000}s`)), ms))]);
const ORANGE = (r, g, b) => r > 220 && g > 100 && g < 180 && b < 80;

// does any rendered page of this PDF contain the orange test picture?
async function pdfHasOrange(file) {
  const [png] = await pdf.renderPages(file, 'png', 60);
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += info.channels) if (ORANGE(data[i], data[i + 1], data[i + 2])) return true;
  return false;
}

app.whenReady().then(async () => {
  convert.detectEngines();
  const dir = tmp.dir('edge');
  const f = (n) => path.join(dir, n);
  const { Document, Packer, Paragraph } = require('docx');
  const png = await sharp({ create: { width: 160, height: 100, channels: 3, background: { r: 255, g: 138, b: 31 } } }).png().toBuffer();

  console.log('names with accents, CJK, spaces and brackets');
  const odd = 'résumé 日本語 (1) [draft] #2.docx';
  fs.writeFileSync(f(odd), await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('Kumquat handles odd names')] }] })));
  for (const to of ['pdf', 'txt', 'md', 'html']) {
    try { const [out] = await within(60000, convert.convertFile(f(odd), to)); expect(`docx -> ${to}: ${path.basename(out)}`, fs.statSync(out).size > 0); }
    catch (e) { expect(`docx -> ${to}`, false, e.message); }
  }
  const folder = f('Ünï cødé 日本 folder');
  fs.mkdirSync(path.join(folder, 'sub dir'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'sub dir', 'файл.txt'), 'hello');
  for (const to of ['zip', '7z', 'tar']) {
    try { const [out] = await within(60000, convert.convertFile(folder, to)); expect(`folder -> ${to}: ${path.basename(out)}`, fs.statSync(out).size > 0); }
    catch (e) { expect(`folder -> ${to}`, false, e.message); }
  }

  console.log('local images next to a Markdown / HTML file');
  fs.writeFileSync(f('orange.png'), png);
  fs.writeFileSync(f('with image.md'), '# Title\n\n![orange](orange.png)\n');
  fs.writeFileSync(f('with image.html'), '<html><body><h1>T</h1><img src="orange.png"></body></html>');
  for (const name of ['with image.md', 'with image.html']) {
    try { const [out] = await within(60000, convert.convertFile(f(name), 'pdf')); expect(`${name} -> pdf shows the picture`, await pdfHasOrange(out)); }
    catch (e) { expect(`${name} -> pdf`, false, e.message); }
  }

  console.log('pictures to PDF show the colours stored in the file, whatever the file type');
  {
    const W = 200, H = 100;
    const px = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++) px.set(i % W < W / 2 ? [255, 138, 31, 255] : [30, 90, 200, 128], i * 4);
    const rgba = () => sharp(px, { raw: { width: W, height: H, channels: 4 } });
    const rgb = () => rgba().removeAlpha();
    const pictures = {
      'baseline.jpg': rgb().jpeg({ quality: 95 }),
      'progressive.jpg': rgb().jpeg({ quality: 95, progressive: true }),
      'grey.jpg': rgb().greyscale().jpeg({ quality: 95 }),
      'cmyk.jpg': rgb().toColourspace('cmyk').jpeg({ quality: 95 }),
      'rotated.jpg': rgb().jpeg({ quality: 95 }).withMetadata({ orientation: 6 }),
      'srgb-profile.jpg': rgb().withIccProfile('srgb').jpeg({ quality: 95 }),
      'wide-gamut.jpg': rgb().withIccProfile('p3').jpeg({ quality: 95 }),
      'alpha.png': rgba().png(),
      'sixteen-bit.png': rgb().toColourspace('rgb16').png(),
      'first-frame.gif': rgb().gif(),
      'alpha.webp': rgba().webp({ quality: 95 }),
    };
    const colourAt = async (data, info, x) => { const i = (Math.floor(info.height / 2) * info.width + Math.floor(info.width * x)) * info.channels; return [data[i], data[i + 1], data[i + 2]]; };
    for (const [name, make] of Object.entries(pictures)) {
      try {
        await make.toFile(f(name));
        const [out] = await within(60000, convert.convertFile(f(name), 'pdf'));
        const shown = await sharp((await pdf.renderPages(out, 'png', 72))[0]).raw().toBuffer({ resolveWithObject: true });
        const stored = await sharp(f(name)).flatten({ background: '#ffffff' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
        const off = [];
        for (const x of [0.25, 0.75]) {
          const a = await colourAt(shown.data, shown.info, x);
          const b = await colourAt(stored.data, stored.info, x);
          off.push(Math.max(...a.map((v, i) => Math.abs(v - b[i]))));
        }
        expect(`${name}: both halves show the stored colours`, Math.max(...off) <= 8, `off by ${off.join(' and ')}`);
        if (name === 'baseline.jpg') expect('a plain JPEG goes into the PDF as it is', fs.statSync(out).size < fs.statSync(f(name)).size + 4000, `${fs.statSync(out).size} bytes for ${fs.statSync(f(name)).size}`);
      } catch (e) { expect(`${name} -> pdf`, false, e.message); }
    }
  }

  console.log('remote images must not cause network requests (files never leave the machine)');
  let hits = 0;
  const server = http.createServer((req, res) => { hits++; res.setHeader('content-type', 'image/png'); res.end(png); }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const remote = `http://127.0.0.1:${server.address().port}/tracker.png`;
  fs.writeFileSync(f('remote.html'), `<html><body><h1>R</h1><img src="${remote}"></body></html>`);
  fs.writeFileSync(f('remote.md'), `# R\n\n![x](${remote})\n`);
  for (const [name, to] of [['remote.html', 'pdf'], ['remote.md', 'pdf'], ['remote.html', 'docx'], ['remote.md', 'docx'], ['remote.html', 'epub'], ['remote.md', 'html']]) {
    const before = hits;
    try { await within(60000, convert.convertFile(f(name), to)); } catch { /* failing is fine, calling out is not */ }
    expect(`${name} -> ${to}: no request to the remote host`, hits === before, hits === before ? '' : `${hits - before} request(s) made`);
  }
  // FFmpeg reads a playlist by its content, whatever the extension, and a playlist may name its pieces by web address.
  fs.writeFileSync(f('playlist.mp4'), `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttp://127.0.0.1:${server.address().port}/piece.ts\n#EXT-X-ENDLIST\n`);
  for (const to of ['mp3', 'gif']) {
    const before = hits;
    try { await within(60000, convert.convertFile(f('playlist.mp4'), to)); } catch { /* failing is fine, calling out is not */ }
    expect(`a playlist named .mp4 -> ${to}: no request to the remote host`, hits === before, hits === before ? '' : `${hits - before} request(s) made`);
  }
  server.close();

  console.log('broken input fails fast with a message');
  fs.writeFileSync(f('empty.docx'), '');
  fs.writeFileSync(f('corrupt.pdf'), 'this is not a pdf');
  fs.writeFileSync(f('fake.zip'), Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 37) & 255)));
  fs.writeFileSync(f('fake.png'), 'not an image');
  fs.writeFileSync(f('fake.xlsx'), 'not a workbook');
  for (const [name, to] of [['empty.docx', 'pdf'], ['corrupt.pdf', 'docx'], ['corrupt.pdf', 'txt'], ['corrupt.pdf', 'png'], ['fake.zip', 'folder'], ['fake.png', 'jpg'], ['fake.xlsx', 'csv']]) {
    const t0 = Date.now();
    try { await within(90000, convert.convertFile(f(name), to)); expect(`${name} -> ${to}: should not "succeed"`, false); }
    catch (e) { expect(`${name} -> ${to}: rejected in ${Date.now() - t0}ms`, !!e.message && !/still running/.test(e.message) && Date.now() - t0 < 60000, e.message.slice(0, 70)); }
  }

  console.log('two conversions of the same file to the same format at once');
  fs.writeFileSync(f('twice.docx'), await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('twice')] }] })));
  await within(120000, Promise.all([convert.convertFile(f('twice.docx'), 'pdf'), convert.convertFile(f('twice.docx'), 'pdf')]));
  const pdfs = fs.readdirSync(dir).filter((n) => /^twice.*\.pdf$/.test(n)).sort();
  expect('both outputs exist under different names', pdfs.length === 2, pdfs.join(', '));

  console.log('two files with the same name, from two folders, into one output folder at once');
  const outDir = path.join(dir, 'chosen');
  fs.mkdirSync(outDir);
  for (const [folder, words] of [['one', 'first'], ['two', 'second']]) {
    fs.mkdirSync(path.join(dir, folder));
    fs.writeFileSync(path.join(dir, folder, 'same.docx'), await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph(words)] }] })));
  }
  const both = await within(120000, Promise.all(['one', 'two'].map((folder) => convert.convertFile(path.join(dir, folder, 'same.docx'), 'txt', { outDir }))));
  const texts = fs.readdirSync(outDir).sort().map((n) => fs.readFileSync(path.join(outDir, n), 'utf8').trim());
  expect('each has its own file and neither overwrote the other', both[0][0] !== both[1][0] && texts.length === 2 && texts.includes('first') && texts.includes('second'), JSON.stringify({ both, texts }));

  const JSZip = require('jszip');
  console.log('an archive with too many files is refused before anything is written');
  const many = new JSZip();
  for (let i = 0; i <= 100000; i++) many.file(`f${i}`, '');
  fs.writeFileSync(f('many.zip'), await many.generateAsync({ type: 'nodebuffer' }));
  try { await within(120000, convert.convertFile(f('many.zip'), 'folder')); expect('100 001 files: should not unpack', false); }
  catch (e) { expect('100 001 files: refused with a sentence, and no folder was made', /too many to unpack/.test(e.message) && !fs.existsSync(f('many')), e.message); }

  console.log('an archive whose names climb out of its folder is refused before anything is written');
  const tarOf = (name, body) => {
    const head = Buffer.alloc(512);
    for (const [at, text] of [[0, name], [100, '0000644\0'], [108, '0000000\0'], [116, '0000000\0'], [124, `${body.length.toString(8).padStart(11, '0')}\0`], [136, '00000000000\0'], [148, '        '], [156, '0'], [257, 'ustar\0'], [263, '00']]) head.write(text, at, 'latin1');
    head.write(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
    return Buffer.concat([head, body, Buffer.alloc(512 - (body.length % 512 || 512)), Buffer.alloc(1024)]);
  };
  const climbing = new JSZip();
  climbing.file('inside.txt', 'fine');
  climbing.file('../escape.txt', 'not here');
  fs.writeFileSync(f('climb.zip'), await climbing.generateAsync({ type: 'nodebuffer' }));
  fs.writeFileSync(f('climb.tar'), tarOf('../escape.txt', Buffer.from('not here')));
  for (const name of ['climb.zip', 'climb.tar']) {
    try { await within(60000, convert.convertFile(f(name), 'folder')); expect(`${name}: should not unpack`, false); }
    catch (e) { expect(`${name}: refused with a sentence, nothing written beside it or inside`, /outside its folder/.test(e.message) && !fs.existsSync(f('escape.txt')) && !fs.existsSync(f('climb')), e.message); }
  }

  console.log('GIF export: whole clip, any source, animation kept');
  {
    const ffmpegBin = convert.getEngines().ffmpeg;
    const lengthOf = (file) => { try { execFileSync(ffmpegBin, ['-hide_banner', '-i', file], { stdio: 'pipe' }); } catch (e) { const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(String(e.stderr)); return m ? +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]) : 0; } return 0; };
    execFileSync(ffmpegBin, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10', '-t', '45', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f('clip45.mp4')]);
    let gif;
    try { [gif] = await within(120000, convert.convertFile(f('clip45.mp4'), 'gif')); expect('a 45 s video becomes a 45 s GIF (no silent cut-off)', Math.abs(lengthOf(gif) - 45) < 1, `${lengthOf(gif)}s`); }
    catch (e) { expect('mp4 -> gif', false, e.message); }
    try { const [webp] = await within(60000, convert.convertFile(gif, 'webp')); const m = await sharp(webp, { animated: true }).metadata(); expect('animated GIF -> WebP keeps every frame', m.pages > 100, `${m.pages} frames`); }
    catch (e) { expect('gif -> webp', false, e.message); }
  }

  console.log('cancelling a long conversion stops the helper and leaves nothing behind');
  {
    const ffmpegBin = convert.getEngines().ffmpeg;
    const src = f('long.mp4');
    execFileSync(ffmpegBin, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-t', '90', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src]);
    const running = () => spawnSync('pgrep', ['-f', `ffmpeg .*${src}`]).status === 0;
    const events = [];
    const converter = { convertFile: convert.convertFile, probeLocked: convert.probeLocked, checkPassword: convert.checkPassword };
    const queue = new Queue({ run: createRun(converter), onJob: (e) => events.push(e) });
    const before = fs.readdirSync(dir).length;
    queue.add({ id: 1, path: src, to: 'webm' });
    await new Promise((r) => setTimeout(r, 2500));
    expect('the conversion is running', events.at(-1).state === 'running' && running());
    const t0 = Date.now();
    queue.cancel(1);
    await within(10000, queue.idle());
    await new Promise((r) => setTimeout(r, 200));
    expect('FFmpeg is gone within a moment', !running(), `${Date.now() - t0}ms`);
    expect('no partial output left in the folder', fs.readdirSync(dir).length === before, fs.readdirSync(dir).filter((n) => /^long.*webm/.test(n)).join(', '));
    expect('the job ends as cancelled', events.at(-1).state === 'cancelled', events.at(-1).state);
  }

  console.log('Linux file names: a leading dash or at sign, a colon, a backslash, wildcards, upper and lower case');
  {
    const here = f('linux names');
    fs.mkdirSync(here);
    for (const name of ['-dash.txt', '@list.txt', 'a: note.txt', 'back\\slash.txt', 'star*?.txt', 'Case.txt', 'case.txt']) {
      fs.writeFileSync(path.join(here, name), `words of ${name}\n`);
      try {
        const [out] = await within(60000, convert.convertFile(path.join(here, name), 'html'));
        expect(`${name} -> html`, path.basename(out) === name.replace(/txt$/, 'html') && fs.readFileSync(out, 'utf8').includes('words of'), path.basename(out));
        fs.rmSync(out);
      } catch (e) { expect(`${name} -> html`, false, e.message); }
    }
    for (const to of ['zip', '7z', 'tar', 'gz']) {
      try {
        const [packed] = await within(60000, convert.convertFile(here, to));
        const outDir = fs.mkdtempSync(path.join(dir, 'names-'));
        const [folder] = await within(60000, convert.convertFile(packed, 'folder', { outDir }));
        const got = fs.readdirSync(folder).sort();
        expect(`folder -> ${to} and back keeps every name`, JSON.stringify(got) === JSON.stringify(fs.readdirSync(here).sort()) && got.every((n) => fs.readFileSync(path.join(folder, n), 'utf8') === `words of ${n}\n`), got.join(' | '));
        fs.rmSync(packed);
      } catch (e) { expect(`folder -> ${to}`, false, e.message); }
    }
  }

  console.log('symbolic links: kept as links when they stay inside, never followed out');
  {
    const secret = f('secret.txt');
    fs.writeFileSync(secret, 'not part of the folder');
    const here = f('linked');
    fs.mkdirSync(path.join(here, 'real'), { recursive: true });
    fs.writeFileSync(path.join(here, 'real', 'data.txt'), 'data');
    fs.symlinkSync('real/data.txt', path.join(here, 'inside'));
    for (const to of ['zip', '7z', 'tar', 'gz']) {
      try {
        const [packed] = await within(60000, convert.convertFile(here, to));
        const [folder] = await within(60000, convert.convertFile(packed, 'folder', { outDir: fs.mkdtempSync(path.join(dir, 'links-')) }));
        const link = path.join(folder, 'inside');
        expect(`${to}: a link inside stays a relative link`, fs.lstatSync(link).isSymbolicLink() && fs.readlinkSync(link) === 'real/data.txt' && fs.readFileSync(link, 'utf8') === 'data');
        fs.rmSync(packed);
      } catch (e) { expect(`${to}: links`, false, e.message); }
    }
    fs.symlinkSync(secret, path.join(here, 'outside'));
    for (const to of ['zip', '7z', 'tar', 'gz']) {
      try {
        const [packed] = await within(60000, convert.convertFile(here, to));
        const bytes = to === 'gz' ? require('zlib').gunzipSync(fs.readFileSync(packed)) : fs.readFileSync(packed);
        expect(`${to}: what a link points to outside the folder is not packed`, !bytes.includes('not part of the folder'));
        const outDir = fs.mkdtempSync(path.join(dir, 'links-'));
        let error;
        try { await within(60000, convert.convertFile(packed, 'folder', { outDir })); } catch (e) { error = e; }
        expect(`${to}: unpacking a link that points outside is refused, and nothing is left`, !!error && fs.readdirSync(outDir).length === 0, error?.message);
        fs.rmSync(packed);
      } catch (e) { expect(`${to}: outside link`, false, e.message); }
    }
  }

  console.log('an archive that writes through a link is refused before anything is written');
  {
    const victim = f('victim');
    fs.mkdirSync(victim);
    const make = `import sys, io, tarfile, zipfile
out, victim = sys.argv[1], sys.argv[2]
if out.endswith('.zip'):
    with zipfile.ZipFile(out, 'w') as z:
        i = zipfile.ZipInfo('lnk'); i.create_system = 3; i.external_attr = 0o120777 << 16
        z.writestr(i, victim); z.writestr('lnk/pwned.txt', 'x')
else:
    with tarfile.open(out, 'w') as t:
        i = tarfile.TarInfo('lnk'); i.type = tarfile.SYMTYPE; i.linkname = victim; t.addfile(i)
        i = tarfile.TarInfo('lnk/pwned.txt'); i.size = 1; t.addfile(i, io.BytesIO(b'x'))
`;
    for (const name of ['through.zip', 'through.tar']) {
      execFileSync(convert.getEngines().pdf, ['-I', '-c', make, f(name), victim]);
      const outDir = fs.mkdtempSync(path.join(dir, 'through-'));
      let error;
      try { await within(60000, convert.convertFile(f(name), 'folder', { outDir })); } catch (e) { error = e; }
      expect(`${name}: refused, nothing written through the link or left behind`, /outside its folder/.test(error?.message) && fs.readdirSync(victim).length === 0 && fs.readdirSync(outDir).length === 0, error?.message);
    }
  }

  console.log('a RAR with a password is refused');
  fs.writeFileSync(f('locked.rar'), rar5('x', Buffer.from('x'), { locked: true }));
  {
    let error;
    try { await within(60000, convert.convertFile(f('locked.rar'), 'folder')); } catch (e) { error = e; }
    expect('locked.rar: refused as unsupported', error?.name === 'PasswordError' && error.kind === 'unsupported', `${error?.name} ${error?.kind} ${error?.message}`);
    expect('and the probe says so beforehand', (await convert.probeLocked(f('locked.rar'))) === 'unsupported');
    expect('and no folder was made', !fs.existsSync(f('locked')));
  }

  console.log(failed() ? `\n${failed()} failed` : '\nall passed');
  sharp.cache(false);   // libvips keeps the clips it read open, and Windows will not delete an open file
  finish();
});

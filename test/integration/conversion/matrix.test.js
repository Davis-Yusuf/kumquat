// SPDX-License-Identifier: AGPL-3.0-or-later
// Every pair in TARGET_ORDER, converted for real, and what each output holds is checked. The fixtures are made with other programs
// than the code under test where one can. Runs inside Electron (printing needs it):
//   xvfb-run -a electron --no-sandbox test/integration/conversion/matrix.test.js [--only=mp4,pdf]
// A pair no engine can do is a failure, not a skip.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const convert = require('../../../src/features/conversion');
const { TARGET_ORDER, VIDEO_SOURCES, AUDIO_SOURCES } = require('../../../src/features/conversion/catalog/formats');
const pdf = require('../../../src/features/conversion/lib/pdfjs');
const { rar5 } = require('../../support/rar');
const finish = require('../../support/finish');
const tmp = require('../../support/tmp');

const MARK = 'Kumquat converts files';
const SUB = 'Hello subtitles';
const ORANGE = [255, 138, 31];
const BLUE = [30, 90, 200];
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');

const assert = (ok, what) => { if (!ok) throw new Error(what); };
const squash = (text) => text.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
const has = (text, ...words) => { for (const w of words) assert(squash(text).includes(squash(w)), `"${w}" is missing from: ${JSON.stringify(text.slice(0, 120))}`); };
const run = (cmd, args, opts) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, maxBuffer: 1 << 28, ...opts });
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

let dir;
let engines;
let ffprobe;
const f = (n) => path.join(dir, 'in', n);
const scratch = () => fs.mkdtempSync(path.join(dir, 'check-'));

// LibreOffice used by the test itself, with a profile of its own.
function office(src, to, outDir) {
  run(engines.soffice, [`-env:UserInstallation=${pathToFileURL(path.join(dir, 'lo-test')).href}`, '--headless', '--norestore', '--convert-to', to, '--outdir', outDir, src]);
  return path.join(outDir, `${path.parse(src).name}.${to.split(':')[0]}`);
}

// ---- pictures ----------------------------------------------------------------------------------
const WIDTH = 160, HEIGHT = 100;
function rawPicture() {
  const px = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let i = 0; i < WIDTH * HEIGHT; i++) px.set(i % WIDTH < WIDTH / 2 ? ORANGE : BLUE, i * 3);
  return px;
}

function bmpFile() {
  const row = Math.ceil((WIDTH * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * HEIGHT);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(WIDTH, 18); b.writeInt32LE(HEIGHT, 22);
  b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const [r, g, bl] = x < WIDTH / 2 ? ORANGE : BLUE;
    b.set([bl, g, r], 54 + y * row + x * 3);
  }
  return b;
}

async function pixels(file, ext) {
  const sharp = require('sharp');
  let input = file;
  if (ext === 'heic') input = Buffer.from(await require('heic-convert')({ buffer: fs.readFileSync(file), format: 'PNG' }));
  if (ext === 'pdf') [input] = await pdf.renderPages(file, 'png', 72);
  if (ext === 'bmp') {
    const { loadImage, createCanvas } = require('@napi-rs/canvas');
    const picture = await loadImage(fs.readFileSync(file));
    const canvas = createCanvas(picture.width, picture.height);
    canvas.getContext('2d').drawImage(picture, 0, 0);
    input = await canvas.encode('png');
  }
  return sharp(input).flatten({ background: '#ffffff' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
}

// Orange on the left, blue on the right, at the shape of the source picture.
function twoColours({ data, info }, what = 'picture', ratio = WIDTH / HEIGHT) {
  assert(Math.abs(info.width / info.height - ratio) < 0.05, `${what} is ${info.width}x${info.height}`);
  for (const [at, want] of [[0.25, ORANGE], [0.75, BLUE]]) {
    const i = (Math.floor(info.height / 2) * info.width + Math.floor(info.width * at)) * info.channels;
    const got = [data[i], data[i + 1], data[i + 2]];
    assert(got.every((v, c) => Math.abs(v - want[c]) <= 30), `${what}: colour at ${at} is ${got}, not ${want}`);
  }
}

// ---- readers -----------------------------------------------------------------------------------
const pdfText = async (file) => (await pdf.extractBlocks(file)).pages.flat().map((b) => b.text).join(' ');
const zipOf = (file) => require('jszip').loadAsync(fs.readFileSync(file));
const xmlText = (xml) => xml.replace(/<\/(w:p|a:p|text:p|text:h|p|li|h\d|td|tr)>/g, ' ').replace(/<[^>]+>/g, '');
const zipText = async (file, pattern) => {
  const zip = await zipOf(file);
  const names = Object.keys(zip.files).filter((n) => pattern.test(n)).sort();
  assert(names.length, `no part matching ${pattern}`);
  return xmlText((await Promise.all(names.map((n) => zip.file(n).async('string')))).join(' '));
};

async function documentText(out, to) {
  if (to === 'txt' || to === 'md') return fs.readFileSync(out, 'utf8');
  if (to === 'html') { const t = fs.readFileSync(out, 'utf8'); assert(/<(p|h1|table)\b/i.test(t), 'no HTML markup'); return xmlText(t.replace(/<(style|head)[\s\S]*?<\/\1>/gi, '')); }
  if (to === 'pdf') { assert(fs.readFileSync(out).subarray(0, 5).toString() === '%PDF-', 'not a PDF'); return pdfText(out); }
  if (to === 'docx') return (await require('mammoth').extractRawText({ path: out })).value;
  if (to === 'doc') {
    assert(fs.readFileSync(out).subarray(0, 4).toString('hex') === 'd0cf11e0', 'not a Word 97 file');
    const doc = await new (require('word-extractor'))().extract(out);
    return `${doc.getBody()} ${doc.getTextboxes?.() || ''}`;
  }
  if (to === 'rtf') { assert(fs.readFileSync(out, 'latin1').startsWith('{\\rtf'), 'not RTF'); return run(engines.pandoc, ['-f', 'rtf', '-t', 'plain', out]).toString(); }
  if (to === 'odt') return zipText(out, /^content\.xml$/);
  if (to === 'epub') {
    const zip = await zipOf(out);
    assert((await zip.file('mimetype').async('string')) === 'application/epub+zip', 'bad mimetype');
    return zipText(out, /\.x?html$/);
  }
  throw new Error(`no document check for ${to}`);
}

// Pages drawn as pictures are read back with OCR.
function ocr(files) {
  const code = 'import json, sys\nfrom rapidocr import RapidOCR\ne = RapidOCR(params={"Global.log_level": "error"})\nprint(json.dumps([" ".join(e(p).txts or []) for p in sys.argv[1:]]))';
  return JSON.parse(run(engines.ocr, ['-I', '-W', 'ignore', '-c', code, ...files]).toString().trim().split('\n').pop());
}

const SHEET_ROWS = [['Item', 'Qty'], ['Widget', 42], ['Gadget', 7]];
function checkSheet(out, to) {
  const XLSX = require('xlsx');
  if (to === 'json') {
    const data = JSON.parse(fs.readFileSync(out, 'utf8'));
    return assert(data.length === 2 && data[0].Item === 'Widget' && String(data[0].Qty) === '42' && data[1].Item === 'Gadget', `rows are ${JSON.stringify(data)}`);
  }
  const t = fs.readFileSync(out, 'utf8');
  if (to === 'csv' || to === 'tsv') {
    const sep = to === 'tsv' ? '\t' : ',';
    return assert(t.replace(/^\uFEFF/, '').trim().split(/\r?\n/).join('|') === SHEET_ROWS.map((r) => r.join(sep)).join('|'), `rows are ${JSON.stringify(t)}`);
  }
  if (to === 'html') return assert(/<td[^>]*>Widget<\/td>\s*<td[^>]*>42<\/td>/.test(t) && /<td[^>]*>Gadget<\/td>/.test(t), 'cells are missing');
  const head = fs.readFileSync(out).subarray(0, 4).toString('hex');
  assert(head === (to === 'xls' ? 'd0cf11e0' : '504b0304'), `wrong container ${head}`);
  const wb = XLSX.readFile(out);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
  return assert(JSON.stringify(rows.map((r) => r.map(String))) === JSON.stringify(SHEET_ROWS.map((r) => r.map(String))), `rows are ${JSON.stringify(rows)}`);
}

// ---- archives ----------------------------------------------------------------------------------
// { 'relative/name': contents } of every file below a folder.
function tree(root) {
  const found = {};
  const walk = (at) => {
    for (const e of fs.readdirSync(at, { withFileTypes: true })) {
      const p = path.join(at, e.name);
      if (e.isDirectory()) walk(p); else found[path.relative(root, p)] = fs.readFileSync(p, 'utf8');
    }
  };
  walk(root);
  return found;
}

// Unpacked with other code than the app's: system tar, Python's zipfile and zlib.
function unpacked(out, to) {
  const into = scratch();
  if (to === 'folder') return tree(out);
  if (to === 'zip') run(engines.pdf, ['-I', '-m', 'zipfile', '-e', out, into]);
  else if (to === 'tar') run('tar', ['-xf', out, '-C', into]);
  else if (to === 'gz' && out.endsWith('.tar.gz')) run('tar', ['-xzf', out, '-C', into]);
  else if (to === 'gz') return { [path.basename(out, '.gz')]: zlib.gunzipSync(fs.readFileSync(out)).toString() };
  else if (to === '7z') { assert(fs.readFileSync(out).subarray(0, 6).toString('hex') === '377abcaf271c', 'not a 7z'); run(fs.existsSync('/usr/bin/7z') ? '/usr/bin/7z' : engines.sevenZip, ['x', `-o${into}`, out]); }
  return tree(into);
}

const PAYLOAD = { 'hello.txt': 'hello archive\n', 'sub/deep.txt': 'deep\n' };
const ARCHIVES = {
  'demo.zip': PAYLOAD, 'demo.7z': PAYLOAD, 'demo.tar': PAYLOAD, 'demo.tar.gz': PAYLOAD,
  'single.txt.gz': { 'single.txt': 'just one file\n' }, 'demo.rar': { 'hello.txt': 'hello from rar\n' }, 'Project v1.2': PAYLOAD,
};

function checkArchive(out, to, name) {
  let got = unpacked(out, to);
  const want = ARCHIVES[name];
  if (name === 'Project v1.2') got = Object.fromEntries(Object.entries(got).map(([k, v]) => [k.replace(/^Project v1\.2\//, ''), v]));
  const sorted = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
  assert(sorted(got) === sorted(want), `holds ${sorted(got).slice(0, 160)}`);
}

// ---- video and audio ---------------------------------------------------------------------------
const CODECS = {
  mp4: ['h264', 'aac'], mov: ['h264', 'aac'], mkv: ['h264', 'aac'], webm: ['vp9', 'opus'], avi: ['mpeg4', 'mp3'], wmv: ['wmv2', 'wmav2'],
  mp3: ['mp3'], wav: ['pcm_s16le'], ogg: ['vorbis'], m4a: ['aac'], flac: ['flac'], opus: ['opus'], aiff: ['pcm_s16be'], wma: ['wmav2'],
};

function checkMedia(out, to) {
  const info = JSON.parse(run(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', out]).toString());
  const video = info.streams.find((s) => s.codec_type === 'video');
  const audio = info.streams.find((s) => s.codec_type === 'audio');
  run(engines.ffmpeg, ['-v', 'error', '-xerror', '-i', out, '-f', 'null', '-']);              // every frame decodes
  if (to !== 'gif') {
    const [a, b] = CODECS[to];
    if (b) assert(video?.codec_name === a && audio?.codec_name === b, `streams are ${info.streams.map((s) => s.codec_name)}`);
    else assert(!video && audio?.codec_name === a, `streams are ${info.streams.map((s) => s.codec_name)}`);
    assert(Math.abs(Number(info.format.duration) - 2) < 0.4, `lasts ${info.format.duration} s`);
  }
  if (audio) {
    // the 440 Hz tone is still there: count how often the wave crosses zero in the middle second
    const pcm = run(engines.ffmpeg, ['-v', 'error', '-i', out, '-ss', '0.5', '-t', '1', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
    let crossings = 0, peak = 0, last = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) {
      const v = pcm.readInt16LE(i);
      peak = Math.max(peak, Math.abs(v));
      if (!v) continue;                              // a sample of exactly zero is on neither side
      if (last < 0 && v > 0) crossings++;
      last = v;
    }
    const hz = crossings / (pcm.length / 16000);
    assert(peak > 1000 && Math.abs(hz - 440) < 15, `tone is ${hz.toFixed(0)} Hz, peak ${peak}`);
  }
  if (video || to === 'gif') {
    const frame = path.join(scratch(), 'frame.png');
    run(engines.ffmpeg, ['-v', 'error', '-ss', '1', '-i', out, '-frames:v', '1', frame]);
    return pixels(frame, 'png').then((p) => twoColours(p, 'the frame at 1 s', 4 / 3));
  }
  return null;
}

// ---- fixtures ----------------------------------------------------------------------------------
async function makeFixtures() {
  const { Document, Packer, Paragraph, HeadingLevel, Table, TableRow, TableCell, WidthType } = require('docx');
  const XLSX = require('xlsx');
  const sharp = require('sharp');
  const inDir = path.join(dir, 'in');
  fs.mkdirSync(inDir);

  // documents
  const cell = (t) => new TableCell({ children: [new Paragraph(t)], borders: Object.fromEntries(['top', 'bottom', 'left', 'right'].map((s) => [s, { style: 'single', size: 8, color: '000000' }])) });
  fs.writeFileSync(f('report.docx'), await Packer.toBuffer(new Document({ sections: [{ children: [
    new Paragraph({ text: 'Quarterly Report', heading: HeadingLevel.HEADING_1 }),
    new Paragraph(`${MARK} without leaving your flow.`),
    new Paragraph({ text: 'First point', bullet: { level: 0 } }),
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [['Item', 'Qty'], ['Widget', '42'], ['Gadget', '7']].map((r) => new TableRow({ children: r.map(cell) })) }),
  ] }] })));
  for (const to of ['doc', 'rtf', 'odt', 'pdf']) office(f('report.docx'), to, inDir);
  fs.writeFileSync(f('notes.txt'), `Notes\n\n${MARK} quickly.\nSecond line.\n`);
  fs.writeFileSync(f('readme.md'), `# Title\n\n${MARK} **fast**.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n`);
  fs.writeFileSync(f('page.html'), `<html><head><meta charset="utf-8"></head><body><h1>Page</h1><p>${MARK} well.</p><ul><li>x</li></ul></body></html>`);
  run(engines.pandoc, ['-f', 'markdown', '-t', 'epub3', '--metadata', 'title=Book', '-o', f('book.epub'), f('readme.md')]);

  // spreadsheets
  fs.writeFileSync(f('data.csv'), SHEET_ROWS.map((r) => r.join(',')).join('\n') + '\n');
  fs.writeFileSync(f('data.tsv'), SHEET_ROWS.map((r) => r.join('\t')).join('\n') + '\n');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(SHEET_ROWS), 'Sales');
  for (const [name, bookType] of [['book.xlsx', 'xlsx'], ['old.xls', 'biff8'], ['open.ods', 'ods']]) fs.writeFileSync(f(name), XLSX.write(wb, { bookType, type: 'buffer' }));

  // slides
  const PptxGenJS = require('pptxgenjs');
  const deck = new PptxGenJS();
  deck.addSlide().addText(`${MARK}`, { x: 0.5, y: 1, w: 9, h: 1, fontSize: 32 });
  deck.addSlide().addText('Second slide', { x: 0.5, y: 1, w: 9, h: 1, fontSize: 32 });
  await deck.writeFile({ fileName: f('deck.pptx') });
  office(f('deck.pptx'), 'ppt', inDir);

  // pictures
  const raw = () => sharp(rawPicture(), { raw: { width: WIDTH, height: HEIGHT, channels: 3 } });
  await raw().png().toFile(f('pic.png'));
  await raw().jpeg({ quality: 95 }).toFile(f('pic.jpg'));
  await raw().webp({ quality: 95 }).toFile(f('pic.webp'));
  await raw().gif().toFile(f('pic.gif'));
  await raw().tiff().toFile(f('pic.tiff'));
  await raw().avif({ quality: 90 }).toFile(f('pic.avif'));
  fs.writeFileSync(f('pic.bmp'), bmpFile());
  run(engines.heic, ['-I', '-c', 'import sys, pillow_heif\nfrom PIL import Image\npillow_heif.register_heif_opener()\nImage.open(sys.argv[1]).save(sys.argv[2], format="HEIF", quality=95)', f('pic.png'), f('pic.heic')]);
  const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
  fs.writeFileSync(f('vec.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><rect width="${WIDTH / 2}" height="${HEIGHT}" fill="${hex(ORANGE)}"/><rect x="${WIDTH / 2}" width="${WIDTH / 2}" height="${HEIGHT}" fill="${hex(BLUE)}"/></svg>`);

  // subtitles
  fs.writeFileSync(f('movie.srt'), `1\n00:00:01,000 --> 00:00:03,500\n${SUB}\n\n2\n00:00:04,000 --> 00:00:06,000\n<i>Second</i> line\n`);
  fs.writeFileSync(f('talk.vtt'), `WEBVTT\n\nNOTE a comment\n\ncue-1\n00:01.000 --> 00:03.500 align:start\n${SUB}\n\n00:04.000 --> 00:06.000\nSecond line\n`);

  // archives
  const payload = path.join(dir, 'payload');
  for (const [name, text] of Object.entries(PAYLOAD)) { fs.mkdirSync(path.dirname(path.join(payload, name)), { recursive: true }); fs.writeFileSync(path.join(payload, name), text); }
  run(engines.pdf, ['-I', '-m', 'zipfile', '-c', f('demo.zip'), 'hello.txt', 'sub'], { cwd: payload });
  run('tar', ['-cf', f('demo.tar'), '-C', payload, 'hello.txt', 'sub']);
  run('tar', ['-czf', f('demo.tar.gz'), '-C', payload, 'hello.txt', 'sub']);
  run(engines.sevenZip, ['a', '-t7z', '-bd', f('demo.7z'), 'hello.txt', 'sub'], { cwd: payload });
  fs.writeFileSync(f('single.txt.gz'), zlib.gzipSync('just one file\n'));
  fs.writeFileSync(f('demo.rar'), rar5('hello.txt', Buffer.from('hello from rar\n')));
  fs.cpSync(payload, f('Project v1.2'), { recursive: true });

  // video and audio: the same two colours, and a 440 Hz tone
  const ff = (args) => run(engines.ffmpeg, ['-v', 'error', '-y', ...args]);
  const picture = ['-f', 'lavfi', '-i', 'color=c=0xFF8A1F:s=320x240:d=2:r=15,drawbox=x=160:y=0:w=160:h=240:color=0x1E5AC8:t=fill'];
  const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000'];
  const videoArgs = { webm: ['-c:v', 'libvpx-vp9', '-c:a', 'libopus'], wmv: ['-c:v', 'wmv2', '-c:a', 'wmav2'], avi: ['-c:v', 'mpeg4', '-c:a', 'libmp3lame'], mpg: ['-r', '25', '-c:v', 'mpeg2video', '-c:a', 'mp2'], flv: ['-c:v', 'flv1', '-ar', '44100', '-c:a', 'libmp3lame'] };
  for (const ext of VIDEO_SOURCES) ff([...picture, ...tone, ...(videoArgs[ext] || ['-c:v', 'libx264', '-c:a', 'aac']), '-pix_fmt', 'yuv420p', '-shortest', f(`clip.${ext}`)]);
  const audioArgs = { ogg: ['-c:a', 'libvorbis'], opus: ['-c:a', 'libopus'], mp3: ['-c:a', 'libmp3lame'] };
  for (const ext of AUDIO_SOURCES) ff([...tone, ...(audioArgs[ext] || []), f(`tone.${ext}`)]);
}

// ---- what an output must hold, by the kind of its source ----------------------------------------
const DOC_WORDS = { report: ['Quarterly Report', MARK, 'Widget', '42'], notes: [MARK, 'Second line'], readme: ['Title', MARK, 'two'], page: ['Page', MARK], book: ['Title', MARK] };
const later = [];                // pages drawn as pictures: { label, files, words }

async function check(name, from, to, outs, label) {
  const [out] = outs;
  for (const file of outs) assert(fs.statSync(file).isDirectory() || fs.statSync(file).size > 0, 'empty output');
  const group = convert.groupOf(from);
  if (to === 'folder') assert(fs.statSync(out).isDirectory(), 'not a folder');
  if (group === 'archive' || group === 'folder') return checkArchive(out, to, name);
  if (group === 'video' || group === 'audio') return checkMedia(out, to);
  if (group === 'image') return twoColours(await pixels(out, to), 'picture');
  if (group === 'subtitle') {
    const t = fs.readFileSync(out, 'utf8');
    has(t, SUB, 'line');
    if (to === 'vtt') assert(t.startsWith('WEBVTT') && t.includes('00:00:01.000 --> 00:00:03.500'), 'bad VTT');
    else if (to === 'srt') assert(t.startsWith('1\n00:00:01,000 --> 00:00:03,500'), 'bad SRT');
    else assert(!t.includes('-->') && !t.includes('<i>'), 'markup left in the text');
    return null;
  }
  const words = group === 'slide' ? [MARK, 'Second slide'] : group === 'pdf' ? DOC_WORDS.report : DOC_WORDS[path.parse(name).name];
  if (to === 'png' || to === 'jpg') {
    if (group === 'slide') assert(outs.length === 2, `${outs.length} pictures for 2 slides`);
    return later.push({ label, files: outs, words: words.filter((w) => w !== '42') });
  }
  if (group === 'sheet') {
    if (to === 'pdf') return has(await pdfText(out), 'Item', 'Widget', '42', 'Gadget');
    return checkSheet(out, to);
  }
  if (to === 'xlsx') {
    const XLSX = require('xlsx');
    const wb2 = XLSX.readFile(out);
    return has(wb2.SheetNames.map((n) => XLSX.utils.sheet_to_csv(wb2.Sheets[n])).join(' '), 'Widget,42', 'Gadget,7');
  }
  if (to === 'pptx') return has(await zipText(out, /^ppt\/slides\/slide\d+\.xml$/), ...(group === 'slide' ? words : [MARK]));
  if (to === 'ppt') {                                    // nothing here reads .ppt but LibreOffice: printed, then read
    assert(fs.readFileSync(out).subarray(0, 4).toString('hex') === 'd0cf11e0', 'not a PowerPoint 97 file');
    return has(await pdfText(office(out, 'pdf', scratch())), ...words);
  }
  return has(await documentText(out, to), ...words);
}

app.on('window-all-closed', () => {});   // hidden print windows come and go; don't quit

(async () => {
  await app.whenReady();
  engines = convert.detectEngines();
  console.log('engines:', JSON.stringify(engines));
  ffprobe = engines.ffmpeg.replace(/ffmpeg$/, 'ffprobe');
  dir = tmp.dir('matrix');
  await makeFixtures();

  const byFrom = new Map();
  for (const name of fs.readdirSync(path.join(dir, 'in')).sort()) {
    const from = convert.extOf(f(name));
    byFrom.set(from, [...(byFrom.get(from) || []), name]);
  }

  let pass = 0;
  let pairs = 0;
  const fails = [];
  const results = [];
  for (const from of Object.keys(TARGET_ORDER)) {
    if (only && !only.includes(from)) continue;
    const names = byFrom.get(from);
    if (!names) { fails.push(`${from}: no fixture`); continue; }
    for (const to of TARGET_ORDER[from]) {
      pairs++;
      for (const name of names) {
        const label = `${name} -> ${to}`;
        const t0 = Date.now();
        try {
          assert(convert.canConvert(from, to), 'no engine can do this pair');
          const before = from === 'folder' ? JSON.stringify(tree(f(name))) : hash(f(name));
          const outDir = path.join(dir, 'out', `${name}-${to}`);
          fs.mkdirSync(outDir, { recursive: true });
          const outs = await convert.convertFile(f(name), to, { outDir });
          await check(name, from, to, outs, label);
          assert(before === (from === 'folder' ? JSON.stringify(tree(f(name))) : hash(f(name))), 'the original was changed');
          results.push({ label, ms: Date.now() - t0 });
        } catch (e) {
          fails.push(`${label}: ${e.message}`);
          console.log(`  FAIL ${label}  ${e.message.slice(0, 300)}`);
        }
      }
    }
  }

  if (later.length) {
    console.log(`reading ${later.reduce((n, l) => n + l.files.length, 0)} page pictures with OCR`);
    const texts = ocr(later.flatMap((l) => l.files));
    for (const item of later) {
      const text = texts.splice(0, item.files.length).join(' ');
      try { has(text, ...item.words); } catch (e) {
        results.splice(results.findIndex((r) => r.label === item.label), 1);
        fails.push(`${item.label}: ${e.message}`);
        console.log(`  FAIL ${item.label}  ${e.message}`);
      }
    }
  }
  for (const r of results) { pass++; console.log(`  ok   ${r.label.padEnd(28)} ${String(r.ms).padStart(6)}ms`); }

  console.log(`\n${pairs} pairs: ${pass} conversions passed, ${fails.length} failed (some pairs have two fixtures)`);
  fails.forEach((line) => console.log('  - ' + line.slice(0, 300)));
  require('sharp').cache(false);
  finish(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); finish(2); });

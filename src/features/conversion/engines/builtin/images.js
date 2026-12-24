// SPDX-License-Identifier: AGPL-3.0-or-later
// Built-in converters for images (sharp): PNG, JPG, WebP, AVIF, TIFF, BMP, GIF, SVG and HEIC to each other and to PDF.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { uniquePath } = require('../../engine-kit/outputs');
const { extsInGroup, extOf } = require('../../catalog/formats');
const { sharpFrom, pictureMetadata } = require('../../lib/image-input');
const { currentContext } = require('../../engine-kit/context');
const { pick } = require('../../catalog/compress-levels');
const { optimisePng } = require('../../lib/oxipng');
const { withTempDir } = require('#shared/node/fs');

const deflate = promisify(zlib.deflate);

// libvips has no BMP reader; the canvas library has one.
async function bmpToPng(src) {
  const { loadImage, createCanvas } = require('@napi-rs/canvas');
  const picture = await loadImage(fs.readFileSync(src)).catch(() => null);
  if (!picture) throw new Error('Could not read this BMP');
  const canvas = createCanvas(picture.width, picture.height);
  canvas.getContext('2d').drawImage(picture, 0, 0);
  return canvas.encode('png');
}

async function sharpInput(src, from, animated = false) {
  if (from === 'bmp') return sharpFrom(await bmpToPng(src), 'png');
  if (from === 'heic') {  // WASM libheif decoder
    const png = await require('heic-convert')({ buffer: fs.readFileSync(src), format: 'PNG' });
    return sharpFrom(Buffer.from(png), 'png');
  }
  return sharpFrom(src, from, { animated });
}

async function toBmp(img) {
  const { data, info } = await img.flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rowSize = Math.ceil((info.width * 3) / 4) * 4;
  const buf = Buffer.alloc(54 + rowSize * info.height);
  buf.write('BM'); buf.writeUInt32LE(buf.length, 2); buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14); buf.writeInt32LE(info.width, 18); buf.writeInt32LE(info.height, 22);
  buf.writeUInt16LE(1, 26); buf.writeUInt16LE(24, 28); buf.writeUInt32LE(rowSize * info.height, 34);
  for (let y = 0; y < info.height; y++) {
    const rowStart = 54 + (info.height - 1 - y) * rowSize;
    for (let x = 0; x < info.width; x++) {
      const s = (y * info.width + x) * 3;
      buf[rowStart + x * 3] = data[s + 2]; buf[rowStart + x * 3 + 1] = data[s + 1]; buf[rowStart + x * 3 + 2] = data[s];
    }
  }
  return buf;
}

// pdf-lib's own PNG decoder is plain JavaScript and takes seconds on a photo, so a picture goes in as raw pixels packed by zlib in
// Node (native, off the main thread). A plain sRGB JPEG goes in untouched: the PDF reads it as it is.
async function embedPixels(doc, img) {
  const { data, info } = await img.toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const count = width * height;
  let colour = data;
  let alpha = null;
  if (channels === 4) {
    colour = Buffer.allocUnsafe(count * 3);
    alpha = Buffer.allocUnsafe(count);
    for (let i = 0, from = 0, to = 0; i < count; i++) {
      colour[to++] = data[from++]; colour[to++] = data[from++]; colour[to++] = data[from++];
      alpha[i] = data[from++];
    }
  }
  const add = async (bytes, space, extra = {}) => doc.context.register(doc.context.stream(await deflate(bytes),
    { Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: space, BitsPerComponent: 8, Filter: 'FlateDecode', ...extra }));
  const mask = alpha && await add(alpha, 'DeviceGray');
  return { ref: await add(colour, 'DeviceRGB', mask ? { SMask: mask } : {}), width, height };
}

// A JPEG can go in as it is when the PDF would show it the way sharp would: sRGB or grey, no rotation to apply, and no profile
// other than sRGB (sharp converts a wide-gamut profile to sRGB, a PDF viewer ignores it). A profile's name is ASCII or UTF-16.
function embedsAsIs({ format, space, orientation, icc }) {
  return format === 'jpeg' && (space === 'srgb' || space === 'b-w') && (orientation ?? 1) === 1 && (!icc || icc.toString('latin1').replace(/\0/g, '').includes('sRGB'));
}

async function imageToPdf(img, out, src) {
  const { PDFDocument, PDFName, pushGraphicsState, concatTransformationMatrix, drawObject, popGraphicsState } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const meta = await img.metadata();
  // The copy matters: pdf-lib reads a Buffer's whole backing store, and a file read into Node's shared pool does not start at 0.
  const { ref, width, height } = src && embedsAsIs(meta) ? await doc.embedJpg(new Uint8Array(fs.readFileSync(src))) : await embedPixels(doc, img);
  const k = Math.min(0.75, 842 / Math.max(width, height));   // px -> pt, capped to ~A4
  const page = doc.addPage([width * k, height * k]);
  page.node.setXObject(PDFName.of('Picture'), ref);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(page.getWidth(), 0, 0, page.getHeight(), 0, 0), drawObject('Picture'), popGraphicsState());
  fs.writeFileSync(out, await doc.save());
}

const QUALITY = { jpg: 92, webp: 90, avif: 60 };

// The one place that turns a picture into a file of each format. mozjpeg is 15 % smaller and about fifteen times slower than plain
// libjpeg, so only the converter uses it.
async function encode(img, to, out, { quality = QUALITY[to], mozjpeg = true, src } = {}) {
  if (to === 'bmp') fs.writeFileSync(out, await toBmp(img));
  else if (to === 'jpg') await img.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg }).toFile(out);
  else if (to === 'png') await img.png().toFile(out);
  else if (to === 'webp') await img.webp({ quality }).toFile(out);
  else if (to === 'avif') await img.avif({ quality }).toFile(out);
  else if (to === 'tiff') await img.tiff({ compression: 'lzw' }).toFile(out);
  else if (to === 'gif') await img.gif({ effort: 7 }).toFile(out);
  else if (to === 'pdf') await imageToPdf(img, out, src);
}

const COMPRESSIBLE = ['jpg', 'webp', 'avif', 'tiff'];
const MOTION_PHOTO = /MotionPhoto|MicroVideo/;
const EDGE = 262144;

// The first and last bytes of a file as text: where Google's MotionPhoto and Adobe's hdrgm XMP keys are, and Samsung's MotionPhoto_Data
// marker, which comes after the video. sharp's metadata() does not hand back the XMP of every file, so it is not asked.
function edges(src) {
  const fd = fs.openSync(src, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const read = (at) => { const bytes = Buffer.alloc(Math.min(EDGE, size - at)); fs.readSync(fd, bytes, 0, bytes.length, at); return bytes; };
    return Buffer.concat([read(0), read(Math.max(0, size - EDGE))]).toString('latin1');
  } finally { fs.closeSync(fd); }
}

// A WEBP is lossless when its picture chunk is VP8L, or when every frame of an animation holds one. Only chunk headers are read.
function losslessWebp(src) {
  const fd = fs.openSync(src, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const head = Buffer.alloc(8);
    let animated = false;
    for (let pos = 12; pos + 8 <= size;) {
      fs.readSync(fd, head, 0, 8, pos);
      const kind = head.toString('latin1', 0, 4);
      const length = head.readUInt32LE(4);
      if (kind === 'VP8L') return true;
      if (kind === 'VP8 ' || kind === 'ALPH') return false;
      if (kind === 'ANMF') {
        animated = true;
        if (fs.readSync(fd, head, 0, 8, pos + 8 + 16) < 8 || head.toString('latin1', 0, 4) !== 'VP8L') return false;   // 16 bytes of frame header come first
      }
      pos += 8 + length + (length & 1);
    }
    return animated;
  } finally { fs.closeSync(fd); }
}

// Lossless where the format is, otherwise the quality that compress-levels.js gives for the chosen level. sharp ignores mozjpeg for a JPEG
// that keeps its gain map, which is saved one point lower.
function shrink(img, from, { lossless, gainMap, level }) {
  if (from === 'jpg') return gainMap ? img.keepGainMap().jpeg({ quality: pick('jpg', level) - 1 }) : img.jpeg({ quality: pick('jpg', level), mozjpeg: true, chromaSubsampling: '4:2:0' });
  if (from === 'webp') return img.webp(lossless ? { lossless: true, effort: 6 } : { quality: pick('webp', level), effort: 4 });
  if (from === 'avif') return img.avif({ quality: pick('avif', level), effort: 4 });
  return img.tiff({ compression: 'deflate', predictor: 'horizontal' });
}

async function compress({ src, from, dir, base }) {
  const animated = from === 'webp';
  const lossless = animated && losslessWebp(src);
  const meta = await pictureMetadata(src, from, { animated });
  if (meta.depth !== 'uchar' || (meta.bitsPerSample ?? 8) > 8) throw new Error('Pictures with more than 8 bits a channel are left as they are');
  if (meta.space !== 'srgb' && meta.space !== 'b-w') throw new Error('CMYK and other print colour pictures are left as they are');
  if ((meta.pages ?? 1) > 1 && !lossless) throw new Error('Pictures with several pages or frames are left as they are');
  if (from === 'jpg') {
    const text = edges(src);
    if (MOTION_PHOTO.test(text)) throw new Error('Motion photos are left as they are');
    if (!meta.gainMap && text.includes('hdrgm:')) throw new Error('HDR photos are left as they are');
  }
  const img = sharpFrom(src, from, { animated }).keepMetadata();
  if (meta.space === 'b-w') img.toColourspace('b-w');          // a grey picture comes out as RGB unless asked for grey
  const out = uniquePath(dir, base, path.extname(src).slice(1));
  await shrink(img, from, { lossless, gainMap: !!meta.gainMap, level: currentContext().level }).toFile(out);
  return [out];
}

// A picture inside a document, as bytes. `shown` is the size in inches it has to cover, when known. Resolves with the new bytes, or null when
// the picture must stay as it is or would not get smaller.
const WORTH_SCALING = 0.85;
const PIXEL_LIMIT = 0x3fff * 0x3fff;

async function shrinkInDocument(data, from, { level, shown, engines }) {
  const options = { limitInputPixels: PIXEL_LIMIT };
  const meta = await sharpFrom(data, from, options).metadata();
  if (meta.format !== (from === 'jpg' ? 'jpeg' : 'png') || meta.depth !== 'uchar' || (meta.bitsPerSample ?? 8) > 8 || (meta.pages ?? 1) > 1) return null;
  if ((meta.space !== 'srgb' && meta.space !== 'b-w') || meta.gainMap) return null;
  const ends = Buffer.concat([data.subarray(0, EDGE), data.subarray(Math.max(0, data.length - EDGE))]).toString('latin1');
  if (from === 'jpg' ? MOTION_PHOTO.test(ends) || ends.includes('hdrgm:') : data.includes('acTL') || data.includes('caBX')) return null;
  const dpi = pick('pdfDpi', level);
  const turned = (meta.orientation ?? 1) >= 5;
  const [wide, high] = turned ? [meta.height, meta.width] : [meta.width, meta.height];
  let scale = shown && dpi ? Math.max(shown.width * dpi / wide, shown.height * dpi / high) : 1;
  if (scale > WORTH_SCALING) scale = 1;
  let img = sharpFrom(data, from, options).keepMetadata();
  if (meta.space === 'b-w') img = img.toColourspace('b-w');
  if (scale < 1) img = img.resize(Math.max(1, Math.ceil(meta.width * scale)), Math.max(1, Math.ceil(meta.height * scale)), { kernel: 'lanczos3', fit: 'fill' });
  let out;
  if (from === 'jpg') out = await shrink(img, 'jpg', { level }).toBuffer();
  else {
    out = await img.png({ compressionLevel: 9 }).toBuffer();
    if (engines.oxipng) out = await withTempDir(async (dir) => {
      fs.writeFileSync(path.join(dir, 'in.png'), out);
      await optimisePng(engines.oxipng, path.join(dir, 'in.png'), path.join(dir, 'out.png'));
      return fs.readFileSync(path.join(dir, 'out.png'));
    });
  }
  return out.length < data.length ? out : null;
}

async function run({ src, from, to, dir, base }) {
  if (to === 'compress') return compress({ src, from, dir, base });
  const moving = (from === 'gif' || from === 'webp') && (to === 'gif' || to === 'webp');   // keep every frame; other targets take the first
  const img = await sharpInput(src, from, moving);
  const out = uniquePath(dir, base, to);
  await encode(img, to, out, { src });
  return [out];
}

// A picture for the image editor: upright (EXIF orientation applied), sRGB, 8 bits a channel with an alpha channel. It refuses an
// animated picture and one over the limits before any pixel is decoded.
async function readImage(src, { maxEdge }) {
  const img = await sharpInput(src, extOf(src));
  const { width, height, pages = 1, hasAlpha } = await img.metadata();
  if (pages > 1) throw Object.assign(new Error('animated image'), { code: 'ANIMATED' });
  if (Math.max(width, height) > maxEdge) throw Object.assign(new Error('image too large'), { code: 'TOO_LARGE' });
  const { data, info } = await img.rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, hasAlpha };
}

const EXIF_FORMATS = ['jpg', 'png', 'webp', 'avif'];

// Writes the editor's RGBA pixels (width x height, straight alpha) as `to`, scaled so the long edge is `longEdge` when that is smaller.
// When `metadataFrom` is a picture that can carry EXIF the tags are copied from it and the orientation is set upright: the pixels go
// over an 8 x 8 corner of the original, which keeps the original's metadata without decoding all of it.
async function writeImage(rgba, out, to, { width, height, quality, longEdge, metadataFrom }) {
  let pixels = rgba;
  let raw = { width, height, channels: 4 };
  if (longEdge && longEdge < Math.max(width, height)) {
    const k = longEdge / Math.max(width, height);
    raw = { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), channels: 4 };
    pixels = await sharpFrom(rgba, 'raw', { raw: { width, height, channels: 4 } }).resize(raw.width, raw.height, { kernel: 'lanczos3', fit: 'fill' }).raw().toBuffer();
  }
  let img = sharpFrom(pixels, 'raw', { raw });
  if (metadataFrom && EXIF_FORMATS.includes(extOf(metadataFrom)) && EXIF_FORMATS.includes(to)) {
    if (to === 'jpg') {   // sharp flattens before it composites, so an alpha channel here would reach the JPEG encoder unflattened
      const flat = await img.flatten({ background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true });
      pixels = flat.data;
      raw = { ...raw, channels: flat.info.channels };
    }
    const { width: sw, height: sh } = await sharpFrom(metadataFrom, extOf(metadataFrom)).metadata();
    img = sharpFrom(metadataFrom, extOf(metadataFrom)).extract({ left: 0, top: 0, width: Math.min(8, sw), height: Math.min(8, sh) })
      .resize(raw.width, raw.height, { fit: 'fill', kernel: 'nearest' }).ensureAlpha()
      .composite([{ input: pixels, raw, blend: 'source', limitInputPixels: false }]).keepExif().withMetadata({ orientation: 1 });
  }
  await encode(img, to, out, { quality, mozjpeg: false });
}

const IMG_FROM = extsInGroup('image');
const IMG_TO = ['png', 'jpg', 'webp', 'avif', 'tiff', 'bmp', 'gif', 'pdf'];

module.exports = { reads: (from) => IMG_FROM.includes(from), writes: (from) => (COMPRESSIBLE.includes(from) ? [...IMG_TO, 'compress'] : IMG_TO), run, readImage, writeImage, shrinkInDocument, QUALITY };

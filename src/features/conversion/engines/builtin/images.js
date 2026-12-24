// SPDX-License-Identifier: AGPL-3.0-or-later
// Built-in converters for images (sharp): PNG, JPG, WebP, AVIF, TIFF, BMP, GIF, SVG and HEIC to each other and to PDF.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { uniquePath } = require('../../engine-kit/outputs');
const { extsInGroup } = require('../../catalog/formats');
const { sharpFrom } = require('../../lib/image-input');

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

// The one place that turns a picture into a file of each format.
async function encode(img, to, out, src) {
  if (to === 'bmp') fs.writeFileSync(out, await toBmp(img));
  else if (to === 'jpg') await img.flatten({ background: '#ffffff' }).jpeg({ quality: QUALITY.jpg, mozjpeg: true }).toFile(out);
  else if (to === 'png') await img.png().toFile(out);
  else if (to === 'webp') await img.webp({ quality: QUALITY.webp }).toFile(out);
  else if (to === 'avif') await img.avif({ quality: QUALITY.avif }).toFile(out);
  else if (to === 'tiff') await img.tiff({ compression: 'lzw' }).toFile(out);
  else if (to === 'gif') await img.gif({ effort: 7 }).toFile(out);
  else if (to === 'pdf') await imageToPdf(img, out, src);
}

async function run({ src, from, to, dir, base }) {
  const moving = (from === 'gif' || from === 'webp') && (to === 'gif' || to === 'webp');   // keep every frame; other targets take the first
  const img = await sharpInput(src, from, moving);
  const out = uniquePath(dir, base, to);
  await encode(img, to, out, src);
  return [out];
}

const IMG_FROM = extsInGroup('image');
const IMG_TO = ['png', 'jpg', 'webp', 'avif', 'tiff', 'bmp', 'gif', 'pdf'];

module.exports = { reads: (from) => IMG_FROM.includes(from), writes: () => IMG_TO, run };

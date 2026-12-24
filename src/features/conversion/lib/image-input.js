// SPDX-License-Identifier: AGPL-3.0-or-later
// Opening an image with sharp, at any size: sharp's own cap of 268 megapixels is turned off. A vector image is rasterised at 192 dpi
// (twice the screen's 96), so it is not blurry when printed.
const path = require('path');

function sharpFrom(src, from, options = {}) {
  const sharp = require('sharp');
  // libvips keeps the files it read open in its cache (a WebP stays open for good), and Windows will not delete or move an open file.
  sharp.cache(false);
  return sharp(src, { density: from === 'svg' ? 192 : undefined, limitInputPixels: false, ...options });
}

// What sharp calls the content of each extension. AVIF is a HEIF file whose pictures are AV1.
const CONTENT = { jpg: 'jpeg', webp: 'webp', avif: 'heif', tiff: 'tiff', gif: 'gif' };

const notReally = (src) => new Error(`This file is not really a ${path.extname(src).toLowerCase()} file`);
const tooLarge = () => new Error('This picture is too large to compress');

// The header facts Compress decides on. A file whose content is not the format its extension says is refused, so a renamed file
// never changes format.
async function pictureMetadata(src, from, options) {
  const meta = await sharpFrom(src, from, options).metadata().catch(() => { throw notReally(src); });
  if (meta.format !== CONTENT[from] || (from === 'avif' && meta.compression !== 'av1')) throw notReally(src);
  return meta;
}

module.exports = { sharpFrom, pictureMetadata, notReally, tooLarge };

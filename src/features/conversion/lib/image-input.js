// SPDX-License-Identifier: AGPL-3.0-or-later
// Opening an image with sharp, at any size: sharp's own cap of 268 megapixels is turned off. A vector image is rasterised at 192 dpi
// (twice the screen's 96), so it is not blurry when printed.

function sharpFrom(src, from, options = {}) {
  const sharp = require('sharp');
  // libvips keeps the files it read open in its cache (a WebP stays open for good).
  sharp.cache(false);
  return sharp(src, { density: from === 'svg' ? 192 : undefined, limitInputPixels: false, ...options });
}

module.exports = { sharpFrom };

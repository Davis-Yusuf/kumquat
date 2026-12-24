// SPDX-License-Identifier: AGPL-3.0-or-later
// The engines, and the map of what is installed on this PC. Each engine that needs a program or a Python environment finds
// it with its own detect(), which answers with the keys it is responsible for.
const log = require('#shared/node/log');
const { forgetPythons } = require('../engine-kit/python');
const libreoffice = require('./libreoffice');
const pandoc = require('./pandoc');
const pdfPython = require('./pdf-python');
const heicPython = require('./heic-python');
const ffmpeg = require('./ffmpeg');
const archive = require('./archive');
const oxipng = require('./oxipng');
const subtitle = require('./subtitle');
const builtin = require('./builtin');

// Keys of the engines map, in this order: soffice, pandoc, pdf, ocr, heic, ffmpeg, sevenZip, oxipng. Each is a path, or null when not
// found. An engine's detect() always answers with all of its keys, so the map is complete without a list of keys here.
const DETECTED = [libreoffice, pandoc, pdfPython, heicPython, ffmpeg, archive, oxipng];

let engines = {};                                  // until detectEngines() has run, every key reads as not found

function detectEngines(list = DETECTED) {
  forgetPythons();
  engines = Object.assign({}, ...list.map((e) => {
    const started = Date.now();
    const found = e.detect();
    log('detected', e.name, 'in', log.took(started));
    return found;
  }));
  return engines;
}

const getEngines = () => engines;
// For the conversion process, which does not look for engines itself: it is told what the app found.
const useEngines = (found) => { engines = found; };

module.exports = { detectEngines, getEngines, useEngines, libreoffice, pandoc, pdfPython, heicPython, ffmpeg, archive, oxipng, subtitle, builtin };

// SPDX-License-Identifier: AGPL-3.0-or-later
// The built-in engine: converters that need no Office and no extra program. Documents, spreadsheets, PDFs and images, and Compress for Office files.
const documents = require('./documents');
const pdf = require('./pdf');
const spreadsheets = require('./spreadsheets');
const images = require('./images');
const officeCompress = require('./office-compress');

const KINDS = [officeCompress, documents, pdf, spreadsheets, images];
const kindOf = (from, to) => KINDS.find((k) => k.reads(from) && k.writes(from).includes(to));

module.exports = {
  name: 'pure',
  supports(from, to) {
    if (from === to) return false;
    return !!kindOf(from, to);
  },
  run: (job) => (kindOf(job.from, job.to) || documents).run(job),
};

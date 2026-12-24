// SPDX-License-Identifier: AGPL-3.0-or-later
// Plain-language reason for "there is nothing to offer for this selection".
const { extOf, groupOf } = require('./formats');

const filesOf = (ext) => (ext === 'folder' ? 'folders' : ext ? `.${ext} files` : 'these files');

function explainNoTargets(files) {
  const exts = [...new Set(files.map(extOf))];
  if (exts.length > 1) return { title: 'These items are different kinds', detail: 'Select items of the same kind, for example all documents or all images.' };
  const ext = exts[0];
  if (ext === 'desktop') return { title: "Shortcuts can't be converted", detail: 'Choose the file the shortcut points to instead.' };
  const what = filesOf(ext);
  if (!groupOf(ext)) return { title: `Can't convert ${what}`, detail: "Kumquat doesn't support this format yet." };
  return { title: `No converter available for ${what}`, detail: 'Run "kumquat --engines" to see which helper programs are missing.' };
}

module.exports = { explainNoTargets };

// SPDX-License-Identifier: AGPL-3.0-or-later
// Writes kumquat_lite/catalog.json from the desktop app's format registry, so both editions offer the same formats.
//   node lite/make-catalog.js [output file]
const fs = require('fs');
const path = require('path');
const formats = require('../src/features/conversion/catalog/formats');

const out = path.resolve(process.argv[2] || path.join(__dirname, 'kumquat_lite', 'catalog.json'));
const exts = [...new Set([...Object.keys(formats.TARGET_ORDER), ...Object.values(formats.TARGET_ORDER).flat()])];
const groups = {};
for (const ext of exts) if (formats.groupOf(ext)) groups[ext] = formats.groupOf(ext);
// The descriptions are not exported on their own: they are read off a source that offers each format as a target. A format that is
// only ever read (svg, rar, ...) needs none.
const labels = Object.fromEntries(exts.map((e) => [e, [formats.labelOf(e), '']]));
for (const from of Object.keys(formats.TARGET_ORDER)) {
  for (const t of formats.targetsForFiles([`x.${from}`], () => true)) labels[t.ext] = [t.label, t.sub];
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify({ aliases: formats.ALIASES, targetOrder: formats.TARGET_ORDER, groups, labels, office: formats.OFFICE }, null, 1)}\n`);
console.log(out);

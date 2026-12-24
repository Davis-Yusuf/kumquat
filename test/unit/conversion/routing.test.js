// SPDX-License-Identifier: AGPL-3.0-or-later
// Pins which engines handle each (from, to) pair, in the order convertFile tries them, and the targets offered per extension, under
// every engine combination that lacks one engine. A routing change has to show up in routing.snapshot.json on purpose.
//   UPDATE_SNAPSHOT=1 node --test test/unit/conversion/routing.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { plansFor } = require('../../../src/features/conversion');
const { ALIASES, TARGET_ORDER, targetsForFiles } = require('../../../src/features/conversion/catalog/formats');

const FILE = path.join(__dirname, 'routing.snapshot.json');
const KEYS = ['soffice', 'pandoc', 'pdf', 'ocr', 'heic', 'ffmpeg', 'sevenZip'];
const CASES = { all: [], none: KEYS, ...Object.fromEntries(KEYS.map((k) => [`without-${k}`, [k]])) };
const FROMS = Object.keys(TARGET_ORDER).sort();
const TOS = [...new Set(Object.values(TARGET_ORDER).flat())].sort();     // video and audio reach targets no list offers them

function build(missing) {
  const engines = Object.fromEntries(KEYS.map((k) => [k, !missing.includes(k)]));
  const plans = {};
  for (const from of FROMS) {
    for (const to of TOS) {
      const found = from === to ? [] : plansFor(from, to, engines);
      if (found.length) plans[`${from}>${to}`] = found.map((plan) => plan.map((s) => `${s.engine.name}:${s.from}>${s.to}`).join(' + '));
    }
  }
  const offered = {};
  for (const ext of [...FROMS, ...Object.keys(ALIASES)]) offered[ext] = targetsForFiles([`x.${ext}`], (f, t) => plansFor(f, t, engines).length > 0).map((t) => t.id);
  return { plans, offered };
}

const now = Object.fromEntries(Object.entries(CASES).map(([name, missing]) => [name, build(missing)]));
if (process.env.UPDATE_SNAPSHOT) fs.writeFileSync(FILE, JSON.stringify(now, null, 1) + '\n');
const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));

test('the snapshot holds exactly these engine combinations', () => assert.deepEqual(Object.keys(saved), Object.keys(CASES)));
for (const name of Object.keys(CASES)) {
  test(`${name}: the same pairs, engines in the same order`, () => assert.deepEqual(now[name].plans, saved[name].plans));
  test(`${name}: the same targets offered`, () => assert.deepEqual(now[name].offered, saved[name].offered));
}
test('every common target is offered, not only the first eight', () => assert.ok(now.all.offered.docx.length > 8, now.all.offered.docx.join()));

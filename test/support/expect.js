// SPDX-License-Identifier: AGPL-3.0-or-later
// The check every integration suite uses: it prints an "ok" or "FAIL" line.

let failed = 0;

function expect(name, ok, extra = '') {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
}

const within = (name, value, budget, unit) => expect(`${name}: ${value.toFixed(1)} ${unit}, budget ${budget.toFixed(0)}`, value <= budget);

module.exports = { expect, within, failed: () => failed };

// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const { quoteArg, execValue, serialize } = require('../../../src/features/desktop/desktop-entry.js');
const { unescapeValue, parseExec } = require('./helpers.js');

// What a launcher sees: unescape the value, then split it into arguments.
const roundTrip = (argv, placeholder) => parseExec(unescapeValue(execValue(argv, placeholder)));

const NASTY = [
  '/home/user/My Files/kumquat',
  '/tmp/say "hi"/kumquat',
  "/tmp/it's here/kumquat",
  '/opt/$HOME/`whoami`/kumquat',
  '/data/100%/kumquat',
  '/data/back\\slash\\',
  '/data/semi;colon&amp|pipe>out<in*star?#hash(paren)~tilde',
  '/data/tab\there',
  '/data/new\nline',
  '',
];

test('nasty program paths survive quoting and string escaping', () => {
  for (const p of NASTY) {
    assert.deepEqual(roundTrip([p]), [p], `program ${JSON.stringify(p)}`);
  }
});

test('nasty leading arguments survive quoting', () => {
  const argv = ['/opt/Kumquat App/kumquat', '--label=a "b" $c `d` 100%', '--dir=C:\\files\\'];
  assert.deepEqual(roundTrip(argv, '%F'), [...argv, '%F']);
});

test('%F is its own unquoted argument and is the last token', () => {
  const value = execValue(['/usr/bin/kumquat', '--to=pdf'], '%F');
  assert.ok(value.endsWith(' %F'), value);
  assert.deepEqual(parseExec(unescapeValue(value)), ['/usr/bin/kumquat', '--to=pdf', '%F']);
});

test('a literal percent in the program path is doubled, not treated as a field code', () => {
  assert.equal(quoteArg('/data/100%'), '"/data/100%%"');
  assert.deepEqual(roundTrip(['/data/100%'], '%F'), ['/data/100%', '%F']);
});

test('plain arguments are not quoted', () => {
  assert.equal(quoteArg('/usr/bin/kumquat'), '/usr/bin/kumquat');
  assert.equal(quoteArg('--to=pdf'), '--to=pdf');
});

test('empty argument becomes an empty quoted string', () => {
  assert.equal(quoteArg(''), '""');
});

test('rejects an empty argv and non-string arguments', () => {
  assert.throws(() => execValue([], '%F'), TypeError);
  assert.throws(() => execValue(['/bin/x', 3], '%F'), TypeError);
  assert.throws(() => execValue('/bin/x', '%F'), TypeError);
});

test('serialize refuses raw newlines in values', () => {
  assert.throws(() => serialize([{ name: 'Desktop Entry', entries: [['Name', 'a\nb']] }]), /must be escaped/);
});

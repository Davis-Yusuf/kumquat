// SPDX-License-Identifier: AGPL-3.0-or-later
// Desktop Entry helpers: Exec quoting and serialisation, following the Desktop Entry Specification.
//
// Exec is a two-level encoding. First each argument is quoted (double quotes when it has anything
// outside a safe set; inside quotes, " ` $ and \ get a backslash). A literal % becomes %%. The
// placeholder (%F) is appended raw, as its own argument. Then the whole value is string-escaped:
// backslash becomes \\, newline \n, tab \t, carriage return \r.

const SAFE = /^[A-Za-z0-9_./:@,+=-]+$/;

function quoteArg(arg) {
  if (typeof arg !== 'string') throw new TypeError('Exec arguments must be strings');
  if (arg === '') return '""';
  if (SAFE.test(arg)) return arg;
  return `"${arg.replace(/%/g, '%%').replace(/(["`$\\])/g, '\\$1')}"`;
}

function escapeValue(value) {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r');
}

// argv: program and leading arguments (strings). placeholder: a field code such as '%F', added unquoted.
function execValue(argv, placeholder) {
  if (!Array.isArray(argv) || argv.length === 0) throw new TypeError('exec must be a non-empty array of strings');
  const parts = argv.map(quoteArg);
  if (placeholder) parts.push(placeholder);
  return escapeValue(parts.join(' '));
}

// Lines of one group. Values are already escaped; keys are fixed ASCII.
function serialize(sections) {
  const lines = [];
  for (const { name, entries } of sections) {
    lines.push(`[${name}]`);
    for (const [key, value] of entries) {
      if (/[\r\n]/.test(value)) throw new Error(`value of ${key} must be escaped`);
      lines.push(`${key}=${value}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

module.exports = { quoteArg, escapeValue, execValue, serialize };

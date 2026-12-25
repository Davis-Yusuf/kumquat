// SPDX-License-Identifier: AGPL-3.0-or-later
// The page. File names and messages are only ever set with textContent.
'use strict';

const api = window.kumquat;
const $ = (id) => document.getElementById(id);

const GROUPS = {
  doc: 'Documents', pdf: 'PDF files', sheet: 'Spreadsheets', slide: 'Presentations', image: 'Pictures', video: 'Videos', audio: 'Audio',
  subtitle: 'Subtitles', archive: 'Archives', folder: 'Folders', other: 'Cannot be converted',
};
const SHOWN = 4;                       // format buttons before "More"
const NEXT_TO = 'next';
const CHOOSE = 'choose';

const files = new Map();               // path -> file
const byId = new Map();
const targetsByExt = new Map();
const chosen = new Map();              // group -> format id
const expanded = new Set();            // groups showing every format
let state = { engines: {}, menuInstalled: false, menuFromPackage: false, outDir: null, version: '' };
let nextId = 0;

// h('button', { class: 'btn', text: 'Open', onclick }, child…)
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

function svg(paths, viewBox = '0 0 24 24') {
  const make = (tag, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const root = make('svg', { viewBox, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  for (const d of paths) root.append(make('path', { d }));
  return root;
}

const PAGE = 'M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5';
const ICONS = {
  doc: [PAGE, 'M8 12h8M8 15h8M8 18h5'],
  pdf: [PAGE, 'M8 18c3-1.500 4-5 4-7s-2-1.500-1 1 3 4 5 3.500-2-2-8 2.500'],
  sheet: [PAGE, 'M8 12h8v6H8zM8 15h8M12 12v6'],
  slide: [PAGE, 'M8 12h8v5H8zM12 17v2'],
  image: [PAGE, 'M8 18l3-4 2 2.500 1.500-1.500 2 3zM9 11.500h.01'],
  video: [PAGE, 'M10 12l5 3-5 3z'],
  audio: [PAGE, 'M11 17.500v-6l5-1v6M11 17.500a1.500 1.500 0 1 1-1.500-1.500M16 16.500a1.500 1.500 0 1 1-1.500-1.500'],
  subtitle: [PAGE, 'M8 15h3M13 15h3M8 18h8'],
  archive: [PAGE, 'M10 4v2h2v2h-2v2h2v2h-2v4h2v-4'],
  folder: ['M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z'],
  other: [PAGE, 'M10 13a2 2 0 1 1 2 2v1M12 18.500h.01'],
};
const CROSS = ['M7 7l10 10M17 7L7 17'];

function sizeText(bytes) {
  if (bytes === null) return '';
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes, i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1) || p;
const plural = (n) => `${n} file${n === 1 ? '' : 's'}`;
const isActive = (f) => f.status === 'queued' || f.status === 'running';
const targetsOf = (ext) => targetsByExt.get(ext) || [];
const groupKey = (f) => (f.group && targetsOf(f.ext).length ? f.group : 'other');
const members = (key) => [...files.values()].filter((f) => groupKey(f) === key);

// The formats a group offers: those every file can become, or already is.
function optionsFor(key) {
  const exts = [...new Set(members(key).map((f) => f.ext))];
  const all = new Map();
  for (const ext of exts) for (const t of targetsOf(ext)) if (!all.has(t.ext)) all.set(t.ext, t);
  return [...all.values()].filter((t) => exts.every((ext) => ext === t.ext || targetsOf(ext).some((o) => o.ext === t.ext)));
}

function formatFor(key) {
  const options = optionsFor(key);
  if (!options.some((t) => t.ext === chosen.get(key))) chosen.set(key, options[0]?.ext);
  return options.find((t) => t.ext === chosen.get(key)) || null;
}

const targetOf = (f) => (groupKey(f) === 'other' ? null : formatFor(groupKey(f)));
const canConvert = (f) => { const t = targetOf(f); return !!t && t.ext !== f.ext && f.locked !== 'unsupported' && f.locked !== 'engine'; };
const isReady = (f) => (f.status === 'pending' || f.status === 'cancelled') && canConvert(f);

/* ---------- rows ---------- */

function makeRow(f) {
  f.statusEl = h('div', { class: 'status' });
  f.trailing = h('div');
  const icon = h('span');
  icon.append(svg(ICONS[f.group] || ICONS.other));
  icon.firstChild.classList.add('file-icon');
  const format = f.ext === 'folder' ? 'Folder' : f.ext.toUpperCase();
  f.el = h('li', { class: 'file' }, icon,
    h('div', {}, h('div', { class: 'file-name', title: f.path, text: f.name }), h('div', { class: 'file-meta', text: [sizeText(f.size), format].filter(Boolean).join(' · ') })),
    f.trailing, f.statusEl);
}

const text = (value, className = '') => h('span', { class: `text ${className}`, text: value });
const button = (label, onclick, props = {}) => h('button', { type: 'button', class: 'btn small', text: label, onclick, ...props });

function passwordForm(f, message, className, action) {
  const id = `pw-${f.id}`;
  const input = h('input', {
    id, type: 'password', autocomplete: 'off', maxlength: '4096', 'aria-label': `Password for ${f.name}`, placeholder: 'Password', 'data-key': id,
    oninput: (e) => { f.password = e.target.value; },
    onkeydown: (e) => { if (e.key === 'Enter' && f.password) start([f]); },
  });
  input.value = f.password;
  return [text(message, `grow ${className}`), input, action && button('Unlock and convert', () => { if (f.password) start([f]); else input.focus(); }, { 'data-key': `go-${f.id}` })];
}

function progressBar(f) {
  const fill = h('i');
  const bar = h('div', { class: 'progress', role: 'progressbar', 'aria-label': `Converting ${f.name}`, 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill);
  f.bar = bar;
  f.percent = h('span', { class: 'percent' });
  return [bar, f.percent];
}

function showProgress(f) {
  const known = f.progress !== null && f.progress !== undefined;
  const percent = known ? Math.round(f.progress * 100) : null;
  f.bar.classList.toggle('indeterminate', !known);
  f.bar.firstChild.style.width = known ? `${percent}%` : '';
  if (known) f.bar.setAttribute('aria-valuenow', percent);
  else f.bar.removeAttribute('aria-valuenow');
  f.percent.textContent = known ? `${percent}%` : '';
}

function statusContent(f) {
  const target = targetOf(f);
  switch (f.status) {
    case 'queued': return [text(f.cancelling ? 'Cancelling…' : 'Waiting…', 'muted')];
    case 'running': return [text(f.cancelling ? 'Cancelling…' : 'Converting', 'muted'), ...progressBar(f)];
    case 'done': {
      const [first] = f.outputs;
      const saved = f.outputs.length === 1 ? `Saved as ${nameOf(first)}` : `Saved ${plural(f.outputs.length)}`;
      const act = (fn) => async () => { if (!(await fn(first))) notice(`${nameOf(first)} is no longer there.`); };
      return [text(saved, 'grow ok-text'), h('span', { class: 'buttons' },
        button('Open', act(api.openFile), { 'aria-label': `Open ${nameOf(first)}`, 'data-key': `open-${f.id}` }),
        button('Show in folder', act(api.showInFolder), { 'aria-label': `Show ${nameOf(first)} in folder`, 'data-key': `show-${f.id}` }))];
    }
    case 'failed': return [text(f.error, 'grow error-text'), button('Retry', () => start([f]), { 'aria-label': `Retry ${f.name}`, 'data-key': `retry-${f.id}` })];
    case 'password': return passwordForm(f, f.error, 'error-text', true);
    case 'skipped': return [text(`Already ${f.ext.toUpperCase()}, so it is left as it is.`, 'muted')];
    default: break;
  }
  const cancelled = f.status === 'cancelled' ? [text('Cancelled', 'muted')] : [];
  if (groupKey(f) === 'other') return [text(f.group ? 'No converter for this kind of file is installed.' : 'Kumquat cannot convert this kind of file.', 'muted')];
  if (f.locked === 'unsupported') return [text("This file's protection is not supported.", 'error-text')];
  if (f.locked === 'engine') return [text('This file is protected, and the tool that opens protected files is not installed.', 'error-text')];
  if (target && target.ext === f.ext) return [text(`Already ${target.label}, so it is left as it is.`, 'muted')];
  if (f.locked === 'needed') return [...cancelled, ...passwordForm(f, 'This file is protected. Type its password:', '', false)];
  return cancelled;
}

// The status line is rebuilt only when what it says changes, so typing and focus survive progress updates.
function updateRow(f) {
  const active = isActive(f);
  const key = JSON.stringify([f.status, f.error, f.outputs, f.cancelling, f.locked, groupKey(f), targetOf(f)?.ext === f.ext]);
  if (key !== f.drawn) {
    f.drawn = key;
    f.bar = null;
    f.statusEl.replaceChildren(...statusContent(f).filter(Boolean));
    const trailing = active
      ? button('Cancel', () => cancel(f), { 'aria-label': `Cancel ${f.name}`, 'data-key': `x-${f.id}`, disabled: f.cancelling })
      : h('button', { type: 'button', class: 'btn quiet icon-only', 'aria-label': `Remove ${f.name}`, title: 'Remove from the list', 'data-key': `x-${f.id}`, onclick: () => remove(f) }, svg(CROSS));
    f.trailing.replaceChildren(trailing);
  }
  if (f.bar) showProgress(f);
}

/* ---------- groups ---------- */

function chooser(key) {
  const options = optionsFor(key);
  const current = formatFor(key);
  if (!current) return h('p', { class: 'file-meta', text: 'These files cannot become one common format. Remove some of them.' });
  const all = expanded.has(key);
  let shown = all ? options : options.slice(0, SHOWN);
  if (!shown.includes(current)) shown = [...shown.slice(0, SHOWN - 1), current];
  const locked = members(key).some(isActive);

  const pick = (ext) => {
    chosen.set(key, ext);
    for (const f of members(key)) if (['done', 'failed', 'password', 'skipped'].includes(f.status)) Object.assign(f, { status: 'pending', outputs: [], error: null });
    render();
  };
  const radios = shown.map((t) => h('button', {
    type: 'button', class: 'btn format', role: 'radio', 'aria-checked': String(t === current), tabindex: t === current ? '0' : '-1', disabled: locked,
    'data-key': `fmt-${key}-${t.ext}`, onclick: () => pick(t.ext),
    onkeydown: (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = shown[(shown.indexOf(t) + step + shown.length) % shown.length];
      pick(next.ext);
      document.querySelector(`[data-key="fmt-${key}-${next.ext}"]`)?.focus();
    },
  }, h('b', { text: t.label }), h('span', { text: t.sub })));

  const more = options.length > SHOWN && h('button', {
    type: 'button', class: 'btn quiet more', 'aria-expanded': String(all), 'data-key': `more-${key}`, text: all ? 'Fewer' : `More (${options.length - shown.length})`,
    onclick: () => { if (all) expanded.delete(key); else expanded.add(key); render(); },
  });
  return h('div', { class: 'chooser' }, h('div', { class: 'formats', role: 'radiogroup', 'aria-label': `Convert ${GROUPS[key]} to` }, ...radios), more);
}

function render() {
  const focused = document.activeElement?.getAttribute('data-key');
  const sections = [];
  for (const key of Object.keys(GROUPS)) {
    const list = members(key);
    if (!list.length) continue;
    const head = h('div', { class: 'group-head' },
      h('h2', { id: `group-${key}` }, `${GROUPS[key]} `, h('span', { class: 'count', text: `(${list.length})` })),
      key !== 'other' && chooser(key));
    for (const f of list) updateRow(f);
    sections.push(h('section', { class: 'group', 'aria-labelledby': `group-${key}` }, head, h('ul', {}, ...list.map((f) => f.el))));
  }
  const main = $('main');
  const scroll = main.scrollTop;
  $('groups').replaceChildren(...sections);
  main.scrollTop = scroll;
  renderChrome();
  if (focused && document.activeElement?.getAttribute('data-key') !== focused) document.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}

/* ---------- header, bottom bar ---------- */

const OFFICE_GROUPS = new Set(['doc', 'sheet', 'slide']);

function renderChrome() {
  const list = [...files.values()];
  const empty = !list.length;
  $('empty').hidden = !empty;
  $('bottom').hidden = empty;
  for (const id of ['add-files', 'add-folder', 'clear']) $(id).hidden = empty;
  const active = list.filter(isActive);
  $('clear').disabled = active.length > 0;

  const office = !state.engines.soffice && list.some((f) => OFFICE_GROUPS.has(f.group));
  $('office-banner').hidden = !office;
  if (office) $('office-banner').textContent = state.texts?.officeBanner || 'LibreOffice is not installed, so some formats are missing for office files. Install it from Discover, then start Kumquat again. Details are in Settings.';

  const ready = list.filter(isReady);
  const convert = $('convert');
  convert.disabled = !ready.length;
  convert.textContent = ready.length ? `Convert ${plural(ready.length)}` : active.length ? 'Converting…' : 'Convert';
  $('cancel-all').hidden = !active.length;

  const done = list.filter((f) => f.status === 'done').length;
  const failed = list.filter((f) => f.status === 'failed').length;
  const locked = list.filter((f) => f.status === 'password').length;
  const parts = [done && `${done} converted`, failed && `${failed} failed`, locked && `${locked} need${locked === 1 ? 's' : ''} a password`, active.length && `${active.length} to go`];
  $('summary').textContent = parts.filter(Boolean).join(' · ');
}

function renderSaveTo() {
  const options = [h('option', { value: NEXT_TO, text: 'Next to the original' })];
  if (state.outDir) options.push(h('option', { value: 'dir', text: `Folder: ${nameOf(state.outDir)}` }));
  options.push(h('option', { value: CHOOSE, text: 'Choose a folder…' }));
  $('save-to').replaceChildren(...options);
  $('save-to').value = state.outDir ? 'dir' : NEXT_TO;
  $('save-to').title = state.outDir || '';
}

let noticeTimer = null;
function notice(message) {
  $('notice').textContent = message;
  $('notice').hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 6000);
}

// What an error thrown across IPC says, without Electron's wrapping.
const messageOf = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '');

/* ---------- actions ---------- */

// -> the files of `paths` that are in the list now
async function addPaths(paths) {
  if (!paths.length) return [];
  const { files: found } = await api.describe(paths);
  const unknown = new Map();
  for (const f of found) if (!targetsByExt.has(f.ext)) unknown.set(f.ext, f.path);
  await Promise.all([...unknown].map(async ([ext, path]) => targetsByExt.set(ext, await api.targetsFor([path]))));
  const added = found.map((info) => {
    let f = files.get(info.path);
    if (!f) {
      f = { ...info, id: `f${++nextId}`, status: 'pending', progress: null, outputs: [], error: null, password: '' };
      makeRow(f);
      files.set(f.path, f);
      byId.set(f.id, f);
    } else if (!isActive(f)) Object.assign(f, info, { status: 'pending', outputs: [], error: null });
    return f;
  });
  if (found.length < paths.length) notice('Some items could not be read and were left out.');
  render();
  return added;
}

// One addition at a time, so two that arrive together do not get in each other's way.
let adding = Promise.resolve();
function add(paths, to = null) {
  adding = adding.then(async () => {
    const added = await addPaths(paths);
    if (!to) return;
    for (const f of added) if (optionsFor(groupKey(f)).some((t) => t.ext === to)) chosen.set(groupKey(f), to);
    render();
    const wanted = added.filter((f) => isReady(f) && targetOf(f).ext === to);
    // A file that is already in the format asked for is skipped: it must not be turned into whatever its group offers first.
    const same = added.filter((f) => !isActive(f) && f.ext === to);
    for (const f of same) f.status = 'skipped';
    render();
    const not = added.filter((f) => !isActive(f) && !wanted.includes(f) && f.ext !== to);
    const who = (list) => (list.length === 1 ? list[0].name : plural(list.length));
    const messages = [
      same.length && `${who(same)} ${same.length === 1 ? 'is' : 'are'} already ${to.toUpperCase()} and left as ${same.length === 1 ? 'it is' : 'they are'}.`,
      not.length && `${who(not)} cannot be converted to ${to.toUpperCase()}.`,
    ].filter(Boolean);
    if (messages.length) notice(messages.join(' '));
    if (wanted.length) await start(wanted);
  }).catch((e) => notice(messageOf(e)));
  return adding;
}

async function start(list) {
  const items = list.filter((f) => !isActive(f) && canConvert(f)).map((f) => ({ id: f.id, path: f.path, to: targetOf(f).ext, password: f.password || undefined }));
  if (!items.length) return;
  for (const { id } of items) Object.assign(byId.get(id), { status: 'queued', progress: null, outputs: [], error: null, cancelling: false, password: '' });
  render();
  try {
    await api.convert({ items, outDir: state.outDir });
  } catch (e) {
    for (const { id } of items) Object.assign(byId.get(id), { status: 'failed', error: messageOf(e) });
    render();
  }
}

function cancel(f) {
  f.cancelling = true;
  api.cancel(f.id);
  render();
}

function remove(f) {
  const list = [...document.querySelectorAll('.file')];
  const index = list.indexOf(f.el);
  files.delete(f.path);
  byId.delete(f.id);
  render();
  const rows = document.querySelectorAll('.file');
  (rows[Math.min(index, rows.length - 1)]?.querySelector('button') || $('choose-files')).focus();
}

api.onJob((job) => {
  const f = byId.get(job.id);
  if (!f) return;
  const changed = f.status !== job.state;
  Object.assign(f, { status: job.state, progress: job.progress, outputs: job.outputs, error: job.error });
  if (!isActive(f)) f.cancelling = false;
  if (!changed) { updateRow(f); return; }
  render();
  if (job.state === 'password') $(`pw-${f.id}`)?.focus();
});

const pickAndAdd = (pick) => async () => { add(await pick()); };
for (const id of ['add-files', 'choose-files']) $(id).addEventListener('click', pickAndAdd(api.pickFiles));
for (const id of ['add-folder', 'choose-folder']) $(id).addEventListener('click', pickAndAdd(api.pickFolder));
$('clear').addEventListener('click', () => { files.clear(); byId.clear(); chosen.clear(); expanded.clear(); render(); $('choose-files').focus(); });
$('convert').addEventListener('click', () => start([...files.values()].filter(isReady)));
$('cancel-all').addEventListener('click', () => {
  for (const f of files.values()) if (isActive(f)) f.cancelling = true;
  api.cancelAll();
  render();
});

$('save-to').addEventListener('change', async () => {
  const { value } = $('save-to');
  let dir = state.outDir;
  if (value === NEXT_TO) dir = null;
  else if (value === CHOOSE) dir = (await api.pickOutputDir()) || state.outDir;
  if (dir !== state.outDir) {
    try { await api.setOutDir(dir); state.outDir = dir; } catch (e) { notice(messageOf(e)); }
  }
  renderSaveTo();
});

document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
document.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  const dropped = Array.from(e.dataTransfer?.files || []);
  if (dropped.length) add(api.pathsOf(dropped));
});

/* ---------- settings ---------- */

const ENGINES = [
  ['soffice', 'LibreOffice', 'Office documents'], ['ffmpeg', 'FFmpeg', 'Video and audio'], ['pandoc', 'Pandoc', 'Text documents and e-books'],
  ['pdf', 'PDF tools', 'PDF to Word, Excel and PowerPoint'], ['ocr', 'Text recognition', 'Scanned PDFs'], ['unlock', 'Unlock tool', 'Protected files'],
  ['heic', 'HEIC tool', 'Saving iPhone-style pictures'], ['sevenZip', '7-Zip', 'Archives'],
];

function renderSettings() {
  $('menu-toggle').checked = state.menuInstalled;
  $('menu-choice').hidden = state.menuFromPackage;
  $('menu-package').hidden = !state.menuFromPackage;
  $('engines').replaceChildren(...ENGINES.map(([key, name, what]) => h('li', {},
    h('span', {}, name, h('small', { text: what })),
    h('span', { class: `state ${state.engines[key] ? 'ok-text' : 'missing'}`, text: state.engines[key] ? 'Found' : 'Not found', title: state.engines[key] || '' }))));
  const help = officeHelp();
  $('office-help').hidden = !help;
  if (help) {
    $('office-help').replaceChildren(
      ...help.paragraphs.map((value) => h('p', { text: value })), ...help.commands.map((value) => h('code', { text: value })));
  }
  // An edition with its own name and words (Kumquat Lite) gives them in getState().
  const name = state.texts?.name || 'Kumquat';
  if (state.texts) {
    document.title = name;
    document.querySelector('h1').textContent = name;
    $('menu-package').textContent = state.texts.menu;
  }
  $('version').textContent = `${name} ${state.version}`;
}

// What to say about missing converters, or null.
function officeHelp() {
  if (state.texts) return state.texts.help;
  if (state.engines.soffice) return null;
  return {
    paragraphs: [
      'Without LibreOffice, Office files cannot be made into PDF with their layout kept, older formats (DOC, XLS, PPT) cannot be read or saved properly, and presentations cannot be converted.',
      'Install “LibreOffice” from Discover, or with one of these commands:'],
    commands: ['sudo apt install libreoffice', 'sudo dnf install libreoffice', 'sudo pacman -S libreoffice-fresh'],
  };
}

async function refresh() {
  state = await api.getState();
  renderSettings();
  renderSaveTo();
  renderChrome();
}

const settingsOpen = () => !$('settings').hidden;
function toggleSettings(open) {
  $('settings').hidden = !open;
  $('settings-button').setAttribute('aria-expanded', String(open));
  $('menu-error').hidden = true;
  if (open) refresh().then(() => (state.menuFromPackage ? $('settings') : $('menu-toggle')).focus());
}
$('settings-button').append(svg(['M4 7h9M19 7h1M4 17h1M11 17h9', 'M16 4.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM8 14.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z']));
$('settings-button').addEventListener('click', () => toggleSettings(!settingsOpen()));
document.addEventListener('pointerdown', (e) => { if (settingsOpen() && !$('settings').contains(e.target) && !$('settings-button').contains(e.target)) toggleSettings(false); });
$('settings').addEventListener('focusout', (e) => { if (e.relatedTarget && !$('settings').contains(e.relatedTarget) && e.relatedTarget !== $('settings-button')) toggleSettings(false); });
$('menu-toggle').addEventListener('change', async () => {
  $('menu-error').hidden = true;
  try {
    await api.setMenuInstalled($('menu-toggle').checked);
    await refresh();
  } catch (e) {
    await refresh();
    $('menu-error').textContent = `The menu could not be changed: ${messageOf(e)}`;
    $('menu-error').hidden = false;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && settingsOpen()) { toggleSettings(false); $('settings-button').focus(); }
  if (!e.ctrlKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'o') { e.preventDefault(); pickAndAdd(e.shiftKey ? api.pickFolder : api.pickFiles)(); }
  if (key === 'q' || key === 'w') { e.preventDefault(); window.close(); }
});

api.onAddFiles(({ paths, to }) => add(paths, to));
render();
refresh();

// SPDX-License-Identifier: AGPL-3.0-or-later
// How big an Office or OpenDocument file shows each of its pictures: for every picture part, the width and height in inches that the whole picture
// has to cover, at the largest place it is used. A picture is left out when any place that uses it could not be read (a chart, a group, a tiled fill,
// a legacy drawing), so the caller never scales a picture below what one of its uses needs.
const path = require('path');

const EMU = 914400;
// Attributes cannot hold '<', so a stray '<' ends the match and a crafted part cannot make the scan quadratic.
const TAG = /<(\/?)([\w.-]+(?::[\w.-]+)?)([^<>]*?)(\/?)>/g;
const UNITS = new Set(['w:drawing', 'p:pic', 'p:sp', 'p:bg', 'xdr:pic', 'xdr:sp']);
const GROUPS = new Set(['p:grpSp', 'xdr:grpSp', 'wpg:wgp']);
const INCHES = { in: 1, cm: 1 / 2.54, mm: 1 / 25.4, pt: 1 / 72, px: 1 / 96 };

const attr = (text, name) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(text)?.[1];
const inches = (value) => {
  const m = /^(\d*\.?\d+)(in|cm|mm|pt|px)$/.exec(value || '');
  return m ? Number(m[1]) * INCHES[m[2]] : null;
};
const decoded = (target) => { try { return decodeURI(target); } catch { return target; } };

function relationships(owner, xml) {
  const refs = [];
  for (const m of xml.matchAll(/<Relationship\b[^<>]*>/g)) {
    const target = attr(m[0], 'Target');
    const id = attr(m[0], 'Id');
    if (!target || !id || attr(m[0], 'TargetMode') === 'External') continue;
    const part = target.startsWith('/') ? target.slice(1) : path.posix.join(path.posix.dirname(owner), decoded(target));
    refs.push({ id, part: path.posix.normalize(part) });
  }
  return refs;
}

function scanOoxml(owner, xml, refs, slide, found) {
  const units = [];
  let groups = 0;
  const finish = (unit) => {
    for (const { part, key } of unit.blips) {
      found.seen.add(key);
      const size = unit.name === 'w:drawing' ? unit.extent : unit.name === 'p:bg' ? slide : unit.ext;
      if (unit.blips.length === 1 && size && !unit.tile && !unit.grouped && unit.kx > 0.01 && unit.ky > 0.01) found.use(part, size.width / unit.kx, size.height / unit.ky);
      else found.unknown.add(part);
    }
  };
  for (const [, closing, name, attrs, selfClosing] of xml.matchAll(TAG)) {
    const unit = units[units.length - 1];
    if (closing) {
      if (GROUPS.has(name)) groups--;
      if (unit && unit.name === name) finish(units.pop());
      continue;
    }
    if (GROUPS.has(name) && !selfClosing) { groups++; if (unit) unit.grouped = true; }
    if (UNITS.has(name)) units.push({ name, blips: [], extent: null, ext: null, tile: false, grouped: groups > 0, kx: 1, ky: 1 });
    else if (name === 'a:blip' && attr(attrs, 'r:embed')) {
      const id = attr(attrs, 'r:embed');
      const ref = refs.find((r) => r.id === id);
      if (!ref) continue;
      if (unit) unit.blips.push({ part: ref.part, key: `${owner}#${id}` });
      else { found.seen.add(`${owner}#${id}`); found.unknown.add(ref.part); }
    } else if (unit && name === 'wp:extent') unit.extent = { width: Number(attr(attrs, 'cx')) / EMU, height: Number(attr(attrs, 'cy')) / EMU };
    else if (unit && name === 'a:ext' && attr(attrs, 'cx') && !unit.ext) unit.ext = { width: Number(attr(attrs, 'cx')) / EMU, height: Number(attr(attrs, 'cy')) / EMU };
    else if (unit && name === 'a:tile') unit.tile = true;
    else if (unit && name === 'a:srcRect') {
      const cut = (side) => (Number(attr(attrs, side)) || 0) / 100000;
      unit.kx = 1 - cut('l') - cut('r');
      unit.ky = 1 - cut('t') - cut('b');
    }
    if (selfClosing && UNITS.has(name)) finish(units.pop());
  }
}

function scanOdf(xml, found) {
  const frames = [];
  for (const [, closing, name, attrs] of xml.matchAll(TAG)) {
    if (closing) { if (name === 'draw:frame') frames.pop(); continue; }
    if (name === 'draw:frame') frames.push({ width: inches(attr(attrs, 'svg:width')), height: inches(attr(attrs, 'svg:height')) });
    const href = attr(attrs, 'xlink:href');
    if (!href) continue;
    const frame = frames[frames.length - 1];
    if (name === 'draw:image' && frame?.width && frame.height) found.use(href, frame.width, frame.height);
    else found.unknown.add(href);
  }
}

const OOXML_PARTS = /^(word\/(document|header\d*|footer\d*|footnotes|endnotes)|ppt\/(slides|slideLayouts|slideMasters|notesSlides|notesMasters)\/[^/]+|xl\/drawings\/drawing\d+)\.xml$/;

// Map of picture part name to { width, height }. `readText(name)` gives a part's text; it may throw for a part that is too big to read, which
// leaves every picture at its own size.
async function pictureSizes(names, readText, odf) {
  const sizes = new Map();
  const found = { seen: new Set(), unknown: new Set(), refs: new Map(), use(part, width, height) {
    const had = sizes.get(part) || { width: 0, height: 0 };
    sizes.set(part, { width: Math.max(had.width, width), height: Math.max(had.height, height) });
  } };
  try {
    if (odf) {
      for (const name of ['content.xml', 'styles.xml']) if (names.includes(name)) scanOdf(await readText(name), found);
    } else {
      const presentation = names.includes('ppt/presentation.xml') ? await readText('ppt/presentation.xml') : '';
      const sld = /<p:sldSz\b[^>]*>/.exec(presentation)?.[0];
      const slide = sld && { width: Number(attr(sld, 'cx')) / EMU, height: Number(attr(sld, 'cy')) / EMU };
      const used = new Map();
      for (const name of names.filter((n) => n.endsWith('.rels'))) {
        const owner = path.posix.join(path.posix.dirname(path.posix.dirname(name)), path.posix.basename(name, '.rels'));
        const refs = relationships(owner === '.' ? '' : owner, await readText(name));
        used.set(owner, refs);
        for (const ref of refs) found.refs.set(ref.part, [...(found.refs.get(ref.part) || []), `${owner}#${ref.id}`]);
      }
      for (const name of names.filter((n) => OOXML_PARTS.test(n))) scanOoxml(name, await readText(name), used.get(name) || [], slide, found);
      for (const part of [...sizes.keys()]) if (found.refs.get(part)?.some((key) => !found.seen.has(key))) found.unknown.add(part);
    }
  } catch (e) {
    if (e.message === 'This file is too large to compress') return new Map();
    throw e;
  }
  for (const part of found.unknown) sizes.delete(part);
  return sizes;
}

module.exports = { pictureSizes };

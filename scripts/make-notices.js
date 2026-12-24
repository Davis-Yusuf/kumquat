#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Writes THIRD_PARTY_NOTICES.md from scripts/engines.json, package-lock.json, node_modules and the bundled Python.
// Run it after `npm run engines`:   npm run notices
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PINS = require('./engines.json');
const lock = require('../package-lock.json');
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

const MINOR = PINS.python.version.split('.').slice(0, 2).join('.');
const SITE = path.join(ROOT, 'vendor', 'engines', 'python', 'lib', `python${MINOR}`, 'site-packages');

// Licences for packages whose metadata states none, or states the whole text.
const PY_LICENCE = {
  pymupdf: 'AGPL-3.0-or-later or Artifex commercial',
  omegaconf: 'BSD-3-Clause',
  'opencv-python-headless': 'Apache-2.0',
  pillow: 'MIT-CMU',
  'pillow-heif': 'BSD-3-Clause',
  protobuf: 'BSD-3-Clause',
  pyclipper: 'MIT',
  shapely: 'BSD-3-Clause',
};

function pythonLicence({ name, version }) {
  if (PY_LICENCE[name.toLowerCase().replace(/_/g, '-')]) return PY_LICENCE[name.toLowerCase().replace(/_/g, '-')];
  const norm = (s) => s.toLowerCase().replace(/[-_.]+/g, '_');
  const dir = fs.readdirSync(SITE).find((d) => norm(d) === norm(`${name}-${version}.dist-info`));
  const head = dir ? fs.readFileSync(path.join(SITE, dir, 'METADATA'), 'utf8').split('\n\n')[0] : '';
  const stated = /^License-Expression: (.+)$/m.exec(head) || /^License: (.{1,60})$/m.exec(head);
  if (!stated) throw new Error(`No licence known for the Python package ${name}; add it to PY_LICENCE`);
  return stated[1].trim();
}

// What electron-builder leaves out of the package (package.json, build.files).
const NOT_SHIPPED = /sharp-wasm32|@emnapi\/|(win32|darwin|android|linuxmusl|musl|arm64|linux-arm|ppc64|riscv64|s390x|wasm32|ia32|freebsd)/;

function npmRows() {
  const rows = new Map();
  for (const [where, entry] of Object.entries(lock.packages)) {
    if (!where || entry.dev || entry.devOptional || NOT_SHIPPED.test(where)) continue;
    const pkg = readJson(path.join(ROOT, where, 'package.json'));
    if (!pkg) {
      if (entry.optional || entry.peer) continue;
      throw new Error(`${where} is not installed; run npm ci first`);
    }
    const licence = [].concat(pkg.license || pkg.licenses || 'see its folder').map((l) => (typeof l === 'string' ? l : l.type)).join(', ');
    const repo = (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || pkg.homepage || '')
      .replace(/^git\+/, '').replace(/^(git|ssh):\/\/(git@)?/, 'https://').replace(/\.git$/, '').replace(/^github:/, '');
    const url = /^https?:/.test(repo) ? repo : repo ? `https://github.com/${repo}` : `https://www.npmjs.com/package/${pkg.name}`;
    rows.set(`${pkg.name}@${pkg.version}`, { licence, url });
  }
  return [...rows].sort(([a], [b]) => a.localeCompare(b));
}

const electron = readJson(path.join(ROOT, 'node_modules', 'electron', 'package.json')).version;
const gh = 'https://github.com';
const rows = npmRows();

const md = `# Third-party notices

Kumquat is licensed under the [GNU AGPL v3 or later](LICENSE). This file is written by \`npm run notices\`; do not edit it by hand.

## Origin of the code

The conversion code of Kumquat (\`src/features/conversion\`, \`src/shared\`, \`python\`) comes from
[Pomelo](${gh}/zzvimalzz/pomelo), AGPL-3.0-or-later, and has been changed for Linux.

## Programs shipped with Kumquat

| Program | Licence | Source code | Build shipped |
| --- | --- | --- | --- |
| Electron ${electron} (with Chromium and Node.js) | MIT; the notices of its parts are in \`LICENSES.chromium.html\` beside the program | ${gh}/electron/electron/tree/v${electron} | ${gh}/electron/electron/releases/tag/v${electron} |
| FFmpeg and ffprobe, jellyfin-ffmpeg ${PINS.ffmpeg.version} | GPL-3.0-or-later (built with x264, x265 and other libraries) | ${gh}/jellyfin/jellyfin-ffmpeg/archive/refs/tags/v${PINS.ffmpeg.version}.tar.gz | ${PINS.ffmpeg.url} |
| 7-Zip ${PINS.sevenZip.version} | LGPL-2.1-or-later, parts BSD-2-Clause and BSD-3-Clause, with the unRAR restriction below | ${gh}/ip7z/7zip/releases/download/${PINS.sevenZip.version}/7z${PINS.sevenZip.version.replace('.', '')}-src.tar.xz | ${PINS.sevenZip.url} |
| Pandoc ${PINS.pandoc.version} | GPL-2.0-or-later | ${gh}/jgm/pandoc/archive/refs/tags/${PINS.pandoc.version}.tar.gz | ${PINS.pandoc.url} |
| CPython ${PINS.python.version}, python-build-standalone ${PINS.python.release} | PSF-2.0; the libraries built into it have their own licences | ${gh}/astral-sh/python-build-standalone/tree/${PINS.python.release} | ${PINS.python.url} |

The licence texts of FFmpeg, 7-Zip and Pandoc are in \`resources/engines/licenses\`; Python's is in
\`resources/engines/python/lib/python${MINOR}/LICENSE.txt\`. LibreOffice is not shipped: Kumquat uses the one installed on the system.

**unRAR restriction.** 7-Zip reads RAR archives with code derived from unRAR. That code may be used to read RAR archives, but not to
develop a RAR (WinRAR) compatible archiver or to re-create the RAR compression algorithm.

## Python packages

Each package's own licence files are in its \`.dist-info\` folder under \`resources/engines/python\`.

| Package | Version | Licence | Source |
| --- | --- | --- | --- |
${PINS.pythonPackages.map((p) => `| ${p.name} | ${p.version} | ${pythonLicence(p)} | https://pypi.org/project/${p.name}/${p.version}/#files |`).join('\n')}

Some wheels carry other libraries: PyMuPDF holds MuPDF (AGPL-3.0, ${gh}/ArtifexSoftware/mupdf); pillow-heif holds libheif and libde265
(LGPL-3.0, ${gh}/strukturag) and the x265 encoder (GPL-2.0-or-later, ${gh}/Multicorewareinc/x265); opencv-python-headless holds FFmpeg
(LGPL-2.1-or-later, https://ffmpeg.org) and others listed in its \`LICENSE-3RD-PARTY.txt\`; Shapely holds GEOS (LGPL-2.1,
${gh}/libgeos/geos); lxml holds libxml2 and libxslt (MIT); NumPy holds OpenBLAS (BSD-3-Clause) and the GCC runtime (GPL-3.0 with the GCC
exception). RapidOCR's wheel holds the PP-OCR models of PaddleOCR (Apache-2.0, ${gh}/PaddlePaddle/PaddleOCR).

## npm packages (${rows.length})

The production dependencies as packaged for x86_64 Linux. Each package's licence text is in its folder inside the app. libvips
(\`@img/sharp-libvips-linux-x64\`) and \`libheif-js\` are LGPL; their source is at the linked repositories.

| Package | Licence |
| --- | --- |
${rows.map(([id, r]) => `| [${id}](${r.url}) | ${r.licence} |`).join('\n')}
`;

fs.writeFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), md);
console.log(`THIRD_PARTY_NOTICES.md written: ${PINS.pythonPackages.length} Python packages, ${rows.length} npm packages`);

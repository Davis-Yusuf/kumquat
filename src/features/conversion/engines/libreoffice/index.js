// SPDX-License-Identifier: AGPL-3.0-or-later
// LibreOffice (MPL-2.0), used when installed: high-fidelity Office and OpenDocument conversion, run headless as a separate process.
// Flatpak and Snap builds run in a sandbox with a /tmp of their own, so for them the work happens in a folder they can see.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { OFFICE } = require('../../catalog/formats');
const { uniquePath } = require('../../engine-kit/outputs');
const { run } = require('../../engine-kit/run');
const { currentContext } = require('../../engine-kit/context');
const { acquireProfile } = require('./profiles');
const { withTempDir } = require('#shared/node/fs');
const { cacheDir, profileUrl } = require('#shared/node/paths');
const { where, findProgram, isProgram } = require('#shared/node/which');

const FLATPAK_ID = 'org.libreoffice.LibreOffice';
const SNAP = '/snap/bin/libreoffice';

const SO_TO = { doc: ['pdf', 'docx', 'doc', 'rtf', 'odt'], sheet: ['xlsx', 'xls', 'ods', 'pdf'], slide: ['pptx', 'ppt', 'pdf'] };
const SO_FILTER = { docx: 'docx:MS Word 2007 XML', doc: 'doc:MS Word 97', rtf: 'rtf:Rich Text Format', odt: 'odt:writer8',
  xlsx: 'xlsx:Calc MS Excel 2007 XML', xls: 'xls:MS Excel 97', ods: 'ods:calc8',
  pptx: 'pptx:Impress MS PowerPoint 2007 XML', ppt: 'ppt:MS PowerPoint 97', pdf: 'pdf' };

const soGroup = (from) => Object.keys(OFFICE).find((g) => OFFICE[g].includes(from));

// /opt/libreoffice25.8/program and the like, newest first.
function optDirs() {
  try { return fs.readdirSync('/opt').filter((n) => n.startsWith('libreoffice')).sort().reverse().map((n) => path.join('/opt', n, 'program')); } catch { return []; }
}

function detect() {
  const system = findProgram(['soffice'], ['/usr/lib/libreoffice/program', '/usr/lib64/libreoffice/program', ...optDirs()]);
  const flatpaks = ['/var/lib/flatpak', path.join(os.homedir(), '.local/share/flatpak')].map((r) => path.join(r, 'exports/bin', FLATPAK_ID));
  return system || [SNAP, ...flatpaks].find(isProgram) || null;
}

// The folder the sandboxed build can see, or null for an ordinary one.
function sandboxRoot(soffice) {
  if (path.basename(soffice) === FLATPAK_ID) return cacheDir();
  if (soffice.startsWith('/snap/')) return path.join(os.homedir(), 'snap/libreoffice/common/kumquat');   // a snap cannot see dot folders
  return null;
}

async function soffice(exe, slot, src, to, extra, work) {
  const root = sandboxRoot(exe);
  const profiles = root || cacheDir();
  fs.mkdirSync(profiles, { recursive: true, mode: 0o700 });
  let input = src;
  if (root) {                                          // the source may be somewhere the sandbox cannot see, such as /tmp
    fs.mkdirSync(path.join(work, 'in'));
    input = path.join(work, 'in', path.basename(src));
    fs.copyFileSync(src, input);
  }
  const args = [`-env:UserInstallation=${profileUrl(slot, profiles)}`, '--headless', '--norestore', ...extra, '--convert-to', SO_FILTER[to], '--outdir', work, input];
  if (path.basename(exe) !== FLATPAK_ID) return run(exe, args, { timeout: 300000 });
  return run(where('flatpak') || '/usr/bin/flatpak', ['run', `--filesystem=${profiles}`, FLATPAK_ID, ...args], { timeout: 300000 });
}

module.exports = {
  name: 'libreoffice',
  detect: () => ({ soffice: detect() }),
  supports(from, to, engines) {
    if (!engines.soffice || from === to) return false;
    if (from === 'pdf') return to === 'pptx';                  // PDF opens in Impress as editable slides (text boxes)
    const g = soGroup(from);
    return !!g && SO_TO[g].includes(to);
  },
  async run({ src, from, to, dir, base, engines }) {
    const root = sandboxRoot(engines.soffice);
    const { slot, release } = await acquireProfile(root || cacheDir(), currentContext()?.signal);
    try {
      return await withTempDir(async (work) => {
        await soffice(engines.soffice, slot, src, to, from === 'pdf' ? ['--infilter=impress_pdf_import'] : [], work);
        const made = fs.readdirSync(work).find((f) => f.toLowerCase().endsWith('.' + to));
        if (!made) throw new Error('LibreOffice produced no output');
        const out = uniquePath(dir, base, to);
        fs.copyFileSync(path.join(work, made), out, fs.constants.COPYFILE_EXCL);
        return [out];
      }, root ? path.join(root, 'tmp') : undefined);
    } finally { release(); }
  },
};

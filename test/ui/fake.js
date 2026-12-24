// SPDX-License-Identifier: AGPL-3.0-or-later
// Stand-ins for the conversion feature and the conversion process, so the window can be driven into any state.
// The file name decides what happens: "slow" reports progress and waits, "quiet" waits without progress, "broken" fails,
// "locked" needs the password "secret".
const fs = require('fs');
const path = require('path');
const formats = require('../../src/features/conversion/catalog/formats');

const fakeConversion = (engines) => ({
  extOf: formats.extOf,
  groupOf: formats.groupOf,
  targetsFor: (files) => formats.targetsForFiles(files, () => true),
  explainNoTargets: () => ({ title: 'Nothing to offer', detail: '' }),
  detectEngines: () => engines,
  getEngines: () => engines,
});

const fakeConverter = () => ({
  probeLocked: async (file) => (path.basename(file).includes('locked') ? 'needed' : null),
  checkPassword: async (_file, password) => password.toString() === 'secret',
  convertFile: (src, to, { onProgress, signal, outDir }) => new Promise((resolve, reject) => {
    const name = path.basename(src);
    const stop = () => reject(Object.assign(new Error('Cancelled'), { name: 'CancelledError' }));
    signal.addEventListener('abort', stop, { once: true });
    if (name.includes('quiet')) return;
    if (name.includes('slow')) return void setTimeout(() => onProgress(0.42), 50);
    setTimeout(() => {
      if (name.includes('broken')) return reject(new Error('This file is damaged and cannot be read'));
      const out = path.join(outDir || path.dirname(src), `${path.parse(name).name}.${to}`);
      fs.writeFileSync(out, 'converted');
      resolve([out]);
    }, 100);
  }),
});

module.exports = { fakeConversion, fakeConverter };

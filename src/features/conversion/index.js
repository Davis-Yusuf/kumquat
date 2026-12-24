// SPDX-License-Identifier: AGPL-3.0-or-later
// File conversion: which formats Kumquat knows, which engines are installed, how a (from, to) pair is routed, and running it.
// The rest of the app uses only this file. Converting and anything else that decodes a file runs in the conversion process
// (worker.js); the app calls the same names through src/app/converter.js.
const { targetsForFiles, extOf, groupOf, labelOf, TARGET_ORDER, ALIASES } = require('./catalog/formats');
const { explainNoTargets } = require('./catalog/explain');
const { detectEngines, getEngines } = require('./engines/registry');
const { plansFor, canConvert } = require('./routing/plans');
const { convertFile } = require('./routing/run-plan');
const lock = require('./engine-kit/lock');
const { htmlToPdf } = require('./lib/print-pdf');

// Every extension Kumquat can read (spellings like .jpeg included), for the file manager menu. Folders are registered on their own.
const sourceExts = [...Object.keys(TARGET_ORDER).filter((e) => e !== 'folder'), ...Object.keys(ALIASES)];

const targetsFor = (files) => targetsForFiles(files, canConvert);

// Protected files: why a file cannot be read as it is ('needed' | 'unsupported' | 'engine', or null), and whether a password opens it.
const probeLocked = (file) => lock.probe(file, extOf(file), getEngines());
const checkPassword = (file, password) => lock.verify(file, extOf(file), password, getEngines());

const workerFile = require.resolve('./worker');

module.exports = { workerFile, htmlToPdf, detectEngines, getEngines, targetsFor, canConvert, convertFile, probeLocked, checkPassword, plansFor, explainNoTargets, extOf, groupOf, labelOf, sourceExts };

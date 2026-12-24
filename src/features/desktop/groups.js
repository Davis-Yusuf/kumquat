// SPDX-License-Identifier: AGPL-3.0-or-later
// Service-menu groups, built from the conversion catalog (groups, target order and labels come from there).
const { TARGET_ORDER, groupOf, extsInGroup, labelOf } = require('../conversion/catalog/formats.js');
const { mimeTypesFor } = require('./mime.js');

const MAX_ACTIONS = 7;

// Every catalog source extension, grouped in first-seen order: doc, pdf, sheet, slide, image, ...
function groupKeys() {
  const keys = [];
  for (const ext of Object.keys(TARGET_ORDER)) {
    const g = groupOf(ext);
    if (g && !keys.includes(g)) keys.push(g);
  }
  return keys;
}

// Targets that every member of the group can be converted to. A member that is itself the target
// counts as satisfied (converting a file to its own format is a harmless no-op, not an error).
// Ranked by the sum of the positions members give the target (lower is better), then by first appearance.
function actionTargets(members) {
  const reaches = (e, t) => e === t || (TARGET_ORDER[e] || []).includes(t);
  const candidates = [];
  for (const e of members) for (const t of TARGET_ORDER[e] || []) if (!candidates.includes(t)) candidates.push(t);
  return candidates
    .filter((t) => members.every((e) => reaches(e, t)))
    .map((t, order) => {
      const positions = members.filter((e) => e !== t).map((e) => TARGET_ORDER[e].indexOf(t));
      return { t, rank: positions.reduce((a, b) => a + b, 0), order };
    })
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, MAX_ACTIONS)
    .map((x) => x.t);
}

function actionName(ext) {
  if (ext === 'folder') return 'Extract to folder';
  return `Convert to ${labelOf(ext)}`;
}

function buildGroups() {
  return groupKeys().map((key) => {
    const members = extsInGroup(key);
    const actions = actionTargets(members).map((ext) => ({ id: `to-${ext}`, ext, name: actionName(ext) }));
    return { key, members, mimeTypes: mimeTypesFor(members), actions };
  });
}

const GROUPS = buildGroups();

// Every source extension of the catalog, for the application's MimeType list.
const ALL_MIME_TYPES = mimeTypesFor(GROUPS.flatMap((g) => g.members));

module.exports = { GROUPS, ALL_MIME_TYPES, actionTargets, MAX_ACTIONS };

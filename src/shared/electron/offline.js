// SPDX-License-Identifier: AGPL-3.0-or-later
// Kumquat never uses the network, so Chromium is told that there is none. Without this it looks up names by itself: for spellchecker
// dictionaries (redirector.gvt1.com) and for the DNS prefetch hints in a user's HTML, which the request blocker never sees.

const SWITCHES = [
  ['disable-background-networking'],
  ['disable-component-update'],
  ['disable-domain-reliability'],
  ['no-proxy-server'],                        // no proxy script to fetch, and no proxy to hand a request to
  ['host-resolver-rules', 'MAP * ~NOTFOUND'],   // no name or address resolves
];

// Before the app is ready.
function goOffline(app) {
  for (const args of SWITCHES) app.commandLine.appendSwitch(...args);
}

// For every session, as soon as it exists: an empty language list stops the dictionary download.
const noDictionaries = (session) => session.setSpellCheckerLanguages([]);

module.exports = { SWITCHES, goOffline, noDictionaries };

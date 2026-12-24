#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Writes the Dolphin service menus the deb installs in /usr/share/kio/servicemenus (package.json, build.deb.fpm) to
// vendor/servicemenus/, from the same code the app uses, with the path the deb installs the program at.
'use strict';
const fs = require('fs');
const path = require('path');
const { serviceMenus } = require('../src/features/desktop');

const OUT = path.join(__dirname, '..', 'vendor', 'servicemenus');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const { name, content } of serviceMenus(['/opt/Kumquat/kumquat'])) {
  fs.writeFileSync(path.join(OUT, name), content);
  fs.chmodSync(path.join(OUT, name), 0o755);
}

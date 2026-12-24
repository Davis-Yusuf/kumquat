// SPDX-License-Identifier: AGPL-3.0-or-later
const path = require('path');
const { createWindow } = require('./window');
const { registerIpc } = require('./ipc');

module.exports = { createWindow, registerIpc, PAGE: path.join(__dirname, 'ui', 'index.html'), PRELOAD: path.join(__dirname, 'preload.js') };

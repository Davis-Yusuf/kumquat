# Kumquat architecture

Kumquat is an offline file converter for Linux, made for KDE Plasma. It is a derivative of
[Pomelo](https://github.com/zzvimalzz/pomelo) (Windows, AGPL-3.0-or-later): the conversion code in
`src/features/conversion`, `src/shared` and `python` comes from there. Kumquat **only converts**. It has no compress
feature, PDF editor, image editor, updater, tray icon or telemetry.

Rules for all code: CommonJS JavaScript, no build step, no UI framework. Keep the `SPDX-License-Identifier: AGPL-3.0-or-later`
line on every source file. Linux only: delete Windows branches instead of adding `if (platform)`. User-visible text says "Kumquat".
Never overwrite or change the user's original file.

## Processes

- **main** (`src/app/main.js`): windows, dialogs, IPC, job queue. Never converts in-process.
- **conversion worker** (`src/features/conversion/worker.js`): Electron utility process, reached through `src/app/converter.js`.
- **helpers**: ffmpeg, 7zz, pandoc, soffice, python. Each is started by the worker in its own process group, so a cancel kills the group.

## Where helper programs are found (`src/shared/node/paths.js`, `which.js`)

In this order:
1. `<resources>/engines/` in the packaged app; `vendor/engines/` when run from source. Layout:
   `engines/bin/{ffmpeg,ffprobe,7zz,pandoc}` and `engines/python/bin/python3` (a relocatable Python with `python/requirements.txt` installed).
2. The system: `PATH`, plus for LibreOffice `/usr/lib/libreoffice/program`, `/usr/lib64/libreoffice/program`, `/opt/libreoffice*/program`,
   `/snap/bin/libreoffice`, and a Flatpak `org.libreoffice.LibreOffice`.
   7-Zip may be called `7zz`, `7z` or `7za`.

LibreOffice is never bundled. When it is missing the app still works and says what is unavailable.
User data: Electron `userData` (`~/.config/kumquat`). LibreOffice profiles: `$XDG_CACHE_HOME/kumquat/lo-profile-N`.

## Conversion module interface (`src/features/conversion/index.js`)

- `detectEngines() -> engines`: map with keys `soffice, pandoc, pdf, ocr, unlock, heic, ffmpeg, sevenZip`, each a path or null
- `getEngines()`, `extOf(file)`, `groupOf(ext)`, `labelOf(ext)`, `sourceExts`
- `targetsFor(files) -> [{ id, ext, label, sub }]`: formats every one of the files can become, best first. Not limited to 8.
- `convertFile(src, to, { onProgress, signal, outDir, password }) -> [paths written]`
- `probeLocked(file) -> null | 'needed' | 'unsupported' | 'engine'`, `checkPassword(file, Buffer) -> bool`
- `explainNoTargets(files) -> string`

Errors crossing the process boundary keep `name`, `message`, `kind`. `CancelledError` and `PasswordError` are the named ones.

## Command line (`src/app/cli.js`)

    kumquat [files...]                 open the window with the files loaded
    kumquat --to=pdf files...          open the window, load the files and start converting at once
    kumquat --headless --to=pdf [--out-dir=DIR] files...   convert without a window; prints one written path per line; exit 1 if any failed
    kumquat --install-menu | --remove-menu                 add or remove the Dolphin entries and the app-menu entry
    kumquat --engines                  print the engines map as JSON

A second start hands its files to the running window (single-instance lock).

## Dolphin and desktop integration (`src/features/desktop/index.js`)

- `installMenu({ exec }) -> [paths]`, `removeMenu() -> [paths]`, `menuInstalled() -> bool`
- Writes `$XDG_DATA_HOME/kio/servicemenus/kumquat-<group>.desktop`, `$XDG_DATA_HOME/applications/kumquat.desktop` and an icon in
  `$XDG_DATA_HOME/icons/hicolor/`. `exec` is `$APPIMAGE` when set, else the installed binary, or `[electron, appRoot]` from source.
- One service-menu file per group (documents, pdf, spreadsheets, slides, images, video, audio, archives, subtitles, folders), with its MIME types,
  `X-KDE-Submenu=Convert with Kumquat`, one action per common target (`--to=<ext> %F`) and a last "More formats…" (`%F`).
- Service menus in a user's home must be executable (mode 0755) or Plasma refuses them.

## Window (`src/features/window/`)

`window.js` (BrowserWindow, native KDE title bar), `preload.js`, `ipc.js`, `ui/index.html`, `ui/app.css`, `ui/app.js`.
Page: `contextIsolation`, `sandbox`, strict CSP, no network. File names are only ever set with `textContent`.

Preload API, `window.kumquat`:
- `pickFiles()`, `pickFolder()`, `pickOutputDir()`; `pathsOf(FileList) -> string[]` (uses `webUtils.getPathForFile`)
- `describe(paths) -> { files: [{ path, name, size, ext, group, locked }], targets: [{ ext, label, sub }], reason }`
- `targetsFor(paths) -> targets`
- `convert({ items: [{ id, path, to, password? }], outDir }) -> void`, `cancel(id)`, `cancelAll()`
- `onJob(cb)`: `{ id, state: 'queued'|'running'|'done'|'failed'|'cancelled'|'password', progress: 0..1|null, outputs, error }`
- `openFile(path)`, `showInFolder(path)`: only for paths this run has produced
- `getState() -> { engines, menuInstalled, outDir, version }`, `setOutDir(dir|null)`, `setMenuInstalled(bool)`
- `onAddFiles(cb)`: `{ paths, to }` from the command line or a second start

`src/features/jobs/queue.js`: at most `min(3, cpus)` jobs at once, video one at a time. Emits the `onJob` events.

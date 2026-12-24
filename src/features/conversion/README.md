# Conversion

Turns one file into another format, next to the original or into `outDir`. The original is never changed and no existing file is overwritten. The rest of the app uses only `index.js` (in the main process, through `src/app/converter.js`); the interface is described in `docs/ARCHITECTURE.md`.

## How it works

1. **Catalog** (`catalog/formats.js`): the extensions, their groups and aliases, and the targets per source format, best first.
2. **Engines** (`engines/registry.js`): `detectEngines()` returns `soffice`, `pandoc`, `pdf`, `ocr`, `unlock`, `heic`, `ffmpeg` and `sevenZip`, each a path or `null`. `builtin` (JavaScript) and `subtitle` need no program.
3. **Routing** (`routing/plans.js`): the plans for a pair in the order to try them. A plan is one engine, or two with a format in between.
4. **Running** (`routing/run-plan.js`): the first plan that works wins; a failed one removes what it wrote. Aborting the `signal` kills the helpers' process groups and deletes partial output.
5. **Protected files** (`engine-kit/lock.js`): PDF and Office files are decrypted into a temporary copy, zip and 7z get the password on 7-Zip's standard input. RAR and OpenDocument files with a password are `unsupported`.
6. **Worker** (`worker.js`): an Electron utility process. It asks the main process to print HTML to PDF, and tells it which helper processes are running so that none is left behind.

## Linux notes

- A Flatpak or Snap LibreOffice has a `/tmp` of its own, so its input, output and profile are kept in a folder it can see.
- Unpacking refuses names and links that leave the folder, entries that lie under a link, more than 100 000 files, more than the free space, and RAR with a password. A backslash is an ordinary character in a name. 7-Zip also refuses relative links that contain `..`.
- Packing stores symbolic links as links and never follows them.

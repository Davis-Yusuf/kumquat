# Building the packages

x86_64 Linux only. Needs Node 22 or newer, `curl`, `tar` with xz support, and about 5 GB of free disk space.

    npm ci
    npm run engines    # fills vendor/engines/ (about 0.9 GB); safe to run again
    npm start          # run from source
    npm test
    npm run dist       # dist/Kumquat-<version>-x86_64.AppImage and dist/kumquat_<version>_amd64.deb

`dist` runs `engines` and `notices` first. It publishes nothing and there is no auto-update. electron-builder downloads
Electron and its packaging tools from GitHub on the first run.

## Bundled programs

`scripts/engines.json` pins every download by URL and SHA-256, including each Python wheel; `scripts/fetch-engines.js`
refuses a mismatch. To update one, change its version, URL and hash. A change to `python/requirements.txt` needs the
matching wheels (all dependencies, manylinux_2_28 or older) in `pythonPackages`.

CPython (python-build-standalone) publishes a `SHA256SUMS` file and PyPI publishes each wheel's hash; the pins equal those.
No project checksum file was found for jellyfin-ffmpeg's portable build, 7-Zip or Pandoc: their pins record the file
downloaded on 2026-12-24, so compare them with the digests on the GitHub release pages when updating.

The programs need glibc 2.28 or newer (7-Zip and Pandoc are static). There is no rpm target; building one needs `rpmbuild`.

## AppImage

It uses the static AppImage runtime (`toolsets.appimage` 1.0.3), so libfuse2 is not needed. Mounting still needs
`fusermount` or `fusermount3`; without it, run `./Kumquat-*.AppImage --appimage-extract-and-run`.

### Chromium sandbox

The sandbox stays on. electron-builder's `AppRun` adds `--no-sandbox` only when `unshare -Ur true` fails, that is, when
unprivileged user namespaces are unavailable. **Ubuntu 23.10 and newer restrict them through AppArmor, so there the
AppImage normally runs without the sandbox.** To keep it:

- Install the deb. It ships an AppArmor profile that allows `userns` for `/opt/Kumquat/kumquat`.
- Or write such a profile for the AppImage. It is mounted at a new path on each start, so the profile has to cover the
  extracted copy: extract with `--appimage-extract`, put the folder somewhere permanent, and allow its `kumquat` binary in
  `/etc/apparmor.d/kumquat-appimage`:

      abi <abi/4.0>,
      include <tunables/global>
      profile kumquat-appimage /opt/kumquat-appimage/kumquat flags=(unconfined) {
        userns,
      }

  Then `sudo apparmor_parser -r /etc/apparmor.d/kumquat-appimage`.

## deb

Recommends LibreOffice (writer, calc, impress); Office conversions need it, the rest work without.

## Sources

- <https://www.electron.build/docs/appimage>
- <https://docs.appimage.org/user-guide/troubleshooting/fuse.html>
- <https://docs.appimage.org/user-guide/troubleshooting/electron-sandboxing.html>
- <https://ubuntu.com/blog/ubuntu-23-10-restricted-unprivileged-user-namespaces>

# Kumquat research (2026-12-24)

Web sources only. Items marked [unverified] come from memory or were not confirmed by a source.

## 1. Existing Linux/KDE converters

- **Konvert** (KDE Discuss, v0.5.1, Qt6): offline Dolphin/Nemo/Thunar/Nautilus right-click converter. The author's stated reason is to avoid uploading private files to web converters. It also compresses to 8 MB (Discord) and 25 MB (email) targets, and it reports progress and cancel in Plasma notifications. The thread has no replies, so there is no user praise or complaint yet. Known issues: a Qt 6.8/6.10 mismatch on Debian and the submenu layout in GNOME Files. Source: https://discuss.kde.org/t/konvert-offline-right-click-file-converter-and-compressor-for-linux/52161
- **Switcheroo** (GNOME, image only, Flathub): one reviewer reports drag-and-drop crashes on GNOME 42.9 and says it works on GNOME 46. Source: https://itsfoss.com/news/switcheroo.md
- **ConvertX, File Converter, Morphosis**: not researched. No findings.

What users ask for, based on the two sources above: offline privacy, and drag-and-drop that does not crash.

**What Kumquat should do:** Lead with offline and privacy in the description. Keep the right-click entry, and make sure drag-and-drop has a file-picker fallback. Konvert's compression is out of scope for Kumquat.

## 2. Dolphin service menus (Plasma 6)

Source: https://develop.kde.org/docs/apps/dolphin/service-menus/

- **Location:** `~/.local/share/kio/servicemenus` or `/usr/share/kio/servicemenus`. Older KDE used `kservices5` directories, which also need `ServiceTypes=KonqPopupMenu/Plugin`.
- **Required keys:** a `[Desktop Entry]` group with `Type=Service`, `MimeType=` and `Actions=`. Each action needs its own `[Desktop Action name]` group with `Name` and `Exec`. Names are case sensitive.
- **MIME matching:** a semicolon-separated list with no spaces. Typeglobs such as `image/*` are allowed.
- **Submenu:** `X-KDE-Submenu=` puts all actions in one submenu. Without it, entries usually land in "Actions". `X-KDE-Priority=TopLevel` places them at the top level.
- **Placeholders:** the page documents `%u` and `%U`. It does not mention `%F`.
- **Executable bit:** the page says only that files installed through GHNS need the executable bit. It does not state a general 0755 rule for `~/.local`. Kumquat's architecture note says 0755 is required, and this page does not confirm that.
- **Common mistakes:** commas in `Actions=` (it must use semicolons); a `[Desktop Action]` name that does not match `Actions=` in case or spelling; missing `Type=Service` or `Actions=`; a `MimeType` that does not cover the selected file; `kservices5` without `ServiceTypes`.
- **Checking:** the page recommends `desktop-file-validate`, and `journalctl` for errors.

**What Kumquat should do:** Use `%U` for multi-file actions, since the page documents it. Verify `%F` on a real Plasma 6 system. Keep `Actions=` semicolon-separated and match action names exactly. Run `desktop-file-validate` in a test. Keep `chmod 755` as a cautious choice, and label it as such in the code.

## 3. LibreOffice packages and headless conversion

- **Fedora:** the package is `libreoffice-calc`, with siblings such as `libreoffice-writer` and `libreoffice-impress`. Install with `sudo dnf install libreoffice-calc`. Source: https://packages.fedoraproject.org/pkgs/libreoffice/libreoffice-calc
- **openSUSE:** `libreoffice-calc` exists. Install with `sudo zypper install libreoffice-calc`. Source: https://software.opensuse.org/package/libreoffice-calc?locale=en
- **Arch/CachyOS:** `libreoffice-fresh` (26.8.3-2) and `libreoffice-still` conflict with each other. Source: https://archlinux.org/packages/extra/x86_64/libreoffice-fresh/
- **Kubuntu/KDE neon:** a `libreoffice-calc` deb exists, but the snap is the published install path for KDE neon. Source: https://snapcraft.io/install/libreoffice/kde-neon. Whether Kubuntu 24.04 ships only the snap is [unverified].
- **Headless:** `soffice --headless --convert-to pdf --outdir DIR file`. Source: https://opensource.com/article/21/3/libreoffice-command-line. The Flatpak form, `flatpak run --command=soffice org.libreoffice.LibreOffice ...`, is [unverified].
- **Flatpak filesystem access:** the Fedora forum thread says LibreOffice's default permission is `filesystems=host`, and posters call that broad. Source: https://discussion.fedoraproject.org/t/flatpak-office-suites-sensible-filesystems-permissions/11448. Users who restrict it must grant access to their folders. The `flatpak override --filesystem` command is [unverified] here.

**What Kumquat should do:** Keep detecting the Flatpak path. Pass absolute paths, and check the app's permissions before converting. Show a clear message when a folder is not accessible. Use a separate profile per run with `-env:UserInstallation` [unverified]. Do not assume the Flatpak can see `~/Documents` only.

## 4. AppImage FUSE and the Electron sandbox (2026)

- **FUSE:** some AppImages need FUSE 2, and newer ones bundle FUSE 3. On Ubuntu 24.04 install `libfuse2t64`, since `libfuse2` was renamed. Fallback: `--appimage-extract-and-run`. Source: https://github.com/AppImage/AppImageKit/wiki/FUSE
- **Static runtime:** the FUSE wiki does not describe a static runtime. I found no source for it. [unverified]
- **Sandbox, Chromium's guidance:** Ubuntu 23.10+ restricts unprivileged user namespaces. The Chromium doc lists four fixes: set `kernel.apparmor_restrict_unprivileged_userns=0` (which disables a security feature), an AppArmor profile for one binary, a setuid sandbox, or `--no-sandbox` (which the doc says should never be used on the open web). Source: https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md
- **Sandbox, AppImage users:** an Ubuntu Discourse thread reports that AppImage apps crash with `--no-sandbox` as the only workaround. No fix was accepted. Source: https://discourse.ubuntu.com/t/problem-runing-appimage-files-without-no-sandbox/78361
- **Disagreement:** the sources do not agree on a fix. I found no accepted 2026 fix specific to Electron AppImages.

**What Kumquat should do:** Do not ship `--no-sandbox` by default. Test the AppImage on Ubuntu 24.04. Document the AppArmor option as a user choice, and state its trade-off. Check Electron's own docs for a packaged-app sandbox fix before deciding [unverified].

## 5. Electron on Wayland and Plasma

- **Native Wayland:** Electron's blog (dated 2026-03-17) says Wayland is "supported out of the box in Electron 38.2 and newer", and that Electron began defaulting to Wayland in late September 2025. I did not confirm Electron 45 directly. Source: https://electronjs.org/blog/tech-talk-wayland
- **Wayland limits:** `win.setPosition` and `screen.getCursorScreenPoint` are not supported. `desktopCapturer` and `globalShortcut` are restricted. Frameless windows got client-side decorations in Electron 41. Source: same page.
- **Drag from Dolphin:** KDE bug 484018 says Dolphin-to-Chromium/Electron drops fail under Wayland, and Dolphin fails more often than Thunar or Nemo. The bug was reopened, and reports cover Plasma 6.7.4 in September 2026. Source: https://bugs.kde.org/show_bug.cgi?id=484018
- **getAccentColor on Linux:** Electron's docs describe `getAccentColor` as "only available on macOS 10.14 Mojave or newer", with no Linux annotation. Only the `accent-color-changed` event is marked for Linux. Source: https://electronjs.org/docs/latest/api/system-preferences. PR 47629 is about refreshing the color, not Linux support: https://releases.electronjs.org/pr/47629

**What Kumquat should do:** Do not call `getAccentColor` on Linux. Test drops from Dolphin on Plasma 6. Keep the file-picker button as a fallback, and tell the user when a drop fails.

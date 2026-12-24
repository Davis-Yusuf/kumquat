<img src="assets/icon.png" width="96" alt="Kumquat icon">

# Kumquat

Kumquat converts files from one format to another on your own computer. Nothing is uploaded.

![Kumquat window with files loaded](docs/images/files.png)

![Kumquat window in dark mode after a conversion](docs/images/done-dark.png)

![The Convert with Kumquat menu in Dolphin](docs/images/dolphin-menu.png)

## What converts to what

Kumquat offers only the targets that its installed programs can make. Some pairs need LibreOffice (see Installing). Targets are listed in the order Kumquat offers them.

| From | To |
|---|---|
| **Documents** | |
| DOCX | PDF, MD, TXT, HTML, EPUB, PNG, JPG, RTF, DOC, ODT |
| DOC | DOCX, PDF, MD, TXT, HTML, EPUB, PNG, JPG, RTF, ODT |
| RTF | DOCX, PDF, MD, TXT, HTML, EPUB, PNG, JPG, ODT, DOC |
| ODT | DOCX, PDF, MD, TXT, HTML, EPUB, PNG, JPG, RTF, DOC |
| TXT | PDF, DOCX, MD, HTML, EPUB, PNG, JPG, RTF |
| MD | PDF, DOCX, HTML, TXT, EPUB, PNG, JPG |
| HTML | PDF, DOCX, MD, TXT, EPUB, PNG, JPG |
| EPUB | PDF, DOCX, MD, TXT, HTML, PNG, JPG |
| **PDF** | |
| PDF | DOCX, PPTX, XLSX, PNG, JPG, TXT, MD, EPUB, HTML, DOC |
| **Spreadsheets** | |
| XLSX | PDF, CSV, XLS, ODS, TSV, HTML, JSON |
| XLS | XLSX, PDF, CSV, ODS, TSV, HTML, JSON |
| ODS | XLSX, PDF, CSV, XLS, TSV, HTML, JSON |
| CSV | XLSX, PDF, TSV, XLS, ODS, HTML, JSON |
| TSV | XLSX, PDF, CSV, XLS, ODS, HTML, JSON |
| **Slides** | |
| PPTX | PDF, PNG, JPG, PPT |
| PPT | PDF, PNG, JPG, PPTX |
| **Images** | |
| PNG | JPG, WEBP, HEIC, TIFF, AVIF, BMP, PDF, GIF |
| JPG | PNG, WEBP, HEIC, TIFF, AVIF, BMP, PDF, GIF |
| WEBP | PNG, JPG, HEIC, TIFF, AVIF, BMP, PDF, GIF |
| BMP | PNG, JPG, WEBP, HEIC, TIFF, AVIF, PDF, GIF |
| GIF | PNG, JPG, WEBP, HEIC, TIFF, AVIF, BMP, PDF |
| TIFF | PNG, JPG, WEBP, HEIC, AVIF, BMP, PDF, GIF |
| AVIF | PNG, JPG, WEBP, HEIC, TIFF, BMP, PDF, GIF |
| HEIC | JPG, PNG, WEBP, TIFF, AVIF, BMP, PDF, GIF |
| SVG | PNG, JPG, WEBP, PDF |
| **Subtitles** | |
| SRT | VTT, TXT |
| VTT | SRT, TXT |
| **Archives** | |
| ZIP | Folder (extract), 7Z, TAR, GZ |
| 7Z | Folder (extract), ZIP, TAR, GZ |
| TAR | Folder (extract), ZIP, 7Z, GZ |
| GZ | Folder (extract), ZIP, 7Z, TAR |
| RAR | Folder (extract), ZIP, 7Z, TAR, GZ |
| Folder | ZIP, 7Z, TAR, GZ |
| **Video** | |
| MP4, MOV, MKV, WEBM, AVI, WMV, M4V, MPG, FLV | The other video formats above, plus GIF and MP3 |
| **Audio** | |
| MP3, WAV, OGG, M4A, FLAC, OPUS, AIFF, WMA, AAC | The other audio formats above |

RAR files can only be read. Kumquat cannot write RAR.

## How to use it

**Window.** Open Kumquat from the app menu, or run `kumquat`. Drop files on the window, or click **Choose files**. After the files load, **Add files** adds more. Each group shows the targets they all share. Click **More** for the rest. Pick **Save to**, then click **Convert**. Kumquat writes new files and never changes your originals.

**Dolphin right-click menu.** Right-click files in Dolphin and choose **Convert with Kumquat**. Each file type has its own submenu. **More formats…** opens the window with the files loaded.

The deb already installs this menu. With the AppImage, turn it on with the switch in **Settings**, or run the AppImage once with `--install-menu`. Remove it with the same switch or with `--remove-menu`.

**Dragging from Dolphin.** A drag from Dolphin can fail on Wayland (KDE bug 484018). If it does, use **Add files** instead.

**Command line.** Examples:

    kumquat --to=pdf report.docx                 # open the window and convert at once
    mkdir -p "$HOME/Pictures/out"                # the folder for --out-dir must exist
    kumquat --headless --to=png --out-dir="$HOME/Pictures/out" photo.heic
    kumquat --headless --to=mp3 *.flac           # no window; prints each written file
    kumquat --engines                            # list the programs Kumquat found

`--headless` exits with 1 if any file failed.

## Installing

Kumquat is built for x86_64 Linux. There are no published releases yet, so you need to build the packages yourself (see Building from source).

**AppImage.** Make the file executable and run it:

    chmod +x Kumquat-0.1.0-x86_64.AppImage
    ./Kumquat-0.1.0-x86_64.AppImage

The AppImage does not need libfuse2. It still needs `fusermount` or `fusermount3` to mount itself. If neither is installed, run it this way:

    ./Kumquat-0.1.0-x86_64.AppImage --appimage-extract-and-run

**deb.**

    sudo apt install ./kumquat_0.1.0_amd64.deb

The deb installs the `kumquat` command. It recommends LibreOffice.

**LibreOffice.** Kumquat does not include LibreOffice. Without it, the app still works, but these conversions are unavailable: RTF, ODT, PPT and PPTX to PDF, PNG or JPG; PPTX and PPT to each other; DOC to EPUB, RTF or ODT; DOCX, RTF, ODT and PDF to DOC; and TXT to RTF. Kumquat finds the system, Snap and Flatpak versions of LibreOffice.

- Kubuntu: `sudo apt install libreoffice-writer libreoffice-calc libreoffice-impress`
- Fedora: `sudo dnf install libreoffice-writer libreoffice-calc libreoffice-impress`
- Arch: `sudo pacman -S libreoffice-fresh`
- openSUSE: `sudo zypper install libreoffice-writer libreoffice-calc libreoffice-impress`

## Building from source

You need Linux on x86_64, Node.js 22 or newer, `curl`, `tar` with xz support, and about 5 GB of free disk space.

    npm ci
    npm run engines    # downloads the bundled converters into vendor/engines
    npm start          # run from source
    npm test
    npm run dist       # writes dist/Kumquat-0.1.0-x86_64.AppImage and dist/kumquat_0.1.0_amd64.deb

`npm run dist` publishes nothing. It needs Electron and the packaging tools, which it downloads on the first run. See `docs/PACKAGING.md` for details.

## Known limits

- **PDF to Word** rebuilds the document from the PDF. The result may differ from the original layout.
- **OCR** reads scanned pages. It works best on Latin-script text. The text it adds uses a Latin-1 font, so other characters may not show.
- **RAR** can only be read. A password-protected RAR is refused.
- **AppImage on Ubuntu 23.10 and newer.** AppArmor restricts user namespaces here, so the AppImage normally runs without the Chromium sandbox. The deb ships an AppArmor profile that keeps the sandbox on. For the AppImage, `docs/PACKAGING.md` shows how to write one.
- **Dolphin drag and drop on Wayland** can fail. Use **Add files**.

## Credit

Kumquat is based on [Pomelo](https://github.com/zzvimalzz/pomelo) by Vimal. The conversion code comes from Pomelo. The compress feature, the PDF editor and the photo editor are left out.

## Licence

Kumquat is licensed under AGPL-3.0-or-later. See [LICENSE](LICENSE). The bundled programs and libraries have their own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

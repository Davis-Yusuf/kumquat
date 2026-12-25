# Kumquat Lite

A small edition of Kumquat for Linux Mint (Cinnamon) and other Debian or Ubuntu systems. Goal: one `.deb` small enough to email
(hard limit 18,000,000 bytes, aim for 16,000,000), with the same window and as nearly as possible the same conversions as Kumquat.
It never downloads anything itself, and never from GitHub: apt brings the converters from the distribution's own servers.

It is small because it has no Electron, no Node and no bundled programs. Python 3 does the routing, WebKitGTK shows the window.

Supported: Mint 21.x (Ubuntu 22.04, Python 3.10) and Mint 22.x (Ubuntu 24.04, Python 3.12), amd64. No code may need a newer version of anything
than Ubuntu 22.04 has, except what the package brings.

## Layout in the repository

    lite/kumquat_lite/     Python package
      catalog.json         made at build time from src/features/conversion/catalog/formats.js (groups, aliases, target order, labels)
      catalog.py           ext_of, base_of, group_of, targets_for (all common targets, best first), explain_no_targets
      engines.py           detect() -> map, same keys as Kumquat: soffice pandoc pdf ocr unlock heic ffmpeg sevenZip
      convert.py           the public API below
      converters/*.py      one module per kind
      jobs.py              queue, same rules as src/features/jobs/queue.js
      cli.py, window.py, __main__.py
    lite/bridge.js         window.kumquat for the page, on top of WebKit script messages
    lite/build.py          builds dist/kumquat-lite_<version>_all-or-amd64.deb
    lite/tests/            unittest

The window's page (`src/features/window/ui`) and `python/` (PDF engine) are used unchanged where possible and copied in by build.py. A change
they need must not break the Electron app or its tests.

## Conversion API (`convert.py`)

    convert_file(src, to, *, out_dir=None, password=None, progress=None, cancel=None) -> [paths]
    probe_locked(path) -> None | 'needed' | 'unsupported' | 'engine'
    check_password(path, password: bytes) -> bool
    class Cancelled(Exception); class PasswordError(Exception) with .kind; class ConversionError(Exception) with a plain message

`progress(float 0..1)`, `cancel` is a threading.Event. Thread-safe. Rules inherited from Kumquat: never touch the original; "name (1).ext" when
taken; output appears only when complete; partial files removed; helpers run in their own process group and die on cancel; passwords
never on a command line; archives checked for zip-slip, links and size before unpacking; nothing may reach the network (remote images included).

## Command line

    kumquat-lite [files...]     kumquat-lite --to=pdf files...     kumquat-lite --headless --to=pdf [--out-dir=DIR] files...
    kumquat-lite --engines      --version  --help

Same meaning and exit codes as Kumquat. `kumquat` and `kumquat-lite` can both be installed.

## Bundled in the package (`/usr/lib/kumquat-lite/vendor`)

- PyMuPDF 1.25.5 (abi3 wheel from PyPI, pinned by SHA-256, `strip --strip-unneeded`, no headers): 14.4 MB packed. 1.28.2 would be 17.7 MB,
  too much for email. Only `pymupdf.TEXT_CLIP` is missing in 1.25.5. Ubuntu's own python3-fitz is too old.
- python-docx 1.2.0 (pure Python). Not the distribution's, which is 0.8.11 on 22.04.

Everything else comes from apt as Depends or Recommends: python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1, python3-lxml, python3-pil,
python3-openpyxl, python3-msoffcrypto-tool, ffmpeg, 7zip | p7zip-full, pandoc, libreoffice-writer/calc/impress, HEIC and AVIF tools,
tesseract-ocr for scanned pages (in place of RapidOCR).

## Right-click menu

`/usr/share/nemo/actions/kumquat-lite.nemo_action`: "Convert with Kumquat…" opens the window with the selected files.

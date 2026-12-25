# SPDX-License-Identifier: AGPL-3.0-or-later
"""What is installed on this computer. detect() answers with the same keys as Kumquat's engines map; tools() with the further
programs Kumquat Lite uses where the desktop app has libraries of its own."""
import glob
import importlib.machinery
import os
import shutil
import subprocess
import threading

from .converters import layout

KEYS = ("soffice", "pandoc", "pdf", "ocr", "unlock", "heic", "ffmpeg", "sevenZip")
_lock = threading.Lock()
_engines = None
_tools = None


def _which(*names, extra=()):
    path = os.pathsep.join(d for d in os.environ.get("PATH", "").split(os.pathsep) if os.path.isabs(d))       # never the current folder
    for name in names:
        found = shutil.which(name, path=path or os.defpath)
        if found:
            return found
    for folder in extra:
        for name in names:
            candidate = os.path.join(folder, name)
            if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
                return candidate
    return None


def _has_modules(*names):
    """Whether the helper scripts would find these packages: looked for, not imported (importing PyMuPDF costs time)."""
    import sys
    where = [layout.vendor_dir()] + [p for p in sys.path if p and "/.local/" not in p]
    return all(importlib.machinery.PathFinder.find_spec(n, where) is not None for n in names)


def _output(args):
    try:
        return subprocess.run(args, capture_output=True, encoding="utf-8", errors="replace", timeout=30, env=dict(os.environ, LC_ALL="C.UTF-8")).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def _detect():
    engines = dict.fromkeys(KEYS)
    engines["soffice"] = _which("soffice", "libreoffice", extra=["/usr/lib/libreoffice/program", "/usr/lib64/libreoffice/program", *sorted(glob.glob("/opt/libreoffice*/program"), reverse=True)])
    engines["pandoc"] = _which("pandoc")
    python = layout.python()
    if _has_modules("pymupdf", "docx", "lxml", "typing_extensions"):
        engines["pdf"] = python
        if _has_modules("msoffcrypto"):
            engines["unlock"] = python
    engines["ocr"] = _which("tesseract") or (python if _has_modules("rapidocr", "onnxruntime") else None)
    engines["heic"] = _which("heif-enc")
    engines["ffmpeg"] = _which("ffmpeg")
    engines["sevenZip"] = _which("7zz", "7z", "7za")
    return engines


def _pandoc_version(pandoc):
    first = (_output([pandoc, "--version"]).split("\n")[0].split() + ["", ""])[1]
    return tuple(int(p) for p in first.split(".") if p.isdigit())


def _rar_reader(seven_zip):
    """unar first: it reads every RAR version. A 7-Zip reads RAR only when the build still has the codec (Debian's needs an add-on)."""
    unar, lsar = _which("unar"), _which("lsar")
    if unar and lsar:
        return ("unar", unar, lsar)
    for exe in filter(None, [_which("7zz"), _which("7z"), seven_zip]):
        if any(line.split()[-2:-1] == ["Rar5"] or " Rar5 " in line for line in _output([exe, "i"]).split("\n")):
            return ("7z", exe, exe)
    return None


def _detect_tools(engines):
    tools = {
        "heif_enc": engines["heic"],
        "heif_dec": _which("heif-convert", "heif-dec"),
        "rsvg": _which("rsvg-convert"),
        "tesseract": _which("tesseract"),
        "pandoc_version": _pandoc_version(engines["pandoc"]) if engines["pandoc"] else (),
        "rar": _rar_reader(engines["sevenZip"]),
        "avif_encode": False,
        "heic_encode": False,
    }
    if tools["heif_enc"]:
        # which codecs libheif has is up to its plugins, so each is tried on a tiny picture
        tools["heic_encode"] = _can_encode(tools["heif_enc"], [])
        tools["avif_encode"] = _can_encode(tools["heif_enc"], ["-A"])
    return tools


def _can_encode(heif_enc, flags):
    import struct
    import tempfile
    import zlib
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 64, 64, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress((b"\0" + b"\x80" * 192) * 64)) + chunk(b"IEND", b"")
    with tempfile.TemporaryDirectory(prefix="kumquat-") as d:
        src, out = os.path.join(d, "a.png"), os.path.join(d, "a.out")
        with open(src, "wb") as f:
            f.write(png)
        try:
            done = subprocess.run([heif_enc, *flags, "-o", out, src], capture_output=True, timeout=60)
        except (OSError, subprocess.SubprocessError):
            return False
        return done.returncode == 0 and os.path.isfile(out) and os.path.getsize(out) > 0


def detect():
    """Looks again, and returns the engines map."""
    global _engines, _tools
    with _lock:
        _engines, _tools = _detect(), None
        return dict(_engines)


def get_engines():
    global _engines
    with _lock:
        if _engines is None:
            _engines = _detect()
        return _engines


def tools():
    global _tools
    engines = get_engines()
    with _lock:
        if _tools is None:
            _tools = _detect_tools(engines)
        return _tools

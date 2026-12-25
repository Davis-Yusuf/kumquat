# SPDX-License-Identifier: AGPL-3.0-or-later
"""Format registry: what each extension is, and which targets are offered for it. The data is catalog.json, written at build time by
lite/make-catalog.js from the desktop app's formats.js, so both editions know the same formats."""
import json
import os
import re

_HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(_HERE, "catalog.json"), encoding="utf-8") as _f:
    _DATA = json.load(_f)

ALIASES = _DATA["aliases"]
TARGET_ORDER = _DATA["targetOrder"]
GROUPS = _DATA["groups"]
LABELS = _DATA["labels"]
OFFICE = _DATA["office"]

# Every extension Kumquat can read (spellings like .jpeg included), for the file manager menu. Folders are registered on their own.
source_exts = [e for e in TARGET_ORDER if e != "folder"] + list(ALIASES)


def exts_in_group(group):
    return [e for e, g in GROUPS.items() if g == group]


def ext_of(path):
    path = os.fspath(path)
    if os.path.isdir(path):
        return "folder"
    ext = os.path.splitext(path)[1][1:].lower()
    return ALIASES.get(ext, ext)


def base_of(path):
    """File name without its (possibly double) extension: "photos.tar.gz" -> "photos"."""
    name = os.path.basename(os.path.normpath(os.fspath(path)))
    if ext_of(path) == "folder":
        return name                                       # "Project v1.2" has no extension to strip
    m = re.search(r"\.tar\.(gz|bz2|xz)$", name, re.I)
    return name[: m.start()] if m else os.path.splitext(name)[0]


def group_of(ext):
    return GROUPS.get(ext)


def label_of(ext):
    return LABELS[ext][0] if ext in LABELS else ext.upper()


def sub_of(ext):
    return LABELS[ext][1] if ext in LABELS else ""


def targets_for(files, can_convert=None):
    """Formats that every one of the files can become with what is installed, in the first file's preferred order."""
    if can_convert is None:
        from .convert import can_convert
    exts = [ext_of(f) for f in files]
    if not exts:
        return []
    per = lambda src: [to for to in TARGET_ORDER.get(src, []) if to != src and can_convert(src, to)]
    common = per(exts[0])
    for other in exts[1:]:
        these = set(per(other))
        common = [t for t in common if t in these]
    return [{"id": e, "ext": e, "label": label_of(e), "sub": sub_of(e)} for e in common]


def explain_no_targets(files):
    """Plain-language reason for "there is nothing to offer for this selection": {title, detail}."""
    exts = list(dict.fromkeys(ext_of(f) for f in files))
    if len(exts) > 1:
        return {"title": "These items are different kinds", "detail": "Select items of the same kind, for example all documents or all images."}
    ext = exts[0] if exts else ""
    if ext == "desktop":
        return {"title": "Shortcuts can't be converted", "detail": "Choose the file the shortcut points to instead."}
    what = "folders" if ext == "folder" else ".%s files" % ext if ext else "these files"
    if not group_of(ext):
        return {"title": "Can't convert %s" % what, "detail": "Kumquat doesn't support this format yet."}
    return {"title": "No converter available for %s" % what, "detail": 'Run "kumquat-lite --engines" to see which helper programs are missing.'}

# SPDX-License-Identifier: AGPL-3.0-or-later
"""The conversion API of Kumquat Lite (see docs/LITE.md): which engine does a (from, to) pair, and running it for one file.

    convert_file(src, to, *, out_dir=None, password=None, progress=None, cancel=None) -> [paths written]
    probe_locked(path) -> None | 'needed' | 'unsupported' | 'engine'
    check_password(path, password: bytes) -> bool

progress(float 0..1), cancel is a threading.Event. Thread-safe. The original is never changed, nothing is overwritten, an output
appears only when it is complete, and helpers run in process groups of their own that die on cancel. kill_all() ends them at once
(for a signal handler; it also runs when the interpreter exits)."""
import contextlib
import errno
import os
import re
import shutil
import tempfile
import threading
import zipfile

from . import engines as detected
from .catalog import OFFICE, TARGET_ORDER, base_of, exts_in_group, ext_of, label_of
from .converters import archives, images, layout, markup, media, office, pdf, proc, sheets, subtitles, worker_call
from .converters.errors import Cancelled, ConversionError, PasswordError
from .converters.files import STAGE_PREFIX, publish, read_text, temp_dir, write_text
from .converters.job import Job, scaled
from .converters.proc import kill_all

__all__ = ["convert_file", "probe_locked", "check_password", "plans_for", "can_convert", "kill_all", "Cancelled", "PasswordError", "ConversionError"]

OFFICE_ENGINE = office.Office()
PANDOC = markup.Pandoc()
TEXT = markup.Text()
PDF = pdf.PdfEngine()
PAGES = pdf.Pages()
SHEETS = sheets.Sheets()
SPECIAL = [media.Media(), images.Images(), subtitles.Subtitles(), archives.Archives()]

# Targets where look and layout matter prefer LibreOffice; text-like targets prefer Pandoc.
FIDELITY = {"pdf", *(e for exts in OFFICE.values() for e in exts)}
DOCS = exts_in_group("doc")
MARKUP = ["txt", "md", "html", "epub"]

# Pairs with no direct engine go through an intermediate format: (from, to, via, engines of the second step).
CHAINS = [
    (["doc", "rtf", "odt"], MARKUP, "docx", [PANDOC]),
    (MARKUP, ["rtf", "odt", "doc", "pdf"], "docx", [OFFICE_ENGINE]),
    (["pptx", "ppt"], ["png", "jpg"], "pdf", [PAGES]),
    (DOCS, ["png", "jpg"], "pdf", [PAGES]),
    (["pdf"], ["doc", "odt", "rtf"], "docx", [OFFICE_ENGINE]),
]


def plans_for(source, to, engines=None):
    """Every way to do the pair with what is installed, best first; a plan is a list of (engine, from, to) steps."""
    engines = engines or detected.get_engines()
    if source == to:
        return []
    order = [PDF, PAGES] if source == "pdf" else [OFFICE_ENGINE, PANDOC, TEXT, SHEETS] if to in FIDELITY else [PANDOC, TEXT, SHEETS, OFFICE_ENGINE]
    plans = [[(e, source, to)] for e in [*SPECIAL, *order] if e.supports(source, to, engines)]
    for froms, tos, via, second in CHAINS:
        if source not in froms or to not in tos or source == via:
            continue
        for first in plans_for(source, via, engines):
            plans += [[*first, (e, via, to)] for e in second if e.supports(via, to, engines)]
    return plans


def can_convert(source, to):
    return bool(plans_for(source, to))


# ---- protected files ---------------------------------------------------------------------------

OOXML = {"docx", "xlsx", "pptx"}
OLE = {"doc", "xls", "ppt"}
OLE_MAGIC = bytes.fromhex("D0CF11E0")
PROBE_LIMIT = 4.0


def _unlocks_to_copy(source):
    """Formats that are opened from a decrypted copy (an archive takes its password directly)."""
    return source == "pdf" or source in OOXML or source in OLE


def _unlock_helper(args, password=None, cancel=None, timeout=120):
    engines = detected.get_engines()
    if not engines["unlock"]:
        raise PasswordError("engine")
    try:
        return proc.run([engines["unlock"], "-W", "ignore", "-B", "-s", os.path.join(layout.scripts_dir(), "unlock.py"), *args],
                        env=layout.python_env(), input=password + b"\n" if password is not None else None, cancel=cancel, timeout=timeout)
    except proc.Failed as e:
        said = "\n".join(e.tail)
        if "KUMQUAT_LOCK wrong" in said:
            raise PasswordError("wrong")
        if "is not available" in said:
            raise PasswordError("engine")
        raise


def _mentions_encrypt(path):
    """An encrypted PDF names /Encrypt in its trailer, which sits at the end (or, in a linearized file, at the start)."""
    with open(path, "rb") as f:
        head = f.read(1024)
        f.seek(max(0, os.path.getsize(path) - 65536))
        return b"/Encrypt" in head or b"/Encrypt" in f.read(65536)


def _smallest_encrypted(listing):
    """The smallest encrypted file in what `7z l -slt` printed, so one short read tells whether the password fits."""
    best = None
    for block in re.split(r"\r?\n\r?\n", listing):
        if re.search(r"^Encrypted = \+", block, re.M) and not re.search(r"^Folder = \+", block, re.M):
            name = re.search(r"^Path = (.*)$", block, re.M)
            size = re.search(r"^Size = (\d+)", block, re.M)
            entry = (int(size[1]) if size else 0, name[1] if name else None)
            if entry[1] and (best is None or entry < best):
                best = entry
    return best and best[1]


def _kind_of(path, source, cancel):
    engines = detected.get_engines()
    opens = lambda needed: ("needed" if engines["unlock"] else "engine") if needed else None
    if source == "pdf":
        if not engines["pdf"] or not _mentions_encrypt(path):
            return None
        return opens(worker_call.run("pdf_needs_password", {"src": path}, cancel))      # an owner password lets everyone read
    if source in OOXML or source in OLE:
        with open(path, "rb") as f:
            is_ole = f.read(4) == OLE_MAGIC
        if not is_ole:
            return None
        if not engines["unlock"]:
            return "engine" if source in OOXML else None
        return opens("LOCKED" in _unlock_helper(["probe", path], cancel=cancel, timeout=30))
    if source in ("odt", "ods"):
        with zipfile.ZipFile(path) as z:
            return "unsupported" if b"encryption-data" in z.read("META-INF/manifest.xml") else None
    if source == "rar" and (detected.tools()["rar"] or ("",))[0] == "unar":
        try:
            archives.rar_listing(path, Job(path, source, "", "", "", engines=engines, cancel=cancel))
        except PasswordError:
            return "unsupported"
        return None
    if source in ("zip", "7z", "rar") and engines["sevenZip"]:
        kind = "unsupported" if source == "rar" else "needed"
        try:
            listing = archives.seven_zip(engines["sevenZip"], ["l", "-slt", "-spd", "--", path], cancel=cancel, timeout=30)
        except PasswordError:
            return kind
        return kind if re.search(r"^Encrypted = \+", listing, re.M) else None
    return None


def probe_locked(path):
    """Why a file cannot be read as it is, or None. Never raises: a file this cannot read is left for the conversion to explain."""
    path = os.path.abspath(os.fspath(path))
    limit = threading.Event()
    timer = threading.Timer(PROBE_LIMIT, limit.set)
    timer.daemon = True
    timer.start()
    try:
        return None if os.path.isdir(path) else _kind_of(path, ext_of(path), limit)
    except Exception:
        return None
    finally:
        timer.cancel()


def check_password(path, password):
    """Whether `password` (bytes) opens the file. Raises for anything that is not a plain right or wrong."""
    path = os.path.abspath(os.fspath(path))
    source = ext_of(path)
    password = bytes(password)
    try:
        if _unlocks_to_copy(source):
            _unlock_helper(["open", path], password)
        else:
            exe = detected.get_engines()["sevenZip"]
            if not exe:
                raise ConversionError("Opening this archive needs 7-Zip, which is not installed")
            listing = archives.seven_zip(exe, ["l", "-slt", "-spd", "--", path], password=password, timeout=60)
            name = _smallest_encrypted(listing)
            if name:
                archives.seven_zip(exe, ["t", "-spd", "--", path, name], password=password, timeout=600)
        return True
    except PasswordError as e:
        if e.kind == "wrong":
            return False
        raise


# ---- converting --------------------------------------------------------------------------------

def _full(folder):
    return ConversionError('There is no space left to save to the folder "%s" (or in the temporary folder). Free some space and try again' % folder)


def _forbidden(folder):
    return ConversionError('Kumquat is not allowed to write to the folder "%s". Choose another folder to save to' % folder)


def _is_full(error):
    return (isinstance(error, OSError) and error.errno in (errno.ENOSPC, errno.EDQUOT)) or bool(
        re.search(r"ENOSPC|No space left on (the )?device|not enough space on the disk", str(error), re.I))


def _plain(error):
    """Any failure as one of the three errors callers know."""
    if isinstance(error, (Cancelled, PasswordError, ConversionError)):
        return error
    if isinstance(error, OSError):
        return ConversionError("%s%s" % (error.strerror or str(error), ": " + os.path.basename(str(error.filename)) if error.filename else ""))
    return ConversionError(str(error).split("\n")[0][:300] or type(error).__name__)


@contextlib.contextmanager
def _staging(out_dir, src):
    """A folder for unfinished results, beside their destination so that moving them there is instant. When the destination is
    inside the folder being packed, it is made in the temporary folder instead, so that it is not packed too."""
    inside = os.path.isdir(src) and (os.path.realpath(out_dir) + os.sep).startswith(os.path.realpath(src) + os.sep)
    try:
        stage = tempfile.mkdtemp(prefix=STAGE_PREFIX, dir=None if inside else out_dir)
    except PermissionError:
        raise _forbidden(out_dir)
    except OSError as e:
        if e.errno == errno.EROFS:
            raise _forbidden(out_dir)
        if _is_full(e):
            raise _full(out_dir)
        raise ConversionError('Cannot save to the folder "%s": %s' % (out_dir, e.strerror))
    try:
        yield stage
    finally:
        shutil.rmtree(stage, ignore_errors=True)


def _run_plan(plan, src, made, scratch, base, context):
    """Runs the steps of one plan; the last one writes into `made`. Returns the paths it wrote."""
    progress = context["progress"]
    share = 1 / len(plan)
    for n, (engine, source, to) in enumerate(plan):
        last = n == len(plan) - 1
        folder = made if last else os.path.join(scratch, "step%d" % n)
        if not last:
            os.mkdir(folder)
        job = Job(src, source, to, folder, base, final=plan[-1][2], engines=context["engines"], cancel=context["cancel"],
                  password=context["password"], progress=progress if len(plan) == 1 else scaled(progress, n * share, share),
                  real_dir=context["out_dir"])
        job.check()
        outs = engine.run(job)
        src = outs[0]
    return outs


def _move_into_place(made, outs, out_dir, cancel):
    """Publishes what a plan left in `made` and returns the new paths of `outs`."""
    entries = sorted(os.listdir(made), key=lambda n: (not os.path.isdir(os.path.join(made, n)), _natural(n)))     # folders first
    moved, renamed = {}, {}
    try:
        for name in entries:
            if cancel is not None and cancel.is_set():
                raise Cancelled()
            staged = os.path.join(made, name)
            if name.endswith(".md"):
                for old, new in renamed.items():           # a pictures folder that got another name than the text says
                    text = read_text(staged).replace("](%s/" % old.replace(" ", "%20"), "](%s/" % new.replace(" ", "%20"))
                    write_text(staged, text)
            final = publish(staged, out_dir)
            moved[name] = final
            if os.path.basename(final) != name:
                renamed[name] = os.path.basename(final)
    except BaseException:
        for path in moved.values():
            shutil.rmtree(path, ignore_errors=True) if os.path.isdir(path) else os.unlink(path)
        raise
    result = []
    for out in outs:
        first, _, rest = os.path.relpath(out, made).partition(os.sep)
        result.append(os.path.join(moved[first], rest) if rest else moved[first])
    return result


def _natural(name):
    return [int(p) if p.isdigit() else p for p in re.split(r"(\d+)", name)]


def convert_file(src, to, *, out_dir=None, password=None, progress=None, cancel=None):
    """Converts one file next to the original, or into out_dir. Returns the list of files written."""
    src = os.path.abspath(os.fspath(src))                      # no helper program may take a name for an option
    source = ext_of(src)
    out_dir = os.path.abspath(os.fspath(out_dir) if out_dir else os.path.dirname(src))
    base = base_of(src)
    engines = detected.get_engines()
    plans = plans_for(source, to, engines)
    if not os.path.exists(src):
        raise ConversionError("This file no longer exists")
    if not plans:
        raise ConversionError("No converter available for .%s to %s" % (source, label_of(to)))
    if source != "folder":
        if not os.path.isfile(src):
            raise ConversionError("This is not an ordinary file")
        if os.path.getsize(src) == 0:
            raise ConversionError("This file is empty")
        if not os.access(src, os.R_OK):
            raise ConversionError("Kumquat is not allowed to read this file")
    if cancel is not None and cancel.is_set():
        raise Cancelled()
    if not os.path.isdir(out_dir):
        raise ConversionError('The folder "%s" does not exist' % out_dir)
    if not os.access(out_dir, os.W_OK | os.X_OK):
        raise _forbidden(out_dir)
    if isinstance(password, str):
        password = password.encode("utf-8")
    reported = [0.0]

    def report(fraction):                                      # never backwards, also when a second plan is tried
        fraction = min(1.0, max(reported[0], float(fraction)))
        reported[0] = fraction
        progress(fraction)

    context = {"engines": engines, "progress": report if progress else None, "cancel": cancel, "password": password, "out_dir": out_dir}
    try:
        with _staging(out_dir, src) as stage, temp_dir() as private:
            readable = src
            if password and _unlocks_to_copy(source):
                readable = os.path.join(private, "unlocked." + source)
                _unlock_helper(["open", src, readable], password, cancel)
            first_error = None                                 # the best engine's reason: the fallbacks' are usually less to the point
            for n, plan in enumerate(plans):
                made = os.path.join(stage, "try%d" % n)
                os.mkdir(made)
                try:
                    with temp_dir() as scratch:
                        outs = _run_plan(plan, readable, made, scratch, base, context)
                    if cancel is not None and cancel.is_set():
                        raise Cancelled()                      # a step that cannot be interrupted finished anyway
                    result = _move_into_place(made, outs, out_dir, cancel)
                    if progress:
                        progress(1.0)
                    return result
                except Cancelled:
                    raise
                except Exception as e:
                    if cancel is not None and cancel.is_set():
                        raise Cancelled()
                    first_error = first_error or e
                    shutil.rmtree(made, ignore_errors=True)
            raise first_error
    except Exception as e:
        if isinstance(e, Cancelled):
            raise
        if _is_full(e):
            raise _full(out_dir)
        raise _plain(e)

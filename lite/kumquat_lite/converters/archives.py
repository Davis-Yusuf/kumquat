# SPDX-License-Identifier: AGPL-3.0-or-later
"""Archives: ZIP, 7Z, TAR, GZIP (tar.gz, or a single gzipped file) and RAR (input only), plus folders.
  - 7-Zip (7zz, 7z or 7za; 21 and later, or p7zip 16.02) reads and writes zip / 7z.
  - tar and tar.gz are read and written with Python's tarfile: p7zip 16.02, which Ubuntu 22.04 installs as "7z", unpacks
    a tar's extended headers as files of their own and does not keep its links.
  - RAR is read by unar (or a 7-Zip that has the codec). Writing RAR is not possible, and RAR with a password is refused.
Every archive is listed and checked before anything is unpacked, and what landed on disk is checked again."""
import gzip
import json
import os
import re
import shutil
import tarfile
import zlib

from . import proc
from .errors import Cancelled, ConversionError, PasswordError
from .files import temp_dir
from .job import scaled
from .. import engines as detected

FROM = {"zip", "7z", "tar", "gz", "rar"}
TO = {"zip", "7z", "tar", "gz"}
MAX_ENTRIES = 100000
SPARE = 1024 ** 3                        # left free on the disk, so unpacking never fills it
LISTING_BUFFER = 128 * 1024 ** 2         # 7-Zip's listing takes 300 to 700 bytes an entry
TOO_BIG = "This archive would unpack to more than the free space on this computer"
ESCAPES = "This archive has a file that would be written outside its folder, so it was not extracted"
LINK_OUT = "The archive contains a link that points outside itself, so it was not extracted"
TOO_MANY = "This archive holds more than 100,000 files, too many to unpack"
CHUNK = 1 << 20


def room():
    import tempfile
    s = os.statvfs(tempfile.gettempdir())
    return s.f_bavail * s.f_frsize - SPARE


def seven_zip(exe, args, *, cancel=None, password=None, report=None, on_line=None, cwd=None, timeout=3600, max_output=16 * 1024 * 1024):
    """A password goes on standard input, never on the command line; the ways 7-Zip says "protected" become a PasswordError."""
    asked = []

    def line(text):
        if on_line:
            on_line(text)
        if "Enter password" in text:
            asked.append(True)
        m = report and re.search(r"(\d{1,3})\s*%", text)
        if m:
            report(min(100, int(m[1])) / 100)

    try:
        return proc.run([exe, "-bsp1", "-y", *args], cancel=cancel, input=password + b"\n" if password else None, on_line=line,
                        cwd=cwd, timeout=timeout, max_output=max_output)
    except proc.Failed as e:
        everything = "\n".join(e.tail) + "\n" + str(e)
        if not password and (asked or re.search(r"Cannot open encrypted archive|Break signaled", everything)):
            raise PasswordError("needed")
        # a wrong password on a 7z can make the decoder fail before any checksum is read, and 7-Zip then says only "Data Error"
        if password and re.search(r"wrong password|data error", everything, re.I):
            raise PasswordError("wrong")
        raise


def escapes(name):
    """A name that starts at the root, or climbs with "..", would land outside the folder it is unpacked to."""
    return name.startswith("/") or ".." in name.split("/")


def through_link(names, links):
    if not links:
        return False
    for name in names:
        at = name.find("/")
        while at > 0:
            if name[:at] in links:
                return True
            at = name.find("/", at + 1)
    return False


def assert_fits(entries, size, outside):
    """A small archive can unpack to millions of files or terabytes, so the listing is checked before anything is written."""
    if outside:
        raise ConversionError(ESCAPES)
    if entries > MAX_ENTRIES:
        raise ConversionError(TOO_MANY)
    if size > room():
        raise ConversionError(TOO_BIG)


def check_listing(exe, path, job, on_encrypted=None):
    """7-Zip's technical listing: an archive block, a line of dashes, then one "Path = " block per entry."""
    state = {"listed": False, "entries": 0, "bytes": 0, "outside": False}
    names, links = [], set()

    def on_line(line):
        if re.match(r"-{10,}$", line):
            state["listed"] = True
        if not state["listed"]:
            return
        if line.startswith("Path = "):
            name = re.sub(r"^(\./)+", "", line[7:])
            state["entries"] += 1
            state["outside"] = state["outside"] or escapes(name)
            if len(names) <= MAX_ENTRIES:
                names.append(name)
        elif line.startswith("Size = "):
            state["bytes"] += int(line[7:]) if line[7:].isdigit() else 0
        elif re.match(r"(Symbolic|Hard) Link = .", line):
            state["outside"] = state["outside"] or escapes(line.split("=", 1)[1][1:])
            if line.startswith("Symbolic") and names:
                links.add(names[-1])
        elif re.match(r"(Attributes|Mode) = (\S* )?l[-rwxsStT]{9}", line) and names:
            links.add(names[-1])
        elif line == "Encrypted = +" and on_encrypted:
            on_encrypted()

    result = lambda: (state["entries"], state["bytes"], state["outside"] or through_link(names, links))
    try:
        seven_zip(exe, ["l", "-slt", "-spd", "--", path], cancel=job.cancel, password=job.password, on_line=on_line, max_output=LISTING_BUFFER)
    except proc.Failed:
        entries, size, outside = result()
        if not outside and entries <= MAX_ENTRIES and size <= room():
            raise
    assert_fits(*result())


def copy_stream(src, dst, job, report, size_in, budget):
    """Copies src to dst, stopping on cancel and as soon as the output outgrows the free space (a gzip stream has no listing)."""
    written = 0
    while True:
        job.check()
        chunk = src.read(CHUNK)
        if not chunk:
            return
        written += len(chunk)
        if budget is not None and written > budget:
            raise ConversionError(TOO_BIG)
        dst.write(chunk)
        if report:
            report()


def gunzip(path, out, job, report=None):
    size = os.path.getsize(path) or 1
    try:
        with open(path, "rb") as raw, gzip.GzipFile(fileobj=raw) as src, open(out, "xb") as dst:
            copy_stream(src, dst, job, report and (lambda: report(min(1.0, raw.tell() / size))), size, room())
    except (gzip.BadGzipFile, EOFError, zlib.error):
        raise ConversionError("This file is damaged or is not a gzip file")


def gzip_file(path, out, job, report=None):
    size = os.path.getsize(path) or 1
    with open(path, "rb") as src, open(out, "xb") as raw, gzip.GzipFile(filename=os.path.basename(out)[:-3], mode="wb", fileobj=raw, compresslevel=9) as dst:
        copy_stream(src, dst, job, report and (lambda: report(min(1.0, src.tell() / size))), size, None)


def gz_is_tar(path):
    if re.search(r"\.(tar\.gz|tgz)$", path, re.I):
        return True
    try:
        with gzip.open(path, "rb") as f:
            head = f.read(512)
    except (OSError, EOFError, zlib.error):
        return False
    return head[257:262] == b"ustar"


def assert_contained(root):
    """An archive must never write outside the folder it is extracted to ("zip slip"): what landed on disk is checked."""
    base = os.path.realpath(root)
    for folder, dirs, names in os.walk(base):
        for name in dirs + names:
            full = os.path.join(folder, name)
            if os.path.islink(full):
                target = os.path.realpath(full)
                if not os.path.exists(target) or not (target == base or target.startswith(base + os.sep)):
                    raise ConversionError(LINK_OUT)


class _Watched:
    """A file read through this stops at a cancel, also in the middle of a large member."""

    def __init__(self, file, job):
        self.file, self.job = file, job

    def read(self, n=-1):
        self.job.check()
        return self.file.read(n)


def extract_tar(path, dest, job, report):
    """tar, plain or compressed. Everything is checked before anything is written."""
    try:
        with tarfile.open(path, "r:*") as tar:
            members, names, links, size = [], [], set(), 0
            for m in tar:
                job.check()
                name = re.sub(r"^(\./)+", "", m.name)
                outside = escapes(name) or ((m.issym() or m.islnk()) and escapes(m.linkname))
                size += m.size if m.isreg() else 0
                members.append((name, m))
                names.append(name)
                if m.issym():
                    links.add(name)
                assert_fits(len(members), size, outside)
            assert_fits(len(members), size, through_link(names, links))
            done = 0
            for n, (name, m) in enumerate(members):
                job.check()
                target = os.path.join(dest, name)
                if m.isdir():
                    os.makedirs(target, exist_ok=True)
                    continue
                if not (m.isreg() or m.issym() or m.islnk()):          # devices and pipes are not files
                    continue
                os.makedirs(os.path.dirname(target), exist_ok=True)
                if os.path.lexists(target):                            # a later entry of the same name wins; a link is never followed
                    os.unlink(target)
                if m.issym():
                    os.symlink(m.linkname, target)
                elif m.islnk():
                    os.link(os.path.join(dest, re.sub(r"^(\./)+", "", m.linkname)), target, follow_symlinks=False)
                else:
                    with tar.extractfile(m) as src, open(target, "xb") as out:
                        shutil.copyfileobj(_Watched(src, job), out, CHUNK)
                    os.chmod(target, (m.mode & 0o777) | 0o600)
                    os.utime(target, (m.mtime, m.mtime))
                    done += m.size
                    if report:
                        report(done / max(1, size))
    except (tarfile.TarError, EOFError, gzip.BadGzipFile, zlib.error, KeyError):
        raise ConversionError("This archive is damaged or cannot be read")


def write_tar(names, out, cwd, compressed, job, report):
    """Links are stored as links, so nothing outside the folder is read."""
    with tarfile.open(out, "x:gz" if compressed else "x", format=tarfile.GNU_FORMAT, **({"compresslevel": 9} if compressed else {})) as tar:
        def add(name):
            job.check()
            full = os.path.join(cwd, name)
            info = tar.gettarinfo(full, arcname=name)
            if info is None:                                   # a socket
                return
            if info.isreg():
                with open(full, "rb") as f:
                    tar.addfile(info, _Watched(f, job))
            else:
                tar.addfile(info)
                if info.isdir():
                    for child in sorted(os.listdir(full)):
                        add(os.path.join(name, child))

        for n, name in enumerate(names):
            add(name)
            if report:
                report((n + 1) / len(names))


def rar_listing(path, job):
    """[(name, size, is_link, link target)] by lsar; raises PasswordError('unsupported') for a protected one."""
    _, _, lsar = detected.tools()["rar"]
    try:
        text = proc.run([lsar, "-j", path], cancel=job.cancel, timeout=600, max_output=LISTING_BUFFER)
        data = json.loads(text)
    except proc.Failed as e:
        if re.search(r"password", "\n".join(e.tail) + str(e), re.I):
            raise PasswordError("unsupported")
        raise ConversionError("This RAR file is damaged or cannot be read")
    except ValueError:
        raise ConversionError("This RAR file is damaged or cannot be read")
    entries = data.get("lsarContents", [])
    if any(e.get("XADIsEncrypted") for e in entries) or data.get("lsarProperties", {}).get("XADIsEncrypted"):
        raise PasswordError("unsupported")
    return entries


def extract_rar(path, dest, job, report):
    reader = detected.tools()["rar"]
    if not reader:
        raise ConversionError("Opening RAR files needs the package unar, which is not installed")
    if reader[0] == "unar":
        entries = rar_listing(path, job)
        names = [str(e.get("XADFileName", "")) for e in entries]
        links = {str(e.get("XADFileName")) for e in entries if e.get("XADIsLink")}
        outside = any(map(escapes, names)) or through_link(names, links) or any(escapes(str(e.get("XADLinkDestination", ""))) for e in entries)
        assert_fits(len(entries), sum(int(e.get("XADFileSize", 0) or 0) for e in entries), outside)
        try:
            proc.run([reader[1], "-quiet", "-force-overwrite", "-no-directory", "-output-directory", dest, path], cancel=job.cancel, timeout=3600, max_output=LISTING_BUFFER)
        except proc.Failed as e:
            raise ConversionError("This RAR file is damaged or cannot be read: %s" % e)
        return
    encrypted = []
    try:
        check_listing(reader[1], path, job, lambda: encrypted.append(True))
        if encrypted:
            raise PasswordError("unsupported")
        seven_zip(reader[1], ["x", "-o" + dest, "--", path], cancel=job.cancel, report=report)
    except PasswordError:
        raise PasswordError("unsupported")


def extract(path, source, dest, job, report):
    exe = job.engines["sevenZip"]
    if source == "rar":
        extract_rar(path, dest, job, report)
    elif source == "gz" and not gz_is_tar(path):
        stripped = re.sub(r"\.gz$", "", os.path.basename(path), flags=re.I)
        gunzip(path, os.path.join(dest, "file" if stripped in ("", ".", "..") else stripped), job, report)
    elif source in ("gz", "tar"):
        extract_tar(path, dest, job, report)
    else:
        check_listing(exe, path, job)
        try:
            seven_zip(exe, ["x", "-o" + dest, "--", path], cancel=job.cancel, report=report, password=job.password)
        except proc.Failed as e:
            if any("Dangerous link" in line or "Dangerous symbolic link" in line for line in e.tail):      # 7-Zip 23 refuses these itself
                raise ConversionError(LINK_OUT)
            raise ConversionError("This archive is damaged or cannot be read: %s" % e)
    assert_contained(dest)


def safe_name(name):
    """Names a command line could take for an option ("-x") or a 7-Zip list file ("@x")."""
    return "./" + name if re.match(r"[-@]", name) else name


AS_NAMED = ["-snl", "-spd"]            # links are stored as links, and * or ? in a name is not a wildcard


def make_archive(names, to, out, cwd, job, report):
    """Puts `names` (relative to cwd) into the archive `out`."""
    if to in ("tar", "gz"):
        write_tar(names, out, cwd, to == "gz", job, report)
        return
    seven_zip(job.engines["sevenZip"], ["a", "-t" + to, *AS_NAMED, "-mx=5", out, *[safe_name(n) for n in names]], cwd=cwd, cancel=job.cancel, report=report)


def pack(folder, to, job, report):
    """What was unpacked from one archive -> another."""
    entries = sorted(os.listdir(folder))
    if not entries:
        raise ConversionError("The archive is empty")
    only = os.path.join(folder, entries[0])
    if to == "gz" and len(entries) == 1 and os.path.isfile(only) and not os.path.islink(only):
        out = job.out(name=entries[0] + ".gz")                       # report.txt -> report.txt.gz
        gzip_file(only, out, job, report)
        return out
    out = job.out("tar.gz" if to == "gz" else to)
    make_archive(entries if to in ("tar", "gz") or len(entries) <= 150 else ["."], to, out, folder, job, report)
    return out


class Archives:
    name = "archive"

    def supports(self, source, to, engines):
        if not engines["sevenZip"] or source == to:
            return False
        if source == "rar" and not detected.tools()["rar"]:
            return False
        return (source in FROM and (to in TO or to == "folder")) or (source == "folder" and to in TO)

    def run(self, job):
        if job.source == "folder":                               # stored next to the folder
            out = job.out("tar.gz" if job.to == "gz" else job.to)
            src = os.path.normpath(job.src)
            names = [os.path.basename(src)]
            make_archive(names, job.to, out, os.path.dirname(src), job, job.progress)
            return [out]
        with temp_dir() as work:
            unpacked = os.path.join(work, "files")
            os.mkdir(unpacked)
            if job.to != "folder":
                extract(job.src, job.source, unpacked, job, scaled(job.progress, 0, 0.5))
                return [pack(unpacked, job.to, job, scaled(job.progress, 0.5, 0.5))]
            extract(job.src, job.source, unpacked, job, scaled(job.progress, 0, 0.9))
            entries = os.listdir(unpacked)
            if not entries:
                raise ConversionError("The archive is empty")
            # everything inside one top-level folder: that folder is used directly, not nested in another
            first = os.path.join(unpacked, entries[0])
            single = len(entries) == 1 and os.path.isdir(first) and not os.path.islink(first)
            out = job.out(name=entries[0] if single else job.base)
            shutil.copytree(first if single else unpacked, out, symlinks=True)
            if not single:                                       # the temporary folder is private: the new one is an ordinary folder
                mask = os.umask(0)
                os.umask(mask)
                os.chmod(out, 0o777 & ~mask)
            return [out]

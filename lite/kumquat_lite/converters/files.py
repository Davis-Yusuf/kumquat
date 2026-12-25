# SPDX-License-Identifier: AGPL-3.0-or-later
"""Choosing names, moving finished results into place, and reading text files. Engines write into a staging folder; only complete
results are moved next to the original, under a name nothing else has."""
import errno
import os
import shutil
import tempfile

STAGE_PREFIX = ".kumquat-part-"


def split_name(name, is_dir):
    """"a.tar.gz" -> ("a", ".tar.gz"), for putting " (1)" in front of the extension."""
    if is_dir:
        return name, ""
    if name.lower().endswith(".tar.gz") and len(name) > 7:
        return name[:-7], name[-7:]
    return os.path.splitext(name)


def candidates(folder, name, is_dir=False):
    base, ext = split_name(name, is_dir)
    yield os.path.join(folder, name)
    n = 1
    while True:
        yield os.path.join(folder, "%s (%d)%s" % (base, n, ext))
        n += 1


def free_name(folder, name, is_dir=False):
    for path in candidates(folder, name, is_dir):
        if not os.path.lexists(path):
            return path


def publish(staged, folder):
    """Moves a finished file or folder into `folder` without ever replacing anything, and returns where it ended up."""
    is_dir = os.path.isdir(staged) and not os.path.islink(staged)
    for target in candidates(folder, os.path.basename(staged), is_dir):
        if os.path.lexists(target):
            continue
        try:
            _move(staged, target, is_dir)
            return target
        except FileExistsError:
            continue


def _move(staged, target, is_dir):
    if os.stat(os.path.dirname(target)).st_dev != os.lstat(staged).st_dev:       # staged elsewhere: copied beside the target first
        holder = tempfile.mkdtemp(prefix=STAGE_PREFIX, dir=os.path.dirname(target))
        try:
            near = os.path.join(holder, os.path.basename(staged))
            if is_dir:
                shutil.copytree(staged, near, symlinks=True)
            else:
                shutil.copyfile(staged, near)
            _move(near, target, is_dir)
        finally:
            shutil.rmtree(holder, ignore_errors=True)
        return
    if is_dir:
        os.mkdir(target)                       # claims the name; renaming onto an empty folder replaces it
        try:
            mode = os.stat(target).st_mode & 0o7777
            os.chmod(staged, mode)
            os.rename(staged, target)
        except BaseException:
            try:
                os.rmdir(target)
            except OSError:
                pass
            raise
        return
    try:
        os.link(staged, target)                # atomic, and fails when the name is taken
        os.unlink(staged)
    except FileExistsError:
        raise
    except OSError as e:
        if e.errno not in (errno.EPERM, errno.ENOTSUP, errno.EOPNOTSUPP, errno.ENOSYS, errno.EMLINK, errno.EACCES):
            raise
        os.close(os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o666))       # FAT and some network shares have no hard links
        try:
            os.replace(staged, target)
        except BaseException:
            os.unlink(target)
            raise


def read_text(path):
    """Text file -> str: UTF-8 and UTF-16 byte order marks, with Windows-1252 as the fallback for legacy files."""
    with open(path, "rb") as f:
        data = f.read()
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16", "replace")
    if data[:3] == b"\xef\xbb\xbf":
        data = data[3:]
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return data.decode("cp1252", "replace")


def write_text(path, text):
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text)


def temp_dir():
    return tempfile.TemporaryDirectory(prefix="kumquat-")

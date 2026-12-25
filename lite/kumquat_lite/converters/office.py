# SPDX-License-Identifier: AGPL-3.0-or-later
"""LibreOffice, run headless as a separate process. Kumquat keeps profiles of its own (never the user's), one per running
LibreOffice: macros off, linked content never updated or fetched, and a proxy that leads nowhere."""
import contextlib
import glob
import hashlib
import os
import pathlib
import shutil
import socket
import time

from . import proc
from .errors import Cancelled, ConversionError
from .files import temp_dir
from ..catalog import OFFICE

PROFILES = 3
TO = {"doc": ["pdf", "docx", "doc", "rtf", "odt"], "sheet": ["xlsx", "xls", "ods", "pdf"], "slide": ["pptx", "ppt", "pdf"]}
FILTER = {"docx": "docx:MS Word 2007 XML", "doc": "doc:MS Word 97", "rtf": "rtf:Rich Text Format", "odt": "odt:writer8",
          "xlsx": "xlsx:Calc MS Excel 2007 XML", "xls": "xls:MS Excel 97", "ods": "ods:calc8",
          "pptx": "pptx:Impress MS PowerPoint 2007 XML", "ppt": "ppt:MS PowerPoint 97", "pdf": "pdf"}
DEAD_PROXY = "http://127.0.0.1:9"
OFFLINE_ENV = {"http_proxy": DEAD_PROXY, "https_proxy": DEAD_PROXY, "HTTP_PROXY": DEAD_PROXY, "HTTPS_PROXY": DEAD_PROXY, "ftp_proxy": DEAD_PROXY,
               "all_proxy": DEAD_PROXY, "ALL_PROXY": DEAD_PROXY, "no_proxy": None, "NO_PROXY": None}

SETTINGS = [
    ("/org.openoffice.Office.Common/Security/Scripting", "MacroSecurityLevel", "3"),
    ("/org.openoffice.Office.Common/Security/Scripting", "DisableMacrosExecution", "true"),
    ("/org.openoffice.Office.Common/Security/Scripting", "BlockUntrustedRefererLinks", "true"),
    ("/org.openoffice.Office.Writer/Content/Update", "Link", "0"),           # Writer: 0 never
    ("/org.openoffice.Office.Calc/Content/Update", "Link", "1"),             # Calc: 1 never
    ("/org.openoffice.Office.Java/VirtualMachine", "Enable", "false"),
    ("/org.openoffice.Inet/Settings", "ooInetProxyType", "2"),
    ("/org.openoffice.Inet/Settings", "ooInetHTTPProxyName", "127.0.0.1"),
    ("/org.openoffice.Inet/Settings", "ooInetHTTPProxyPort", "9"),
    ("/org.openoffice.Inet/Settings", "ooInetHTTPSProxyName", "127.0.0.1"),
    ("/org.openoffice.Inet/Settings", "ooInetHTTPSProxyPort", "9"),
    ("/org.openoffice.Inet/Settings", "ooInetNoProxy", ""),
]


def cache_dir():
    xdg = os.environ.get("XDG_CACHE_HOME", "")
    return os.path.join(xdg if os.path.isabs(xdg) else os.path.join(os.path.expanduser("~"), ".cache"), "kumquat-lite")


def _write_settings(profile):
    path = os.path.join(profile, "user", "registrymodifications.xcu")
    if os.path.exists(path):
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    items = "".join('<item oor:path="%s"><prop oor:name="%s" oor:op="fuse"><value>%s</value></prop></item>\n' % s for s in SETTINGS)
    with open(path, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n<oor:items xmlns:oor="http://openoffice.org/2001/registry" '
                'xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n%s</oor:items>\n' % items)


def _lock(root, slot):
    """A socket in Linux's abstract namespace: one listener per name, across processes, freed by the kernel however its owner ends."""
    name = "\0kumquat-lite-lo-%d-%s-%d" % (os.getuid(), hashlib.sha256(root.encode("utf-8", "surrogateescape")).hexdigest()[:24], slot)
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        s.bind(name)
        return s
    except OSError:
        s.close()
        return None


@contextlib.contextmanager
def profile(cancel):
    root = cache_dir()
    os.makedirs(root, mode=0o700, exist_ok=True)
    held = None
    while held is None:
        for slot in range(1, PROFILES + 1):
            if cancel is not None and cancel.is_set():
                raise Cancelled()
            held = _lock(root, slot)
            if held:
                break
        else:
            time.sleep(0.2)
    try:
        folder = os.path.join(root, "lo-profile-%d" % slot)
        _write_settings(folder)
        yield folder
    finally:
        held.close()


def convert(soffice, src, source, to, out, cancel=None):
    """src (of format `source`) -> the file `out`."""
    with profile(cancel) as folder, temp_dir() as work:
        # a plain name of our own: the user's may hold characters LibreOffice reads as something else
        plain = os.path.join(work, "input." + source)
        shutil.copyfile(src, plain)
        made = os.path.join(work, "out")
        os.mkdir(made)
        args = [soffice, "-env:UserInstallation=" + pathlib.Path(folder).as_uri(), "--headless", "--norestore", "--nolockcheck",
                "--nodefault", "--convert-to", FILTER[to], "--outdir", made, plain]
        proc.run(args, cancel=cancel, env=OFFLINE_ENV, timeout=300, cwd=work)
        found = glob.glob(os.path.join(made, "*." + to))
        if not found or os.path.getsize(found[0]) == 0:
            raise ConversionError("LibreOffice could not open this file. It may be damaged")
        shutil.copyfile(found[0], out)
    return out


def group_of_office(ext):
    return next((g for g, exts in OFFICE.items() if ext in exts), None)


class Office:
    name = "libreoffice"

    def supports(self, source, to, engines):
        group = group_of_office(source)
        return bool(engines["soffice"]) and source != to and bool(group) and to in TO[group]

    def run(self, job):
        return [convert(job.engines["soffice"], job.src, job.source, job.to, job.out(), job.cancel)]

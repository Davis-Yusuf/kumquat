# SPDX-License-Identifier: AGPL-3.0-or-later
"""Where things are: installed (/usr/lib/kumquat-lite holds kumquat_lite, python and vendor) or run from the source tree
(lite/kumquat_lite, with python/ at the top of the repository)."""
import os
import sys

PACKAGE_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))      # the folder that holds kumquat_lite


def scripts_dir():
    for d in (os.path.join(PACKAGE_ROOT, "python"), os.path.join(os.path.dirname(PACKAGE_ROOT), "python")):
        if os.path.isfile(os.path.join(d, "helper.py")):
            return d
    return os.path.join(PACKAGE_ROOT, "python")


def vendor_dir():
    return os.environ.get("KUMQUAT_LITE_VENDOR") or os.path.join(PACKAGE_ROOT, "vendor")


def python():
    return sys.executable or "/usr/bin/python3"


def python_env(*first):
    """Environment for one of our own Python helpers: the bundled packages come before the system's, the user's are left out."""
    path = [*first, vendor_dir()]
    return {"PYTHONPATH": os.pathsep.join(p for p in path if os.path.isdir(p)), "PYTHONHOME": None, "PYTHONNOUSERSITE": "1", "PYTHONSAFEPATH": None}

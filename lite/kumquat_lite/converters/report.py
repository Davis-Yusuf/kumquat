# SPDX-License-Identifier: AGPL-3.0-or-later
"""Progress lines from a worker task."""


def progress(fraction):
    print("KUMQUAT_PROGRESS %.3f" % min(0.99, fraction), flush=True)

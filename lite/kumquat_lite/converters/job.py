# SPDX-License-Identifier: AGPL-3.0-or-later
"""One step of a conversion, as an engine sees it."""
from .errors import Cancelled


class Job:
    def __init__(self, src, source, to, out_dir, base, *, final=None, engines, progress=None, cancel=None, password=None, real_dir=None):
        self.src, self.source, self.to = src, source, to
        self.dir, self.base = out_dir, base          # dir: the staging folder the result is written to
        self.final = final or to                     # what the whole conversion is for, when this step makes an intermediate
        self.engines = engines
        self.progress = progress
        self.cancel = cancel
        self.password = password
        self.real_dir = real_dir                     # where the result will be moved to

    def report(self, fraction):
        if self.progress:
            self.progress(min(1.0, max(0.0, fraction)))

    def check(self):
        if self.cancel is not None and self.cancel.is_set():
            raise Cancelled()

    def out(self, ext=None, name=None):
        import os
        return os.path.join(self.dir, name or "%s.%s" % (self.base, ext or self.to))


def scaled(progress, offset, share):
    """A function that maps a step's 0..1 onto `share` of the whole job starting at `offset`; None when nobody listens."""
    return (lambda f: progress(offset + f * share)) if progress else None

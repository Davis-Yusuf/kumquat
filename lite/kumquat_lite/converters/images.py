# SPDX-License-Identifier: AGPL-3.0-or-later
"""Pictures: Pillow (in worker.py) for the common formats, libheif's tools for HEIC and AVIF, librsvg (else PyMuPDF) for SVG."""
import os
import shutil

from . import proc, worker_call
from .errors import ConversionError
from .files import temp_dir
from .. import engines as detected
from ..catalog import exts_in_group

PILLOW = ("png", "jpg", "webp", "bmp", "gif", "tiff")
TARGETS = (*PILLOW, "pdf", "heic", "avif")
HEIF_QUALITY = {"heic": 85, "avif": 60}


def decode_heif(tool, src, work, cancel):
    """HEIC or AVIF -> PNG, rotated as the file says."""
    out = os.path.join(work, "decoded.png")
    try:
        proc.run([tool, src, out], cancel=cancel, timeout=600)
    except proc.Failed:
        raise ConversionError("Could not read this picture. It may be damaged, or its codec is not installed")
    if not os.path.isfile(out):                                # a file with several pictures: decoded-1.png, decoded-2.png ...
        out = os.path.join(work, "decoded-1.png")
    if not os.path.isfile(out):
        raise ConversionError("Could not read this picture")
    return out


def rasterise_svg(tool, src, work, cancel, form="png"):
    out = os.path.join(work, "drawn." + form)
    args = [tool, "--format", form]
    if form == "png":
        args += ["--dpi-x", "192", "--dpi-y", "192", "--zoom", "2"]           # twice the screen's 96 dpi, so it prints sharply
    try:
        proc.run([*args, "--output", out, src], cancel=cancel, timeout=300)
    except proc.Failed:
        raise ConversionError("Could not read this SVG picture. It may be damaged")
    return out


class Images:
    name = "images"

    def supports(self, source, to, engines):
        if source == to or source not in exts_in_group("image") or to not in TARGETS or not engines["pdf"]:
            return False
        tools = detected.tools()
        if source in ("heic", "avif") and not tools["heif_dec"]:
            return False
        if to == "heic":
            return tools["heic_encode"]
        if to == "avif":
            return tools["avif_encode"]
        return True

    def run(self, job):
        tools = detected.tools()
        out = job.out()
        with temp_dir() as work:
            src, source = job.src, job.source
            oriented = False                                   # whether the decoder has applied the file's rotation
            if source in ("heic", "avif"):
                src, source, oriented = decode_heif(tools["heif_dec"], src, work, job.cancel), "png", True
            elif source == "svg":
                # librsvg reads only what lies beside the SVG or below, never the network
                if tools["rsvg"]:
                    if job.to == "pdf":
                        shutil.copyfile(rasterise_svg(tools["rsvg"], job.src, work, job.cancel, "pdf"), out)
                        return [out]
                    src, source = rasterise_svg(tools["rsvg"], job.src, work, job.cancel), "png"
            if job.to in ("heic", "avif"):
                middle = os.path.join(work, "pixels.png")
                worker_call.run("image", {"src": src, "source": source, "out": middle, "to": "png", "oriented": oriented}, job.cancel)
                made = os.path.join(work, "encoded." + job.to)
                flags = ["-A"] if job.to == "avif" else []
                proc.run([tools["heif_enc"], *flags, "-q", str(HEIF_QUALITY[job.to]), "-o", made, middle], cancel=job.cancel, timeout=900)
                shutil.copyfile(made, out)
            else:
                worker_call.run("image", {"src": src, "source": source, "out": out, "to": job.to, "oriented": oriented}, job.cancel)
        if not os.path.isfile(out):
            raise ConversionError("The picture could not be written")
        return [out]

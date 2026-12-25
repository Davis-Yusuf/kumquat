# SPDX-License-Identifier: AGPL-3.0-or-later
"""Markup documents. Pandoc (as packaged by the distribution, 2.9 or newer) converts between them; plain text is read by our own
code, which Pandoc has no reader for. Nothing Pandoc does may reach the network: its proxy is a port nothing listens on."""
import html
import json
import os
import re

from . import proc, worker_call
from .errors import ConversionError
from .files import read_text, temp_dir, write_text
from .office import OFFLINE_ENV
from .. import engines as detected

READ = {"docx": "docx", "odt": "odt", "rtf": "rtf", "md": "markdown", "html": "html", "epub": "epub"}
WRITE = {"docx": "docx", "odt": "odt", "rtf": "rtf", "md": "gfm", "html": "html5", "txt": "plain", "epub": "epub3"}
BAD_XML = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")

CSS = ("@page { margin: 17.8mm 20.3mm } body { font: 11pt/1.5 Calibri, Carlito, Arial, sans-serif; color: #111 } "
       "table { border-collapse: collapse } td, th { border: 1px solid #bbb; padding: 3pt 6pt; vertical-align: top } img { max-width: 100% }")


def text_to_html(text, title):
    body = "".join("<p>%s</p>" % html.escape(p).replace("\n", "<br>") for p in re.split(r"\n{2,}", BAD_XML.sub("", text.replace("\r\n", "\n").replace("\r", "\n"))) if p.strip())
    return '<!doctype html><html><head><meta charset="utf-8"><title>%s</title><style>%s</style></head><body>%s</body></html>' % (html.escape(title), CSS, body)


def pandoc(exe, src, source, to, out, title, cancel=None, cwd=None, resources=None):
    """src (of format `source`) -> the file `out`. `resources`: the folder that pictures named in the source are looked for in."""
    version = detected.tools()["pandoc_version"]
    with temp_dir() as work:
        if source in ("md", "html"):                     # Pandoc reads UTF-8 only
            text = read_text(src)
            src = os.path.join(work, "input." + source)
            write_text(src, text)
        args = [exe, "-f", READ[source], "-t", WRITE[to], "-o", out]
        metadata = {}
        if to == "html":
            args += ["--standalone", "--embed-resources" if version >= (2, 19) else "--self-contained"]
            metadata["pagetitle"] = title
        elif to == "rtf":
            args += ["--standalone"]
        elif to in ("md", "txt"):
            args += ["--wrap=none"]
        elif to == "epub":
            metadata["title"] = title
        if metadata:                                     # a metadata file yields to what the document itself says
            meta = os.path.join(work, "meta.json")
            write_text(meta, json.dumps(metadata))
            args += ["--metadata-file", meta]
        folder = resources or os.path.dirname(os.path.abspath(src))
        args += ["--resource-path", folder, src]
        proc.run(args, cancel=cancel, cwd=cwd or folder, env=OFFLINE_ENV, timeout=120)
    if not os.path.isfile(out):
        raise ConversionError("Pandoc produced no output")
    return out


class Pandoc:
    """docx, odt, rtf, md, html and epub to each other (rtf is read only by Pandoc 2.14.2 and later: LibreOffice reads it first)."""
    name = "pandoc"

    def supports(self, source, to, engines):
        if not engines["pandoc"] or source == to or source not in READ or to not in WRITE:
            return False
        return source != "rtf" or detected.tools()["pandoc_version"] >= (2, 14, 2)

    def run(self, job):
        out = job.out()
        src_dir = os.path.dirname(os.path.abspath(job.src))
        pandoc(job.engines["pandoc"], job.src, job.source, job.to, out, job.base, job.cancel, cwd=src_dir, resources=src_dir)
        if job.to == "docx" and job.source in ("md", "html", "epub") and job.engines["pdf"]:
            worker_call.run("polish_docx", {"path": out}, job.cancel)
        return [out]


class Text:
    """Plain text to Word, Markdown, HTML and EPUB."""
    name = "text"

    def supports(self, source, to, engines):
        if source != "txt":
            return False
        return (to == "html") or (to == "docx" and bool(engines["pdf"])) or (to in ("md", "epub") and bool(engines["pandoc"]))

    def run(self, job):
        out = job.out()
        text = read_text(job.src)
        if job.to == "docx":
            worker_call.run("text_docx", {"src": job.src, "out": out, "mono": job.final in ("pdf", "png", "jpg")}, job.cancel)
        elif job.to == "html":
            write_text(out, text_to_html(text, job.base))
        else:
            with temp_dir() as work:
                page = os.path.join(work, "text.html")
                write_text(page, text_to_html(text, job.base))
                pandoc(job.engines["pandoc"], page, "html", job.to, out, job.base, job.cancel)
        return [out]

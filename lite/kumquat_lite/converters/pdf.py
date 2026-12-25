# SPDX-License-Identifier: AGPL-3.0-or-later
"""PDF conversion with the same Python scripts as Kumquat (python/), each run as a separate process, and pages as pictures."""
import json
import os
import shutil

from . import layout, proc, worker_call
from .errors import ConversionError
from .files import temp_dir, write_text
from .job import scaled
from .markup import pandoc


def timeout_for(src):
    """A long PDF (or a scan, which is read page by page) needs longer than a short one."""
    try:
        pages = max(1, -(-os.path.getsize(src) // 60000))
    except OSError:
        pages = 1
    return min(4 * 3600, 600 + -(-pages // 10) * 120)


def script(job, name, args, src, progress=None):
    def on_line(line):
        if progress and line.startswith("KUMQUAT_PROGRESS "):
            progress(min(0.99, float(line.split()[1])))

    env = layout.python_env()
    env["KUMQUAT_TESSERACT"] = shutil.which("tesseract") or ""            # pdf_ocr.py reads scans with it when RapidOCR is absent
    env["OMP_THREAD_LIMIT"] = "1"           # Tesseract's own threads fight each other when pages of several jobs are read at once
    proc.run([job.engines["pdf"], "-W", "ignore", "-B", "-s", os.path.join(layout.scripts_dir(), name), *args], cancel=job.cancel,
             on_line=on_line, env=env, timeout=timeout_for(src))


class PdfEngine:
    name = "pdf"

    def supports(self, source, to, engines):
        if source != "pdf" or not engines["pdf"]:
            return False
        return to in ("docx", "xlsx", "pptx", "md", "html", "txt") or (to == "epub" and bool(engines["pandoc"]))

    def run(self, job):
        with temp_dir() as copies:
            readable = os.path.join(copies, os.path.basename(job.src))           # the same name: it may become the title
            if worker_call.run("repair_fonts", {"src": job.src, "out": readable}, job.cancel):
                return self.convert(job, readable)
            return self.convert(job, job.src)

    def convert(self, job, src):
        to = job.to
        out = job.out()
        if to == "docx":
            script(job, "pdf_to_docx.py", [src, out], src, job.progress)
        elif to == "xlsx":
            with temp_dir() as tmp:
                data = os.path.join(tmp, "tables.json")
                script(job, "pdf_to_tables.py", [src, data], src, scaled(job.progress, 0, 0.9))
                worker_call.run("tables_xlsx", {"data": data, "out": out}, job.cancel)
        elif to == "pptx":
            with temp_dir() as tmp:
                script(job, "pdf_to_layout.py", [src, tmp], src, scaled(job.progress, 0, 0.9))
                worker_call.run("layout_pptx", {"folder": tmp, "out": out}, job.cancel, scaled(job.progress, 0.9, 0.1))
        elif to == "epub":
            with temp_dir() as tmp:
                page = os.path.join(tmp, "book.html")
                script(job, "pdf_to_text.py", [src, page, "html"], src, job.progress)
                pandoc(job.engines["pandoc"], page, "html", "epub", out, job.base, job.cancel)
        else:
            args = [src, out, to]
            if to == "md":                          # the images folder is made only when the PDF has pictures worth keeping
                from .files import free_name
                wanted = os.path.basename(free_name(job.real_dir, job.base + "_images", True))
                args.append(os.path.join(job.dir, wanted))
            script(job, "pdf_to_text.py", args, src, job.progress)
        if not os.path.isfile(out):
            raise ConversionError("The PDF engine produced no output")
        return [out]


class Pages:
    """PDF pages as pictures, 200 dpi: one file, or a folder of them."""
    name = "pages"

    def supports(self, source, to, engines):
        return source == "pdf" and to in ("png", "jpg") and bool(engines["pdf"])

    def run(self, job):
        made = worker_call.run("render_pages", {"src": job.src, "dir": job.dir, "base": job.base, "to": job.to}, job.cancel, job.progress)
        return made

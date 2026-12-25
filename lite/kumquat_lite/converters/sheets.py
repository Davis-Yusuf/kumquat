# SPDX-License-Identifier: AGPL-3.0-or-later
"""Spreadsheets. LibreOffice converts between the Office formats and makes the PDF; openpyxl (and the csv module) read the cells
for CSV, TSV, HTML and JSON, and write the workbook made from a CSV or TSV file."""
import os

from . import worker_call
from .files import temp_dir
from .job import scaled
from .office import convert
from ..catalog import exts_in_group

TEXT = ("csv", "tsv", "html", "json")


class Sheets:
    name = "sheets"

    def supports(self, source, to, engines):
        if source == to or source not in exts_in_group("sheet") or not engines["pdf"]:       # openpyxl runs in the same Python
            return False
        office = bool(engines["soffice"])
        if source in ("xlsx", "xls", "ods"):
            # LibreOffice does the Office formats itself (the Office engine); here are the text ones
            return to in TEXT and (source == "xlsx" or office)
        if to in ("xlsx", "tsv", "csv", "html", "json"):
            return True
        return office and to in ("xls", "ods", "pdf")

    def run(self, job):
        with temp_dir() as work:
            src, source = job.src, job.source
            if source in ("xls", "ods"):
                src = os.path.join(work, "book.xlsx")
                convert(job.engines["soffice"], job.src, source, "xlsx", src, job.cancel)
                source = "xlsx"
            if source in ("csv", "tsv") and job.to in ("xls", "ods", "pdf"):
                book = os.path.join(work, "book.xlsx")
                worker_call.run("sheet", {"src": src, "source": source, "to": "xlsx", "dir": work, "base": "book", "print": job.to == "pdf"}, job.cancel)
                out = job.out()
                convert(job.engines["soffice"], book, "xlsx", job.to, out, job.cancel)
                return [out]
            params = {"src": src, "source": source, "to": job.to, "dir": job.dir, "base": job.base}
            if source == "xlsx" and worker_call.run("needs_recalculation", {"src": src}, job.cancel):
                if job.engines["soffice"]:                     # formulas with no stored result: LibreOffice works them out
                    params["src"] = os.path.join(work, "computed.xlsx")
                    convert(job.engines["soffice"], src, "xlsx", "xlsx", params["src"], job.cancel)
            return worker_call.run("sheet", params, job.cancel, scaled(job.progress, 0, 1))

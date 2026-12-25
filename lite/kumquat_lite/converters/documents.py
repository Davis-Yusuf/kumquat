# SPDX-License-Identifier: AGPL-3.0-or-later
"""Word documents and PDF pages (worker tasks; python-docx and PyMuPDF)."""
import os

from .report import progress

MAX_PIXELS = 100_000_000          # a page larger than this at 200 dpi is drawn smaller


def _a4(document):
    from docx.shared import Mm
    for s in document.sections:
        s.page_width, s.page_height = Mm(210), Mm(297)
        s.top_margin = s.bottom_margin = Mm(17.8)
        s.left_margin = s.right_margin = Mm(20.3)


def text_docx(src, out, mono=False):
    import docx
    from docx.shared import Pt
    from .files import read_text
    from .markup import BAD_XML

    document = docx.Document()
    _a4(document)
    if mono:                                        # printed text keeps its columns
        style = document.styles["Normal"]
        style.font.name = "Liberation Mono"
        style.font.size = Pt(10)
        style.paragraph_format.space_after = Pt(0)
    text = read_text(src).replace("\r\n", "\n").replace("\r", "\n")
    for line in BAD_XML.sub("", text.rstrip("\n")).split("\n"):
        document.add_paragraph(line)
    document.save(out)


def polish_docx(path):
    """Pandoc's Word files have US Letter pages and tables without rules."""
    import docx
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    document = docx.Document(path)
    _a4(document)
    for table in document.element.body.iter(qn("w:tbl")):
        properties = table.tblPr
        for old in properties.findall(qn("w:tblBorders")):
            properties.remove(old)
        borders = OxmlElement("w:tblBorders")
        for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
            line = OxmlElement("w:" + side)
            line.set(qn("w:val"), "single")
            line.set(qn("w:sz"), "4")
            line.set(qn("w:color"), "999999")
            borders.append(line)
        # the schema fixes the order inside tblPr
        later = ("shd", "tblLayout", "tblCellMar", "tblLook", "tblCaption", "tblDescription", "tblPrChange")
        after = next((c for c in properties if c.tag in [qn("w:" + n) for n in later]), None)
        if after is None:
            properties.append(borders)
        else:
            after.addprevious(borders)
    document.save(path)


def render_pages(src, dir, base, to):
    import pymupdf

    with pymupdf.open(src) as doc:
        if doc.needs_pass:
            raise RuntimeError("This file is password-protected")
        count = len(doc)
        if not count:
            raise RuntimeError("This PDF has no pages")
        folder = dir
        if count > 1:
            folder = os.path.join(dir, "%s (%s)" % (base, to.upper()))
            os.mkdir(folder)
        made = []
        for n, page in enumerate(doc):
            progress(0.95 * n / count)
            scale = 200 / 72
            area = page.rect.width * page.rect.height * scale * scale
            if area > MAX_PIXELS:
                scale *= (MAX_PIXELS / area) ** 0.5
            pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
            out = os.path.join(folder, "%s.%s" % (base, to) if count == 1 else "%s-%d.%s" % (base, n + 1, to))
            with open(out, "xb") as f:
                f.write(pix.tobytes("png") if to == "png" else pix.tobytes("jpeg", jpg_quality=92))
            made.append(out)
    return made


def repair_fonts(src, out):
    """LibreOffice 7.3 (Mint 21) declares fonts with no height at all. MuPDF older than 1.26 then drops every line set in them, so
    such a file is read from a copy that declares the usual height. Returns whether a copy was written."""
    import pymupdf

    if tuple(int(n) for n in pymupdf.VersionBind.split(".")[:2]) >= (1, 26):
        return False
    try:
        doc = pymupdf.open(src, filetype="pdf")
    except Exception:
        return False                                  # the reader of the file says what is wrong with it
    with doc:
        if doc.needs_pass:
            return False
        broken = []
        for x in range(1, doc.xref_length()):
            try:
                if doc.xref_get_key(x, "Type")[1] == "/FontDescriptor" and all(
                        doc.xref_get_key(x, k)[0] in ("int", "float", "real") and float(doc.xref_get_key(x, k)[1]) == 0 for k in ("Ascent", "Descent")):
                    broken.append(x)
            except Exception:
                continue
        for x in broken:
            doc.xref_set_key(x, "Ascent", "800")
            doc.xref_set_key(x, "Descent", "-200")
        if broken:
            doc.save(out)
    return bool(broken)


def pdf_needs_password(src):
    import pymupdf

    with pymupdf.open(src, filetype="pdf") as doc:
        return bool(doc.needs_pass)


TASKS = {"repair_fonts": repair_fonts, "text_docx": text_docx, "polish_docx": polish_docx, "render_pages": render_pages, "pdf_needs_password": pdf_needs_password}

# SPDX-License-Identifier: AGPL-3.0-or-later
"""Spreadsheet cells (worker tasks; openpyxl and csv)."""
import csv
import datetime
import html
import json
import os
import re

from .report import progress

NUMBER = re.compile(r"-?(0|[1-9]\d{0,14})(\.\d+)?([eE][+-]?\d{1,3})?\Z")
PDF_NUMBER = re.compile(r"-?(0|[1-9]\d{0,14})([.,]\d+)?\Z")

HTML_CSS = ("@page { margin: 17.8mm 20.3mm } body { font: 11pt/1.5 Calibri, Carlito, Arial, sans-serif; color: #111; margin: 0 } "
            "h2 { font-size: 16pt; margin: 14pt 0 6pt } table { border-collapse: collapse; margin: 6pt 0 } "
            "td, th { border: 1px solid #bbb; padding: 3pt 6pt; vertical-align: top } td { font-size: 9pt; white-space: nowrap } "
            "h2 { break-before: page } h2:first-child { break-before: auto }")


def _typed(text):
    """A CSV field as a number when it is written as one (a leading zero stays text), else as it is."""
    if NUMBER.match(text):
        value = float(text)
        if value.is_integer() and not re.search(r"[.eE]", text):
            return int(text)
        return value
    return text if text != "" else None


def _shown(value, number_format="General"):
    """A cell's value as a spreadsheet shows it (the common formats)."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, datetime.datetime):
        return value.strftime("%Y-%m-%d") if value.time() == datetime.time(0) else value.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(value, (datetime.date, datetime.time, datetime.timedelta)):
        return str(value)
    if isinstance(value, (int, float)):
        first = (number_format or "General").split(";")[0]
        decimals = re.search(r"0\.(0+)", first)
        places = len(decimals[1]) if decimals else 0
        if "%" in first:
            return "%.*f%%" % (places, value * 100)
        if re.search(r"#,##0|0\.0", first) and not re.search(r"[eE]\+", first):
            text = format(abs(value), ",.%df" % places if "#,##" in first else ".%df" % places)
            sign = re.search(r'[$€£]', first)
            return ("-" if value < 0 else "") + (sign[0] if sign else "") + text
        if isinstance(value, float):
            return str(int(value)) if value.is_integer() and abs(value) < 1e15 else "%.15g" % value
        return str(value)
    return str(value)


def _read(src, source):
    """-> [(sheet name, [[(value, shown), ...], ...])] with empty trailing rows and columns left out."""
    if source in ("csv", "tsv"):
        from .files import read_text
        text = read_text(src)
        first = text.split("\n", 1)[0]
        delimiter = "\t" if source == "tsv" else max([",", ";", "\t", "|"], key=first.count)
        csv.field_size_limit(1 << 30)
        try:
            rows = [[(_typed(c), c) for c in row] for row in csv.reader(text.splitlines(True), delimiter=delimiter)]
        except csv.Error as e:
            raise RuntimeError("This .%s file could not be read: %s" % (source, e))
        return [("Sheet1", rows)]
    book = _workbook(src, data_only=True)
    sheets = []
    for sheet in book.worksheets:
        rows = [[(c.value, _shown(c.value, c.number_format)) for c in row] for row in sheet.iter_rows()]
        while rows and all(v is None for v, _ in rows[-1]):
            rows.pop()
        width = max((i + 1 for row in rows for i, (v, _) in enumerate(row) if v is not None), default=0)
        rows = [row[:width] for row in rows]
        sheets.append((sheet.title, rows))
    return sheets


def _workbook(src, **options):
    import openpyxl
    with open(src, "rb") as f:                                       # a renamed file is not a workbook
        if f.read(2) != b"PK":
            raise RuntimeError("This is not a valid .xlsx file")
    try:
        return openpyxl.load_workbook(src, **options)
    except Exception:
        raise RuntimeError("This is not a valid .xlsx file")


def needs_recalculation(src):
    """True when a formula has no stored result (a file written by a program that does not calculate)."""
    formulas = _workbook(src)
    cells = [(s.title, c.coordinate) for s in formulas.worksheets for row in s.iter_rows() for c in row if c.data_type == "f"]
    if not cells:
        return False
    values = _workbook(src, data_only=True)
    return any(values[title][at].value is None for title, at in cells)


def _cell(sheet, row, column, value):
    from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
    if isinstance(value, str):
        value = ILLEGAL_CHARACTERS_RE.sub("", value)[:32767]
    cell = sheet.cell(row=row, column=column, value=value)
    if isinstance(value, str):
        cell.data_type = "s"                                         # text from a file is never a formula
    return cell


def _write_xlsx(sheets, out, print_setup=False):
    import openpyxl
    from openpyxl.utils import get_column_letter

    book = openpyxl.Workbook()
    book.remove(book.active)
    for name, rows in sheets:
        sheet = book.create_sheet(name[:31])
        widths = {}
        for r, row in enumerate(rows, 1):
            for c, value in enumerate(row, 1):
                if value is not None:
                    _cell(sheet, r, c, value)
                    widths[c] = max(widths.get(c, 8), len(str(value)))
        for c, width in widths.items():
            sheet.column_dimensions[get_column_letter(c)].width = min(60, width) + 2
        if print_setup:
            from openpyxl.worksheet.properties import PageSetupProperties
            sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
            sheet.page_setup.orientation = "landscape" if max(widths, default=1) > 7 else "portrait"
            sheet.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
            sheet.page_setup.fitToHeight = 0
    book.save(out)


def _objects(rows):
    """The first row names the columns; each later row that holds anything is one object."""
    if not rows:
        return []
    names, seen = [], set()
    width = max(len(r) for r in rows)
    for i in range(width):
        value, shown = rows[0][i] if i < len(rows[0]) else (None, "")
        base = shown if value is not None else "__EMPTY"
        name, n = base, 1
        while name in seen:
            name, n = "%s_%d" % (base, n), n + 1
        seen.add(name)
        names.append(name)

    def plain(v):
        if isinstance(v, (datetime.date, datetime.time)):
            return v.isoformat()
        if isinstance(v, datetime.timedelta):
            return str(v)
        return v

    return [{names[i]: plain(row[i][0]) if i < len(row) else None for i in range(width)}
            for row in rows[1:] if any(v is not None for v, _ in row)]


def sheet(src, source, to, dir, base, print=False):
    sheets = _read(src, source)
    safe = lambda s: re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", s).strip() or "Sheet"
    many = len(sheets) > 1
    if to == "xlsx":
        out = os.path.join(dir, base + ".xlsx")
        _write_xlsx([(n, [[v for v, _ in row] for row in rows]) for n, rows in sheets], out, print)
        return [out]
    if to in ("csv", "tsv"):
        made = []
        for name, rows in sheets:
            out = os.path.join(dir, "%s - %s.%s" % (base, safe(name), to) if many else "%s.%s" % (base, to))
            n = 1
            while os.path.lexists(out):                              # two sheet names that look alike once made safe
                out, n = os.path.join(dir, "%s - %s (%d).%s" % (base, safe(name), n, to)), n + 1
            with open(out, "x", encoding="utf-8-sig", newline="") as f:          # the BOM makes Excel read UTF-8 correctly
                csv.writer(f, delimiter="\t" if to == "tsv" else ",", lineterminator="\n").writerows([[s for _, s in row] for row in rows])
            made.append(out)
        return made
    out = os.path.join(dir, "%s.%s" % (base, to))
    if to == "json":
        data = {name: _objects(rows) for name, rows in sheets}
        with open(out, "x", encoding="utf-8") as f:
            json.dump(data[sheets[0][0]] if len(sheets) == 1 else data, f, ensure_ascii=False, indent=2)
        return [out]
    body = "".join(("<h2>%s</h2>" % html.escape(name) if many else "") + "<table>%s</table>" % "".join(
        "<tr>%s</tr>" % "".join("<td>%s</td>" % html.escape(s) for _, s in row) for row in rows) for name, rows in sheets)
    with open(out, "x", encoding="utf-8") as f:
        f.write('<!doctype html><html><head><meta charset="utf-8"><title>%s</title><style>%s</style></head><body>%s</body></html>' % (html.escape(base), HTML_CSS, body))
    return [out]


def tables_xlsx(data, out):
    with open(data, encoding="utf-8") as f:
        tables = json.load(f)
    if not tables:
        raise RuntimeError("This PDF has no text to put in a spreadsheet")
    number = lambda c: (float(c.replace(",", ".")) if "." in c or "," in c else int(c)) if PDF_NUMBER.match(c) else (c or None)
    sheets = []
    for n, t in enumerate(tables):
        progress(n / len(tables))
        name = "P%d text" % t["page"] if t["kind"] == "text" else "P%d T%d" % (t["page"], t["index"])
        sheets.append((name, [[number(c) for c in row] for row in t["rows"]]))
    _write_xlsx(sheets, out)


TASKS = {"sheet": sheet, "needs_recalculation": needs_recalculation, "tables_xlsx": tables_xlsx}

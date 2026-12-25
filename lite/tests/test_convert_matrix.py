# SPDX-License-Identifier: AGPL-3.0-or-later
"""Every pair in TARGET_ORDER, converted for real, and what each output holds is checked. A pair no engine can do is a failure,
not a skip. Needs every converter the package depends on or recommends.

    python3 lite/tests/test_convert_matrix.py [--only=mp4,pdf | --pairs=pdf:docx,md:pdf] [--jobs=4] [--keep=DIR]
"""
import argparse
import hashlib
import os
import sys
import time
import unittest
from concurrent.futures import ThreadPoolExecutor

import test_convert_support as s
from kumquat_lite import catalog, convert

DOC_WORDS = {"report": ["Quarterly Report", s.MARK, "Widget", "42"], "notes": [s.MARK, "Second line"], "readme": ["Title", s.MARK, "two"],
             "page": ["Page", s.MARK], "book": ["Title", s.MARK]}


def check(name, source, to, outs, profile):
    out = outs[0]
    for f in outs:
        assert os.path.isdir(f) or os.path.getsize(f) > 0, "empty output"
    group = catalog.group_of(source)
    if to == "folder":
        assert os.path.isdir(out), "not a folder"
    if group in ("archive", "folder"):
        return s.check_archive(out, to, name)
    if group in ("video", "audio"):
        return s.check_media(out, to)
    if group == "image":
        return s.two_colours(s.pixels(out, to))
    if group == "subtitle":
        t = s.read(out).decode("utf-8")
        s.has(t, s.SUB, "line")
        if to == "vtt":
            assert t.startswith("WEBVTT") and "00:00:01.000 --> 00:00:03.500" in t, "bad VTT"
        elif to == "srt":
            assert t.startswith("1\n00:00:01,000 --> 00:00:03,500"), "bad SRT"
        else:
            assert "-->" not in t and "<i>" not in t, "markup left in the text"
        return
    words = [s.MARK, "Second slide"] if group == "slide" else DOC_WORDS["report" if group == "pdf" else os.path.splitext(name)[0]] if group != "sheet" else None
    if to in ("png", "jpg"):
        if group == "slide":
            assert len(outs) == 2, "%d pictures for 2 slides" % len(outs)
        if group == "sheet":
            raise AssertionError("unexpected pair")
        return s.has(s.ocr(outs), *[w for w in words if w != "42"])
    if group == "sheet":
        if to == "pdf":
            return s.has(s.pdf_text(out), "Item", "Widget", "42", "Gadget")
        return s.check_sheet(out, to, profile)
    if to == "xlsx":
        import openpyxl
        cells = [",".join("" if v is None else str(v) for v in row) for w in openpyxl.load_workbook(out).worksheets for row in w.iter_rows(values_only=True)]
        return s.has(" ".join(cells), "Widget,42", "Gadget,7")
    if to == "pptx":
        s.has(s.zip_text(out, r"^ppt/slides/slide\d+\.xml$"), *(words if group == "slide" else [s.MARK]))
        copy = os.path.join(s.workdir(), "check.pptx")           # and it is a deck that opens
        s.shutil.copy(out, copy)
        return s.has(s.pdf_text(s.office(copy, "pdf", os.path.dirname(copy), profile)), *(words if group == "slide" else [s.MARK]))
    if to == "ppt":                                              # nothing here reads .ppt but LibreOffice: printed, then read
        assert s.read(out)[:4].hex() == "d0cf11e0", "not a PowerPoint 97 file"
        copy = os.path.join(s.workdir(), "check.ppt")
        s.shutil.copy(out, copy)
        return s.has(s.pdf_text(s.office(copy, "pdf", os.path.dirname(copy), profile)), *words)
    return s.has(s.document_text(out, to, profile), *words)


def digest(path):
    if os.path.isdir(path):
        return str(sorted(s.tree(path).items()))
    return hashlib.sha256(s.read(path)).hexdigest()


def run_matrix(only=None, pairs=None, jobs=4, keep=None):
    root = keep or s.workdir("kumquat-matrix-")
    into = os.path.join(root, "in")
    if not os.path.isdir(into):
        s.make_fixtures(root)
    by_source = {}
    for name in sorted(os.listdir(into)):
        by_source.setdefault(catalog.ext_of(os.path.join(into, name)), []).append(name)
    work, failures, count = [], [], 0
    for source, targets in catalog.TARGET_ORDER.items():
        if only and source not in only:
            continue
        for to in targets:
            if pairs and (source, to) not in pairs:
                continue
            count += 1
            if source not in by_source:
                failures.append("%s -> %s: no fixture" % (source, to))
            elif not convert.can_convert(source, to):
                failures.append("%s -> %s: no engine can do this pair" % (source, to))
            else:
                work += [(name, source, to) for name in by_source[source]]

    def one(item):
        name, source, to = item
        src = os.path.join(into, name)
        profile = s.workdir("lo-check-")
        started = time.time()
        try:
            before = digest(src)
            out_dir = s.tempfile.mkdtemp(prefix="%s-%s-" % (name, to), dir=root)
            seen = []
            outs = convert.convert_file(src, to, out_dir=out_dir, progress=seen.append)
            assert seen == sorted(seen) and all(0 <= v <= 1 for v in seen), "progress went backwards"
            assert not [n for n in os.listdir(out_dir) if n.startswith(".")], "something was left behind"
            check(name, source, to, outs, profile)
            assert digest(src) == before, "the original was changed"
            print("  ok   %-28s %6d ms" % ("%s -> %s" % (name, to), (time.time() - started) * 1000), flush=True)
        except Exception as e:
            line = "%s -> %s: %s" % (name, to, str(e).replace("\n", " ")[:300] or type(e).__name__)
            print("  FAIL " + line, flush=True)
            failures.append(line)
        finally:
            s.shutil.rmtree(profile, ignore_errors=True)

    with ThreadPoolExecutor(jobs) as pool:
        list(pool.map(one, work))
    print("\n%d pairs, %d conversions (some pairs have two fixtures), %d failed" % (count, len(work), len(failures)))
    for line in failures:
        print("  - " + line)
    return failures


class Matrix(unittest.TestCase):
    def test_every_pair_holds_its_content(self):
        self.assertEqual(run_matrix(), [])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--only")
    parser.add_argument("--pairs")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--keep")
    a = parser.parse_args()
    sys.exit(1 if run_matrix(a.only and a.only.split(","), a.pairs and {tuple(p.split(":")) for p in a.pairs.split(",")}, a.jobs, a.keep) else 0)

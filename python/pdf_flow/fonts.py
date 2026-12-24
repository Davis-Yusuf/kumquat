# SPDX-License-Identifier: AGPL-3.0-or-later
"""Measuring text in the fonts Word will use, so a line breaks where it did in the PDF."""

import re

import pymupdf

from pdf_fonts import installed, installed_font, installed_name, latin, line_height, math_font, norm, stand_in, word_family
from pdf_spans import TEXT_FLAGS

from .lines import is_bold, is_italic


def bare(name):
    """A font name without the six letters that mark a subset."""
    return re.sub(r"^[A-Z]{6}\+", "", name)


class FontMeter:
    """Which family Word draws a span in, and the natural width of a string in it."""

    def __init__(self, doc):
        self.doc = doc
        self.cache = {}
        self.xref = {}
        self.families = {}
        self.stretches = {}
        self.hyphenated = set()           # the words the text spells with a hyphen, as "three-year"
        self.hyphenating = False          # the PDF breaks words at the end of its justified lines
        self.headed = False               # the PDF tags its headings
        self.base = (None, 0)             # the family and size (half points) of the Normal style, which a run does not repeat

    def register(self, page):
        try:
            for xref, ext, kind, name, *_ in page.get_fonts(full=False):
                self.xref.setdefault(bare(name), xref)
        except Exception:
            pass

    def font(self, name):
        key = bare(name)
        if key not in self.cache:
            f = None
            xref = self.xref.get(key)
            if xref:
                try:
                    buf = self.doc.extract_font(xref)[3]
                    if buf and len(buf) < 4_000_000:
                        f = pymupdf.Font(fontbuffer=buf)
                except Exception:
                    f = None
            self.cache[key] = f
        return self.cache[key]

    def family(self, s):
        """The family Word draws the span in. Text outside the Latin scripts keeps the font's own name."""
        if math_font(s["font"], s["text"]):
            return "Cambria Math"
        if not installed() or not latin(s["text"]):
            own = word_family(s["font"]) or "Arial"
            return installed_name(own) or own
        key = bare(s["font"])
        if key not in self.families:
            self.families[key] = stand_in(s["font"], s["flags"], is_bold(s), is_italic(s), self.font(s["font"]))
        return self.families[key]

    def stretch(self, s):
        """The width, in percent, at which Word sets the stand-in for a font Windows lacks, so that it takes the room that font takes in the PDF and lines and pages break
        where they did: how far the PDF steps from letter to letter, over up to 2000 of the font's letters and figures, against the stand-in's own widths."""
        family, key = self.family(s), bare(s["font"])
        if family == "Cambria Math" or not latin(s["text"]) or norm(family) == norm(word_family(s["font"]) or "Arial"):
            return 100
        if key not in self.stretches:
            f = installed_font(family, is_bold(s), is_italic(s))
            want, got, letters = 0.0, 0.0, 0
            for page in self.doc if f else ():
                if letters >= 2000:
                    break
                if not any(bare(entry[3]) == key for entry in page.get_fonts()):
                    continue
                for block in page.get_text("rawdict", flags=TEXT_FLAGS)["blocks"]:
                    for span in (sp for line in block.get("lines", ()) for sp in line["spans"] if bare(sp["font"]) == key):
                        for c, after in zip(span["chars"], span["chars"][1:]):
                            if not (c["c"].isascii() and c["c"].isalnum() and after["c"].isalnum()):
                                continue
                            wide = c["bbox"][2] - c["bbox"][0]
                            step = after["origin"][0] - c["origin"][0]
                            want += wide if step - wide >= 0.35 else step              # wider tracking is written as letter spacing
                            got += f.text_length(c["c"], fontsize=span["size"])
                            letters += 1
            scale = round(100 * want / got) if letters >= 20 and got else 100
            self.stretches[key] = min(130, max(70, scale)) if abs(scale - 100) >= 3 else 100
        return self.stretches[key]

    def shrink(self, s):
        """The share of its size at which a stand-in is set: one far wider or narrower than a display font differs in height as well, so its size changes and not the shape of its letters."""
        wide = self.stretch(s)
        return wide / 100 if abs(wide - 100) > 12 else 1.0

    def height(self, s):
        """How tall Word sets a line of the span's family per point of the PDF's size, or None when that is not known."""
        h = line_height(self.family(s), is_bold(s), is_italic(s))
        return h and h * self.shrink(s)

    def advance(self, s, letter, size):
        """The width of one letter in the font Word draws it in: the installed family when there is one, since the widths of an embedded subset cannot be trusted, else as `width`."""
        f = installed_font(self.family(s), is_bold(s), is_italic(s))
        if f is None:
            return self.width(s, letter, size)
        try:
            return f.text_length(letter, fontsize=size) * self.stretch(s) / 100 or None
        except Exception:
            return None

    def width(self, s, text, size):
        """Natural width in the font Word will use, or None when it cannot be measured."""
        family = self.family(s)
        # the installed family is what Word draws, and the widths of an embedded subset can be wrong (a subset of Arial Narrow that measures as wide as Arial)
        f = installed_font(family, is_bold(s), is_italic(s)) or (self.font(s["font"]) if norm(family) == norm(word_family(s["font"]) or "Arial") or not installed() else None)
        if f is None:
            return None
        try:
            w = f.text_length(text, fontsize=size) * self.stretch(s) / 100
        except Exception:
            return None
        return w if w > 0 else None

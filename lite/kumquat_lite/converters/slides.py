# SPDX-License-Identifier: AGPL-3.0-or-later
"""PDF -> PowerPoint: slides that look like the pages (worker task). Each page's pictures, shapes and backgrounds are one picture
behind the text, and the text is real text boxes at the same places, fonts, sizes and colours, links included. The package is
written here (a .pptx is a ZIP of XML parts), so nothing more has to be installed."""
import json
import os
import re
import zipfile
from xml.sax.saxutils import escape

from .report import progress

EMU = 12700                       # per point
BAD_XML = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")

A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
NS = A + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
TYPE = "application/vnd.openxmlformats-officedocument."
TREE = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'


def _text(s):
    return escape(BAD_XML.sub("", s), {'"': "&quot;"})


def _rels(items):
    return HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">%s</Relationships>' % "".join(
        '<Relationship Id="rId%d" Type="%s" Target="%s"%s/>' % (i, kind, _text(target), ' TargetMode="External"' if external else "")
        for i, (kind, target, external) in enumerate(items, 1))


def _theme():
    colours = [("dk1", "000000"), ("lt1", "FFFFFF"), ("dk2", "1F497D"), ("lt2", "EEECE1"), ("accent1", "4F81BD"), ("accent2", "C0504D"),
               ("accent3", "9BBB59"), ("accent4", "8064A2"), ("accent5", "4BACC6"), ("accent6", "F79646"), ("hlink", "0000FF"), ("folHlink", "800080")]
    font = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/>'
    fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    return (HEAD + '<a:theme %s name="Kumquat"><a:themeElements><a:clrScheme name="Kumquat">%s</a:clrScheme>'
            '<a:fontScheme name="Kumquat"><a:majorFont>%s</a:majorFont><a:minorFont>%s</a:minorFont></a:fontScheme>'
            '<a:fmtScheme name="Kumquat"><a:fillStyleLst>%s</a:fillStyleLst><a:lnStyleLst>%s</a:lnStyleLst>'
            '<a:effectStyleLst>%s</a:effectStyleLst><a:bgFillStyleLst>%s</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'
            % (A, "".join('<a:%s><a:srgbClr val="%s"/></a:%s>' % (n, c, n) for n, c in colours), font, font, fill * 3,
               ('<a:ln w="9525">%s</a:ln>' % fill) * 3, "<a:effectStyle><a:effectLst/></a:effectStyle>" * 3, fill * 3))


def _box(n, x, y, w, h, paragraphs):
    return ('<p:sp><p:nvSpPr><p:cNvPr id="%d" name="Text %d"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
            '<p:spPr><a:xfrm><a:off x="%d" y="%d"/><a:ext cx="%d" cy="%d"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>'
            '<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>%s</p:txBody></p:sp>'
            % (n, n, x, y, max(1, w), max(1, h), paragraphs))


def _slide(shapes):
    return HEAD + "<p:sld %s><p:cSld>%s%s</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>" % (NS, TREE, shapes)


def layout_pptx(folder, out):
    with open(os.path.join(folder, "layout.json"), encoding="utf-8") as f:
        layout = json.load(f)
    pages = layout["pages"]
    if not pages:
        raise RuntimeError("This PDF has no pages")
    # one slide size for the whole deck: the first page's, kept within what PowerPoint accepts (1 to 56 inches)
    first = pages[0]
    fit = min(1.0, 4032 / max(first["w"], first["h"]))
    width, height = max(72.0, first["w"] * fit), max(72.0, first["h"] * fit)
    with zipfile.ZipFile(out, "x", zipfile.ZIP_DEFLATED) as z:
        overrides = []
        for n, page in enumerate(pages, 1):
            progress((n - 1) / len(pages))
            k = min(width / page["w"], height / page["h"])          # a page of another size is scaled to fit and centred
            ox, oy = (width - page["w"] * k) / 2, (height - page["h"] * k) / 2
            rels = [(REL + "slideLayout", "../slideLayouts/slideLayout1.xml", False)]
            shapes, ids = [], 1
            if page["background"]:
                name = "image%d%s" % (n, os.path.splitext(page["background"])[1])
                z.write(os.path.join(folder, page["background"]), "ppt/media/" + name, zipfile.ZIP_STORED)
                rels.append((REL + "image", "../media/" + name, False))
                ids += 1
                shapes.append('<p:pic><p:nvPicPr><p:cNvPr id="%d" name="Page"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>'
                              '<p:blipFill><a:blip r:embed="rId%d"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="%d" y="%d"/><a:ext cx="%d" cy="%d"/></a:xfrm>'
                              '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>' % (ids, len(rels), round(ox * EMU), round(oy * EMU), round(page["w"] * k * EMU), round(page["h"] * k * EMU)))
            for t in page["texts"]:
                size = t["size"] * k
                top = (t["baseline"] - t["ascender"] * t["size"]) * k + oy
                runs = []
                for r in t["runs"]:
                    link = ""
                    if r.get("link"):
                        rels.append((REL + "hyperlink", r["link"], True))
                        link = '<a:hlinkClick r:id="rId%d"/>' % len(rels)
                    sz = min(400000, max(100, int(round(r["size"] * k * 10)) * 10))
                    face = _text(r["font"])
                    runs.append('<a:r><a:rPr lang="en-US" sz="%d" b="%d" i="%d" dirty="0"><a:solidFill><a:srgbClr val="%s"/></a:solidFill>'
                                '<a:latin typeface="%s"/><a:cs typeface="%s"/>%s</a:rPr><a:t>%s</a:t></a:r>'
                                % (sz, r["bold"], r["italic"], r["color"], face, face, link, _text(r["text"])))
                ids += 1
                # the box is wider than the text (x1.4 and 24 pt): a wider substitute font must not wrap
                shapes.append(_box(ids, round((t["x"] * k + ox) * EMU), round(top * EMU), round((t["width"] * 1.4 + 24) * k * EMU), round(size * 1.25 * EMU),
                                   '<a:p><a:pPr><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft></a:pPr>%s</a:p>' % "".join(runs)))
            z.writestr("ppt/slides/slide%d.xml" % n, _slide("".join(shapes)))
            z.writestr("ppt/slides/_rels/slide%d.xml.rels" % n, _rels(rels))
            overrides.append(("/ppt/slides/slide%d.xml" % n, TYPE + "presentationml.slide+xml"))
        master = ('%s<p:sldMaster %s><p:cSld>%s</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" '
                  'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>')
        z.writestr("ppt/slideMasters/slideMaster1.xml", master % (HEAD, NS, TREE))
        z.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", _rels([(REL + "slideLayout", "../slideLayouts/slideLayout1.xml", False), (REL + "theme", "../theme/theme1.xml", False)]))
        z.writestr("ppt/slideLayouts/slideLayout1.xml", '%s<p:sldLayout %s type="blank"><p:cSld name="Blank">%s</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>' % (HEAD, NS, TREE))
        z.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels", _rels([(REL + "slideMaster", "../slideMasters/slideMaster1.xml", False)]))
        z.writestr("ppt/theme/theme1.xml", _theme())
        count = len(pages)
        z.writestr("ppt/presentation.xml", '%s<p:presentation %s><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>%s</p:sldIdLst>'
                   '<p:sldSz cx="%d" cy="%d"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>'
                   % (HEAD, NS, "".join('<p:sldId id="%d" r:id="rId%d"/>' % (255 + n, n + 1) for n in range(1, count + 1)), round(width * EMU), round(height * EMU)))
        z.writestr("ppt/_rels/presentation.xml.rels", _rels([(REL + "slideMaster", "slideMasters/slideMaster1.xml", False)]
                   + [(REL + "slide", "slides/slide%d.xml" % n, False) for n in range(1, count + 1)] + [(REL + "theme", "theme/theme1.xml", False)]))
        z.writestr("docProps/core.xml", '%s<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>%s</dc:title></cp:coreProperties>'
                   % (HEAD, _text(layout.get("title") or "")))
        z.writestr("_rels/.rels", _rels([(REL + "officeDocument", "ppt/presentation.xml", False),
                                         ("http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml", False)]))
        parts = [("/ppt/presentation.xml", TYPE + "presentationml.presentation.main+xml"), ("/ppt/slideMasters/slideMaster1.xml", TYPE + "presentationml.slideMaster+xml"),
                 ("/ppt/slideLayouts/slideLayout1.xml", TYPE + "presentationml.slideLayout+xml"), ("/ppt/theme/theme1.xml", TYPE + "theme+xml"),
                 ("/docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml"), *overrides]
        z.writestr("[Content_Types].xml", HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
                   '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>'
                   + "".join('<Override PartName="%s" ContentType="%s"/>' % p for p in parts) + "</Types>")


TASKS = {"layout_pptx": layout_pptx}

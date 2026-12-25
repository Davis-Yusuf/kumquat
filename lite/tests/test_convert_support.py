# SPDX-License-Identifier: AGPL-3.0-or-later
"""What the conversion tests share: the import path, fixtures made with other code than the code under test, and readers that
look inside what a conversion wrote."""
import atexit
import gzip
import html
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import zipfile
import zlib

LITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, LITE)

from kumquat_lite import engines as detected  # noqa: E402
from kumquat_lite.converters import layout  # noqa: E402

if os.path.isdir(layout.vendor_dir()):
    sys.path.insert(0, layout.vendor_dir())

MARK = "Kumquat converts files"
SUB = "Hello subtitles"
ORANGE, BLUE = (255, 138, 31), (30, 90, 200)
WIDTH, HEIGHT = 160, 100


def workdir(prefix="kumquat-test-"):
    d = tempfile.mkdtemp(prefix=prefix)
    atexit.register(shutil.rmtree, d, True)
    return d


def run(args, **options):
    options.setdefault("timeout", 180)
    done = subprocess.run(args, capture_output=True, **options)
    if done.returncode:
        raise AssertionError("%s failed: %s" % (os.path.basename(args[0]), (done.stderr or done.stdout)[-300:]))
    return done.stdout


def squash(text):
    return "".join(c for c in text if c.isalnum()).lower()


def has(text, *words):
    for w in words:
        assert squash(w) in squash(text), '"%s" is missing from: %r' % (w, text[:160])


def office(src, to, out_dir, profile):
    """LibreOffice used by the test itself, with a profile of its own."""
    run([detected.get_engines()["soffice"], "-env:UserInstallation=file://" + profile, "--headless", "--norestore", "--convert-to", to, "--outdir", out_dir, src], timeout=240)
    made = os.path.join(out_dir, "%s.%s" % (os.path.splitext(os.path.basename(src))[0], to.split(":")[0]))
    assert os.path.isfile(made), "the test's LibreOffice made nothing from " + src
    return made


def write(path, data):
    with open(path, "wb" if isinstance(data, bytes) else "w", **({} if isinstance(data, bytes) else {"encoding": "utf-8"})) as f:
        f.write(data)
    return path


def read(path):
    with open(path, "rb") as f:
        return f.read()


# ---- pictures ----------------------------------------------------------------------------------

def picture(width=WIDTH, height=HEIGHT, mode="RGB"):
    from PIL import Image

    im = Image.new(mode, (width, height), ORANGE if mode == "RGB" else ORANGE + (255,))
    im.paste(BLUE if mode == "RGB" else BLUE + (255,), (width // 2, 0, width, height))
    return im


def pixels(path, ext):
    from PIL import Image

    if ext in ("heic", "avif"):
        out = os.path.join(workdir(), "d.png")
        run([detected.tools()["heif_dec"], path, out])
        path = out
    if ext == "pdf":
        import pymupdf
        with pymupdf.open(path) as doc:
            return Image.open(io.BytesIO(doc[0].get_pixmap(dpi=72).tobytes("png"))).convert("RGB")
    im = Image.open(path)
    im.load()
    im = im.convert("RGBA")
    white = Image.new("RGBA", im.size, (255, 255, 255, 255))
    white.alpha_composite(im)
    return white.convert("RGB")


def two_colours(im, what="picture", ratio=WIDTH / HEIGHT, colours=(ORANGE, BLUE)):
    """Orange on the left, blue on the right, at the shape of the source picture."""
    assert abs(im.width / im.height - ratio) < 0.05, "%s is %dx%d" % (what, im.width, im.height)
    for at, want in zip((0.25, 0.75), colours):
        got = im.getpixel((int(im.width * at), im.height // 2))
        assert all(abs(a - b) <= 30 for a, b in zip(got, want)), "%s: colour at %s is %s, not %s" % (what, at, got, want)


def ocr(files):
    env = dict(os.environ, OMP_THREAD_LIMIT="1")
    return " ".join(run([detected.tools()["tesseract"], f, "stdout", "--psm", "3"], env=env).decode("utf-8", "replace") for f in files)


# ---- readers -----------------------------------------------------------------------------------

def pdf_text(path):
    import pymupdf

    assert read(path)[:5] == b"%PDF-", "not a PDF"
    with pymupdf.open(path) as doc:
        return " ".join(p.get_text() for p in doc)


def xml_text(xml):
    xml = re.sub(r"</(w:p|a:p|text:p|text:h|p|li|h\d|td|tr)>", " ", xml)
    return html.unescape(re.sub(r"<[^>]+>", "", xml))


def zip_text(path, pattern):
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None, "damaged ZIP"
        names = sorted(n for n in z.namelist() if re.search(pattern, n))
        assert names, "no part matching " + pattern
        return xml_text(" ".join(z.read(n).decode("utf-8") for n in names))


def document_text(out, to, profile):
    if to in ("txt", "md"):
        return read(out).decode("utf-8")
    if to == "html":
        t = read(out).decode("utf-8")
        assert re.search(r"<(p|h1|table)\b", t, re.I), "no HTML markup"
        return xml_text(re.sub(r"<(style|head)[\s\S]*?</\1>", "", t, flags=re.I))
    if to == "pdf":
        return pdf_text(out)
    if to == "docx":
        return zip_text(out, r"^word/document\.xml$")
    if to in ("doc", "rtf"):
        if to == "doc":
            assert read(out)[:4].hex() == "d0cf11e0", "not a Word 97 file"
        else:
            assert read(out)[:5] == b"{\\rtf", "not RTF"
        copy = os.path.join(workdir(), "check." + to)
        shutil.copy(out, copy)
        return read(office(copy, "txt:Text (encoded):UTF8", os.path.dirname(copy), profile)).decode("utf-8-sig")
    if to == "odt":
        return zip_text(out, r"^content\.xml$")
    if to == "epub":
        with zipfile.ZipFile(out) as z:
            assert z.read("mimetype") == b"application/epub+zip", "bad mimetype"
        return zip_text(out, r"\.x?html$")
    raise AssertionError("no document check for " + to)


SHEET_ROWS = [["Item", "Qty"], ["Widget", 42], ["Gadget", 7]]


def check_sheet(out, to, profile):
    import openpyxl

    data = read(out)
    if to == "json":
        rows = json.loads(data)
        assert rows == [{"Item": "Widget", "Qty": 42}, {"Item": "Gadget", "Qty": 7}], "rows are %s" % rows
        return
    if to in ("csv", "tsv"):
        sep = "\t" if to == "tsv" else ","
        got = data.decode("utf-8-sig").strip().splitlines()
        assert got == [sep.join(map(str, r)) for r in SHEET_ROWS], "rows are %s" % got
        return
    if to == "html":
        t = data.decode("utf-8")
        assert re.search(r"<td[^>]*>Widget</td>\s*<td[^>]*>42</td>", t) and re.search(r"<td[^>]*>Gadget</td>", t), "cells are missing"
        return
    assert data[:4].hex() == ("d0cf11e0" if to == "xls" else "504b0304"), "wrong container " + data[:4].hex()
    if to != "xlsx":
        copy = os.path.join(workdir(), "check." + to)
        shutil.copy(out, copy)
        out = office(copy, "xlsx", os.path.dirname(copy), profile)
    sheet = openpyxl.load_workbook(out).worksheets[0]
    rows = [[str(c) for c in row] for row in sheet.iter_rows(values_only=True)]
    assert rows == [[str(c) for c in r] for r in SHEET_ROWS], "rows are %s" % rows


# ---- archives ----------------------------------------------------------------------------------

def tree(root):
    found = {}
    for folder, _, names in os.walk(root):
        for n in names:
            p = os.path.join(folder, n)
            found[os.path.relpath(p, root)] = read(p).decode("utf-8", "replace")
    return found


def unpacked(out, to):
    """Unpacked with other code than the app's: tarfile, zipfile, gzip, and 7-Zip itself for 7z."""
    if to == "folder":
        return tree(out)
    into = workdir()
    if to == "zip":
        with zipfile.ZipFile(out) as z:
            z.extractall(into)
    elif to == "tar" or (to == "gz" and out.endswith(".tar.gz")):
        with tarfile.open(out, "r:" if to == "tar" else "r:gz") as t:
            t.extractall(into)
    elif to == "gz":
        return {os.path.basename(out)[:-3]: gzip.decompress(read(out)).decode()}
    elif to == "7z":
        assert read(out)[:6].hex() == "377abcaf271c", "not a 7z"
        run([detected.get_engines()["sevenZip"], "x", "-o" + into, out])
    return tree(into)


PAYLOAD = {"hello.txt": "hello archive\n", "sub/deep.txt": "deep\n"}
ARCHIVES = {"demo.zip": PAYLOAD, "demo.7z": PAYLOAD, "demo.tar": PAYLOAD, "demo.tar.gz": PAYLOAD,
            "single.txt.gz": {"single.txt": "just one file\n"}, "demo.rar": {"hello.txt": "hello from rar\n"}, "Project v1.2": PAYLOAD}


def check_archive(out, to, name):
    got = unpacked(out, to)
    if name == "Project v1.2":
        got = {re.sub(r"^Project v1\.2/", "", k): v for k, v in got.items()}
    assert got == ARCHIVES[name], "holds %s" % str(got)[:200]


def _vint(n):
    out = bytearray()
    while True:
        b, n = n & 0x7F, n >> 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


def rar5(name, data, locked=False):
    """A tiny stored RAR5 archive built by hand (test/support/rar.js). `locked`: its file list is encrypted."""
    def block(*fields):
        body = b"".join(fields)
        sized = _vint(len(body)) + body
        return struct.pack("<I", zlib.crc32(sized)) + sized

    signature = bytes([0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x01, 0x00])
    if locked:
        return signature + block(_vint(4), _vint(0), _vint(0), _vint(0), bytes([15]), bytes([7] * 16)) + bytes([9] * 64)
    encoded = name.encode("utf-8")
    main = block(_vint(1), _vint(0), _vint(0))
    head = block(_vint(2), _vint(2), _vint(len(data)), _vint(4), _vint(len(data)), _vint(0), struct.pack("<I", zlib.crc32(data)), _vint(0), _vint(0), _vint(len(encoded)), encoded)
    return signature + main + head + data + block(_vint(5), _vint(0), _vint(0))


# ---- video and audio ---------------------------------------------------------------------------

CODECS = {"mp4": ["h264", "aac"], "mov": ["h264", "aac"], "mkv": ["h264", "aac"], "webm": ["vp9", "opus"], "avi": ["mpeg4", "mp3"], "wmv": ["wmv2", "wmav2"],
          "mp3": ["mp3"], "wav": ["pcm_s16le"], "ogg": ["vorbis"], "m4a": ["aac"], "flac": ["flac"], "opus": ["opus"], "aiff": ["pcm_s16be"], "wma": ["wmav2"]}


def check_media(out, to):
    ffmpeg = detected.get_engines()["ffmpeg"]
    info = json.loads(run([ffmpeg[: -len("ffmpeg")] + "ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", out]))
    streams = info["streams"]
    video = next((s for s in streams if s["codec_type"] == "video"), None)
    audio = next((s for s in streams if s["codec_type"] == "audio"), None)
    run([ffmpeg, "-v", "error", "-xerror", "-i", out, "-f", "null", "-"])                        # every frame decodes
    if to != "gif":
        want = CODECS[to]
        names = [s["codec_name"] for s in streams]
        if len(want) == 2:
            assert video and audio and video["codec_name"] == want[0] and audio["codec_name"] == want[1], "streams are %s" % names
        else:
            assert not video and audio and audio["codec_name"] == want[0], "streams are %s" % names
        assert abs(float(info["format"]["duration"]) - 2) < 0.4, "lasts %s s" % info["format"]["duration"]
    if audio:                                    # the 440 Hz tone is still there: how often the wave crosses zero in the middle second
        pcm = run([ffmpeg, "-v", "error", "-i", out, "-ss", "0.5", "-t", "1", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"])
        samples = struct.unpack("<%dh" % (len(pcm) // 2), pcm[: len(pcm) // 2 * 2])
        crossings, last = 0, 0
        for v in samples:
            if v:
                crossings += last < 0 < v
                last = v
        hz = crossings / (len(samples) / 8000)
        peak = max(map(abs, samples), default=0)
        assert peak > 1000 and abs(hz - 440) < 15, "tone is %.0f Hz, peak %d" % (hz, peak)
    if video or to == "gif":
        frame = os.path.join(workdir(), "frame.png")
        run([ffmpeg, "-v", "error", "-ss", "1", "-i", out, "-frames:v", "1", frame])
        two_colours(pixels(frame, "png"), "the frame at 1 s", 4 / 3)


# ---- fixtures ----------------------------------------------------------------------------------

VIDEO_SOURCES = ["mp4", "mov", "mkv", "webm", "avi", "wmv", "m4v", "mpg", "flv"]
AUDIO_SOURCES = ["mp3", "wav", "ogg", "m4a", "flac", "opus", "aiff", "wma", "aac"]


def _fodp(texts):
    """A presentation as flat OpenDocument, which LibreOffice turns into .pptx and .ppt."""
    pages = "".join('<draw:page draw:name="p%d" draw:master-page-name="Default"><draw:frame draw:style-name="G1" svg:x="1cm" svg:y="3cm" svg:width="25cm" svg:height="3cm">'
                    '<draw:text-box><text:p text:style-name="P1">%s</text:p></draw:text-box></draw:frame></draw:page>' % (n, t) for n, t in enumerate(texts))
    return ('<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
            'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
            'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" '
            'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.presentation">'
            '<office:automatic-styles><style:style style:name="G1" style:family="graphic"><style:graphic-properties draw:fill="none" draw:stroke="none"/></style:style><style:style style:name="P1" style:family="paragraph"><style:text-properties fo:font-size="32pt"/></style:style>'
            '<style:page-layout style:name="PM1"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout></office:automatic-styles>'
            '<office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM1"/></office:master-styles>'
            '<office:body><office:presentation>%s</office:presentation></office:body></office:document>' % pages)


def report_docx(path):
    import docx

    d = docx.Document()
    d.add_heading("Quarterly Report", 1)
    d.add_paragraph(MARK + " without leaving your flow.")
    d.add_paragraph("First point", style="List Bullet")
    table = d.add_table(rows=3, cols=2, style="Table Grid")
    for r, row in enumerate(SHEET_ROWS):
        for c, value in enumerate(row):
            table.cell(r, c).text = str(value)
    d.save(path)


def make_fixtures(root):
    """One or more files of every source format. Returns the folder that holds them."""
    import openpyxl

    engines = detected.get_engines()
    tools = detected.tools()
    into = os.path.join(root, "in")
    os.makedirs(into)
    profile = os.path.join(root, "lo-test")
    f = lambda n: os.path.join(into, n)

    report_docx(f("report.docx"))
    for to in ("doc", "rtf", "odt", "pdf"):
        office(f("report.docx"), to, into, profile)
    write(f("notes.txt"), "Notes\n\n%s quickly.\nSecond line.\n" % MARK)
    write(f("readme.md"), "# Title\n\n%s **fast**.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n" % MARK)
    write(f("page.html"), '<html><head><meta charset="utf-8"></head><body><h1>Page</h1><p>%s well.</p><ul><li>x</li></ul></body></html>' % MARK)
    run([engines["pandoc"], "-f", "markdown", "-t", "epub3", "--metadata", "title=Book", "-o", f("book.epub"), f("readme.md")])

    write(f("data.csv"), "".join(",".join(map(str, r)) + "\n" for r in SHEET_ROWS))
    write(f("data.tsv"), "".join("\t".join(map(str, r)) + "\n" for r in SHEET_ROWS))
    book = openpyxl.Workbook()
    book.active.title = "Sales"
    for row in SHEET_ROWS:
        book.active.append(row)
    book.save(f("book.xlsx"))
    for name, to in (("old", "xls"), ("open", "ods")):
        seed = os.path.join(root, name + ".xlsx")
        book.save(seed)
        office(seed, to, into, profile)

    seed = write(os.path.join(root, "deck.fodp"), _fodp([MARK, "Second slide"]))
    office(seed, "pptx", into, profile)
    office(seed, "ppt", into, profile)

    im = picture()
    for name, options in (("pic.png", {}), ("pic.jpg", {"quality": 95}), ("pic.webp", {"quality": 95}), ("pic.gif", {}), ("pic.tiff", {}), ("pic.bmp", {})):
        im.save(f(name), **options)
    run([tools["heif_enc"], "-q", "95", "-o", f("pic.heic"), f("pic.png")])
    run([tools["heif_enc"], "-A", "-q", "90", "-o", f("pic.avif"), f("pic.png")])
    colour = lambda c: "#%02x%02x%02x" % c
    write(f("vec.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d"><rect width="%d" height="%d" fill="%s"/><rect x="%d" width="%d" height="%d" fill="%s"/></svg>'
          % (WIDTH, HEIGHT, WIDTH // 2, HEIGHT, colour(ORANGE), WIDTH // 2, WIDTH // 2, HEIGHT, colour(BLUE)))

    write(f("movie.srt"), "1\n00:00:01,000 --> 00:00:03,500\n%s\n\n2\n00:00:04,000 --> 00:00:06,000\n<i>Second</i> line\n" % SUB)
    write(f("talk.vtt"), "WEBVTT\n\nNOTE a comment\n\ncue-1\n00:01.000 --> 00:03.500 align:start\n%s\n\n00:04.000 --> 00:06.000\nSecond line\n" % SUB)

    payload = os.path.join(root, "payload")
    for name, text in PAYLOAD.items():
        os.makedirs(os.path.dirname(os.path.join(payload, name)), exist_ok=True)
        write(os.path.join(payload, name), text)
    with zipfile.ZipFile(f("demo.zip"), "w") as z:
        for name in PAYLOAD:
            z.write(os.path.join(payload, name), name)
    for name, mode in (("demo.tar", "w"), ("demo.tar.gz", "w:gz")):
        with tarfile.open(f(name), mode) as t:
            for entry in ("hello.txt", "sub"):
                t.add(os.path.join(payload, entry), entry)
    run([engines["sevenZip"], "a", "-t7z", "-bd", f("demo.7z"), "hello.txt", "sub"], cwd=payload)
    write(f("single.txt.gz"), gzip.compress(b"just one file\n"))
    write(f("demo.rar"), rar5("hello.txt", b"hello from rar\n"))
    shutil.copytree(payload, f("Project v1.2"))

    ff = lambda args: run([engines["ffmpeg"], "-v", "error", "-y", *args])
    video = ["-f", "lavfi", "-i", "color=c=0xFF8A1F:s=320x240:d=2:r=15,drawbox=x=160:y=0:w=160:h=240:color=0x1E5AC8:t=fill"]
    tone = ["-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=48000"]
    video_args = {"webm": ["-c:v", "libvpx-vp9", "-c:a", "libopus"], "wmv": ["-c:v", "wmv2", "-c:a", "wmav2"], "avi": ["-c:v", "mpeg4", "-c:a", "libmp3lame"],
                  "mpg": ["-r", "25", "-c:v", "mpeg2video", "-c:a", "mp2"], "flv": ["-c:v", "flv1", "-ar", "44100", "-c:a", "libmp3lame"]}
    for ext in VIDEO_SOURCES:
        ff([*video, *tone, *video_args.get(ext, ["-c:v", "libx264", "-c:a", "aac"]), "-pix_fmt", "yuv420p", "-shortest", f("clip." + ext)])
    audio_args = {"ogg": ["-c:a", "libvorbis"], "opus": ["-c:a", "libopus"], "mp3": ["-c:a", "libmp3lame"]}
    for ext in AUDIO_SOURCES:
        ff([*tone, *audio_args.get(ext, []), f("tone." + ext)])
    return into

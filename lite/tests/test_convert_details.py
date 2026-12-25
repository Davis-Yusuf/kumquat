# SPDX-License-Identifier: AGPL-3.0-or-later
"""What the matrix's small files do not reach: scans, camera pictures, colour profiles, transparency, animation, several pages and
several sheets."""
import csv
import io
import json
import os
import unittest
from unittest import mock

import test_convert_support as s
from kumquat_lite import convert, engines


class Case(unittest.TestCase):
    def setUp(self):
        self.dir = s.workdir("kumquat-details-")

    def path(self, name):
        return os.path.join(self.dir, name)

    def to(self, name, to, **options):
        out = convert.convert_file(self.path(name), to, out_dir=self.dir, **options)
        return out


def scan(path, lines):
    """A PDF whose pages are only pictures of text."""
    import pymupdf

    text = pymupdf.open()
    for words in lines:
        page = text.new_page()
        for n, line in enumerate(words):
            page.insert_text((72, 100 + 40 * n), line, fontsize=18)
    out = pymupdf.open()
    for page in text:
        out.new_page().insert_image(page.rect, stream=page.get_pixmap(dpi=200).tobytes("png"))
    out.save(path)


class Scans(Case):
    LINES = [["Invoice for garden tools", "Seven wheelbarrows delivered on Monday."], ["The second page mentions a lighthouse."]]

    def test_read_with_tesseract(self):
        self.assertTrue(engines.get_engines()["ocr"])
        scan(self.path("scan.pdf"), self.LINES)
        for to in ("txt", "md", "html", "docx", "epub", "doc"):
            with self.subTest(to=to):
                out, = self.to("scan.pdf", to)
                text = s.document_text(out, to, s.workdir())
                s.has(text, "garden tools", "wheelbarrows", "lighthouse")
        out, = self.to("scan.pdf", "xlsx")
        import openpyxl
        s.has(" ".join(str(c) for w in openpyxl.load_workbook(out).worksheets for r in w.iter_rows(values_only=True) for c in r if c), "wheelbarrows", "lighthouse")
        out, = self.to("scan.pdf", "pptx")
        s.has(s.zip_text(out, r"^ppt/slides/slide\d+\.xml$"), "wheelbarrows", "lighthouse")

    def test_without_tesseract_it_says_what_to_install(self):
        import shutil

        scan(self.path("scan.pdf"), self.LINES)
        which = shutil.which
        with mock.patch("shutil.which", lambda name, *a, **k: None if name == "tesseract" else which(name, *a, **k)):
            with self.assertRaisesRegex(convert.ConversionError, "tesseract-ocr"):
                self.to("scan.pdf", "txt")


class Pictures(Case):
    def test_camera_rotation_is_applied(self):
        from PIL import Image

        im = s.picture()
        exif = Image.Exif()
        exif[0x0112] = 6                                                  # turn a quarter clockwise to show
        im.save(self.path("phone.jpg"), quality=95, exif=exif.tobytes())
        for to in ("png", "webp", "tiff", "bmp", "pdf", "gif", "heic", "avif"):
            with self.subTest(to=to):
                out, = self.to("phone.jpg", to)
                got = s.pixels(out, to)
                self.assertAlmostEqual(got.width / got.height, s.HEIGHT / s.WIDTH, delta=0.02)
                for at, want in ((0.25, s.ORANGE), (0.75, s.BLUE)):
                    seen = got.getpixel((got.width // 2, int(got.height * at)))
                    self.assertTrue(all(abs(a - b) <= 30 for a, b in zip(seen, want)), seen)

    def test_heic_from_a_rotated_photo_is_not_turned_twice(self):
        from PIL import Image

        exif = Image.Exif()
        exif[0x0112] = 6
        s.picture().save(self.path("phone.jpg"), quality=95, exif=exif.tobytes())
        heic, = self.to("phone.jpg", "heic")
        os.rename(heic, self.path("turned.heic"))
        out, = self.to("turned.heic", "png")
        with Image.open(out) as im:
            self.assertEqual(im.size, (s.HEIGHT, s.WIDTH))

    def test_colour_profile_is_converted_to_srgb(self):
        from PIL import Image, ImageCms

        # a profile made from sRGB's with red and green swapped in the file: without the profile being applied the colours are wrong
        profile = bytearray(ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())
        import struct
        count = struct.unpack(">I", profile[128:132])[0]
        tags = {bytes(profile[132 + 12 * i:136 + 12 * i]): 132 + 12 * i for i in range(count)}
        r, g = tags[b"rXYZ"] + 4, tags[b"gXYZ"] + 4
        profile[r:r + 8], profile[g:g + 8] = bytes(profile[g:g + 8]), bytes(profile[r:r + 8])
        swapped = Image.new("RGB", (s.WIDTH, s.HEIGHT), (s.ORANGE[1], s.ORANGE[0], s.ORANGE[2]))
        swapped.paste((s.BLUE[1], s.BLUE[0], s.BLUE[2]), (s.WIDTH // 2, 0, s.WIDTH, s.HEIGHT))
        swapped.save(self.path("wide.png"), icc_profile=bytes(profile))
        for to in ("jpg", "bmp", "pdf"):
            with self.subTest(to=to):
                out, = self.to("wide.png", to)
                s.two_colours(s.pixels(out, to))

    def test_transparency_goes_white_in_jpg_and_stays_elsewhere(self):
        from PIL import Image

        im = s.picture(mode="RGBA")
        im.paste((0, 0, 0, 0), (s.WIDTH // 2, 0, s.WIDTH, s.HEIGHT))
        im.save(self.path("half.png"))
        for to in ("jpg", "bmp"):
            out, = self.to("half.png", to)
            with Image.open(out) as made:
                self.assertTrue(all(v > 245 for v in made.convert("RGB").getpixel((s.WIDTH - 20, 50))), to)
        for to in ("webp", "tiff", "gif", "heic", "avif"):
            with self.subTest(to=to):
                out, = self.to("half.png", to)
                if to in ("heic", "avif"):
                    decoded = os.path.join(s.workdir(), "d.png")
                    s.run([engines.tools()["heif_dec"], out, decoded])
                    out = decoded
                with Image.open(out) as made:
                    self.assertLess(made.convert("RGBA").getpixel((s.WIDTH - 20, 50))[3], 10, to)

    def test_sixteen_bit(self):
        from PIL import Image

        im = Image.new("I;16", (s.WIDTH, s.HEIGHT), 0x8000)
        im.save(self.path("deep.png"))
        out, = self.to("deep.png", "jpg")
        with Image.open(out) as made:
            self.assertAlmostEqual(made.convert("L").getpixel((10, 10)), 128, delta=3)

    def test_animation_both_ways(self):
        from PIL import Image

        frames = [Image.new("P", (60, 40), n) for n in range(5)]                 # an exact palette: nothing is dithered
        for frame in frames:
            frame.putpalette([v for n in range(5) for v in (40 * n, 250 - 40 * n, 90)])
        frames[0].save(self.path("moving.gif"), save_all=True, append_images=frames[1:], duration=[100, 200, 100, 200, 100], loop=0)
        webp, = self.to("moving.gif", "webp")
        os.rename(webp, self.path("back.webp"))
        gif, = self.to("back.webp", "gif")
        for path in (self.path("back.webp"), gif):
            with Image.open(path) as made:
                self.assertEqual(made.n_frames, 5, path)
                durations = []
                for n in range(5):
                    made.seek(n)
                    made.load()
                    durations.append(made.info["duration"])
                    self.assertTrue(all(abs(a - b) < 16 for a, b in zip(made.convert("RGB").getpixel((5, 5)), (40 * n, 250 - 40 * n, 90))))
                self.assertEqual(durations, [100, 200, 100, 200, 100])
        still, = self.to("moving.gif", "png")
        with Image.open(still) as made:
            self.assertEqual(getattr(made, "n_frames", 1), 1)


class Documents(Case):
    def test_several_pages_become_a_folder(self):
        import pymupdf

        doc = pymupdf.open()
        for n in range(11):
            doc.new_page().insert_text((72, 72), "page %d" % (n + 1))
        doc.save(self.path("many.pdf"))
        outs = self.to("many.pdf", "png")
        self.assertEqual([os.path.relpath(o, self.dir) for o in outs], ["many (PNG)/many-%d.png" % n for n in range(1, 12)])
        again = self.to("many.pdf", "png")
        self.assertEqual(os.path.dirname(os.path.relpath(again[0], self.dir)), "many (PNG) (1)")

    def test_markdown_picture_beside_the_file_reaches_word_and_pdf(self):
        import pymupdf

        s.picture().save(self.path("pic ture.png"))
        s.write(self.path("with.md"), "# Title\n\n![x](pic%20ture.png)\n")
        docx, = self.to("with.md", "docx")
        import zipfile
        with zipfile.ZipFile(docx) as z:
            self.assertTrue([n for n in z.namelist() if n.startswith("word/media/")])
        pdf, = self.to("with.md", "pdf")
        with pymupdf.open(pdf) as d:
            self.assertEqual(len(d[0].get_images()), 1)
            self.assertAlmostEqual(d[0].rect.width, 595, delta=2)          # A4

    def test_text_in_other_encodings(self):
        with open(self.path("latin.txt"), "wb") as f:
            f.write("déjà vu\n".encode("cp1252"))
        with open(self.path("wide.md"), "wb") as f:
            f.write("# Ünïcode 日本\n".encode("utf-16"))
        for name, to, words in (("latin.txt", "html", "déjà vu"), ("latin.txt", "docx", "déjà vu"), ("wide.md", "html", "Ünïcode 日本")):
            out, = self.to(name, to)
            self.assertIn(words, s.document_text(out, to, s.workdir()))


class Sheets(Case):
    def test_sheets_formulas_and_text_that_looks_like_one(self):
        import openpyxl

        book = openpyxl.Workbook()
        book.active.title = "One"
        book.active.append(["a", "b", "sum"])
        book.active.append([2, 3, "=A2+B2"])
        second = book.create_sheet("Two")
        second.append(["007", 0.5])
        second["B1"].number_format = "0.0%"
        book.save(self.path("book.xlsx"))
        made = self.to("book.xlsx", "csv")
        self.assertEqual([os.path.basename(m) for m in made], ["book - One.csv", "book - Two.csv"])
        self.assertEqual(s.read(made[0]).decode("utf-8-sig"), "a,b,sum\n2,3,5\n")
        self.assertEqual(s.read(made[1]).decode("utf-8-sig"), "007,50.0%\n")
        out, = self.to("book.xlsx", "json")
        self.assertEqual(json.loads(s.read(out))["One"], [{"a": 2, "b": 3, "sum": 5}])

        s.write(self.path("in.csv"), 'x;y\n=1+1;007\n"a;b";2.5\n')
        out, = self.to("in.csv", "xlsx")
        sheet = openpyxl.load_workbook(out).worksheets[0]
        rows = [[(c.value, c.data_type) for c in row] for row in sheet.iter_rows()]
        self.assertEqual(rows[1], [("=1+1", "s"), ("007", "s")])
        self.assertEqual(rows[2], [("a;b", "s"), (2.5, "n")])
        for to in ("ods", "xls"):
            made, = self.to("in.csv", to)
            back, = convert.convert_file(made, "csv", out_dir=s.workdir())
            self.assertEqual(list(csv.reader(io.StringIO(s.read(back).decode("utf-8-sig")))), [["x", "y"], ["=1+1", "007"], ["a;b", "2.5"]])


if __name__ == "__main__":
    unittest.main()

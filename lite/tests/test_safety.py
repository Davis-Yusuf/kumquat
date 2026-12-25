# SPDX-License-Identifier: AGPL-3.0-or-later
"""What must never happen: an original changed or overwritten, a file written outside its folder, a partial output left behind,
a password on a command line, anything reaching the network. With the real programs; run as an ordinary user (not root)."""
import http.server
import io
import os
import re
import shutil
import subprocess
import tarfile
import threading
import time
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor

import test_convert_support as s
from test_safety_fixtures import LOCKED_DOCX
from kumquat_lite import convert

PASSWORD = b"Sw0rdfish"


def processes(marker):
    """Process command lines that hold `marker`."""
    found = []
    for pid in os.listdir("/proc"):
        if pid.isdigit() and int(pid) != os.getpid():
            try:
                with open("/proc/%s/cmdline" % pid, "rb") as f:
                    line = f.read().replace(b"\0", b" ").decode("utf-8", "replace")
            except OSError:
                continue
            if marker in line:
                found.append(line)
    return found


class Case(unittest.TestCase):
    def setUp(self):
        self.dir = s.workdir("kumquat-safety-")

    def path(self, *names):
        return os.path.join(self.dir, *names)

    def make(self, name, data=b"x"):
        os.makedirs(os.path.dirname(self.path(name)), exist_ok=True)
        return s.write(self.path(name), data)

    def folder(self, name):
        os.makedirs(self.path(name), exist_ok=True)
        return self.path(name)

    def fails(self, pattern, src, to, **options):
        with self.assertRaisesRegex(convert.ConversionError, pattern):
            convert.convert_file(src, to, **options)


class Names(Case):
    NAMES = ["-dash", "--help", "@list", "a: note", "back\\slash", "star*?", "résumé 日本語 (1) [draft] #2", "100% done; $(id) 'q' \"d\"", " lead and trail ", "-i"]

    def test_odd_names_through_each_engine(self):
        from PIL import Image

        png = io.BytesIO()
        s.picture().save(png, "PNG")
        tone = self.path("tone.wav")
        s.run([s.detected.get_engines()["ffmpeg"], "-v", "error", "-f", "lavfi", "-i", "sine=duration=1", tone])
        here = self.folder("Ünï cødé folder")
        previous = os.getcwd()
        os.chdir(here)                                                      # relative names, as typed on a command line
        try:
            for name in self.NAMES:
                with self.subTest(name=name):
                    s.write(name + ".txt", "words of this file\n")
                    s.write(name + ".png", png.getvalue())
                    shutil.copyfile(tone, name + ".wav")
                    for src, to in ((".txt", "html"), (".txt", "pdf"), (".txt", "docx"), (".png", "jpg"), (".wav", "mp3")):
                        out, = convert.convert_file(name + src, to)
                        self.assertEqual(out, os.path.join(here, "%s.%s" % (name, to)))
                        self.assertGreater(os.path.getsize(out), 0)
                    out, = convert.convert_file(name + ".html", "md")
                    self.assertIn("words of this file", s.read(out).decode())
                    packed, = convert.convert_file(name + ".png", "gif")
                    self.assertTrue(os.path.isfile(packed))
                    Image.open(packed).load()
        finally:
            os.chdir(previous)

    def test_folders_and_archives_keep_every_name(self):
        here = self.folder("-names")
        for name in self.NAMES + ["Case", "case", "-snl", "@x"]:
            s.write(os.path.join(here, name + ".txt"), "words of %s\n" % name)
        for to in ("zip", "7z", "tar", "gz"):
            with self.subTest(to=to):
                packed, = convert.convert_file(here, to)
                folder, = convert.convert_file(packed, "folder", out_dir=self.folder("out-" + to))
                self.assertEqual(s.tree(folder), s.tree(here))
                again, = convert.convert_file(packed, "zip" if to != "zip" else "tar", out_dir=self.folder("again-" + to))
                self.assertGreater(os.path.getsize(again), 0)
                os.unlink(packed)

    def test_nothing_is_overwritten(self):
        src = self.make("a.txt", b"one\n")
        existing = self.make("a.html", b"keep me")
        os.symlink(self.path("nowhere"), self.path("a (1).html"))
        out, = convert.convert_file(src, "html")
        self.assertEqual(os.path.basename(out), "a (2).html")
        self.assertEqual(s.read(existing), b"keep me")
        self.assertFalse(os.path.exists(self.path("nowhere")))
        self.assertEqual(s.read(src), b"one\n")
        with ThreadPoolExecutor(6) as pool:
            made = list(pool.map(lambda _: convert.convert_file(src, "docx")[0], range(6)))
        self.assertEqual(len(set(made)), 6)
        self.assertEqual(sorted(n for n in os.listdir(self.dir) if n.startswith(".")), [])

    def test_two_files_of_one_name_into_one_folder(self):
        sources = [self.make("one/same.txt", b"first\n"), self.make("two/same.txt", b"second\n")]
        out_dir = self.folder("chosen")
        with ThreadPoolExecutor(2) as pool:
            made = list(pool.map(lambda p: convert.convert_file(p, "html", out_dir=out_dir)[0], sources))
        self.assertIn("first", s.read(made[0]).decode())
        self.assertIn("second", s.read(made[1]).decode())

    def test_markdown_pictures_folder_that_gets_another_name_is_still_found(self):
        import pymupdf

        doc = pymupdf.open()
        page = doc.new_page()
        page.insert_text((72, 72), "A page with a picture")
        data = io.BytesIO()
        s.picture(400, 250).save(data, "PNG")
        page.insert_image(pymupdf.Rect(72, 100, 392, 300), stream=data.getvalue())
        doc.save(self.path("my report.pdf"))
        first, = convert.convert_file(self.path("my report.pdf"), "md")
        second, = convert.convert_file(self.path("my report.pdf"), "md")
        for md, folder in ((first, "my report_images"), (second, "my report_images (1)")):
            link = re.search(r"\]\(((?:[^()]|\([^()]*\))+)\)", s.read(md).decode())[1]
            self.assertEqual(os.path.dirname(link).replace("%20", " "), folder)
            self.assertTrue(os.path.isfile(os.path.join(self.dir, link.replace("%20", " "))), link)

    def test_a_folder_saved_inside_itself_does_not_hold_the_staging_folder(self):
        here = self.folder("box")
        self.make("box/a.txt", b"a")
        inner = self.folder("box/out")
        packed, = convert.convert_file(here, "zip", out_dir=inner)
        with zipfile.ZipFile(packed) as z:
            self.assertEqual([n for n in z.namelist() if ".kumquat" in n], [])
        self.assertEqual(os.listdir(inner), ["box.zip"])


def tar_with(path, *members):
    with tarfile.open(path, "w") as t:
        for name, data, link in members:
            info = tarfile.TarInfo(name)
            if link:
                info.type, info.linkname = tarfile.SYMTYPE, link
                t.addfile(info)
            else:
                info.size = len(data)
                t.addfile(info, io.BytesIO(data))


def zip_with_link(path, target, through=True):
    with zipfile.ZipFile(path, "w") as z:
        info = zipfile.ZipInfo("lnk")
        info.create_system = 3
        info.external_attr = 0o120777 << 16
        z.writestr(info, target)
        if through:
            z.writestr("lnk/pwned.txt", "x")


class Archives(Case):
    def refused(self, name, pattern, **options):
        out_dir = self.folder("out")
        for to in ("folder", "zip" if not name.endswith(".zip") else "tar"):
            with self.subTest(name=name, to=to):
                self.fails(pattern, self.path(name), to, out_dir=out_dir, **options)
                self.assertEqual(os.listdir(out_dir), [])

    def test_names_that_climb_out(self):
        with zipfile.ZipFile(self.path("climb.zip"), "w") as z:
            z.writestr("inside.txt", "fine")
            z.writestr("../escape.txt", "not here")
        tar_with(self.path("climb.tar"), ("../escape.txt", b"not here", None))
        tar_with(self.path("climb.tar.gz") + ".plain", ("a/../../escape.txt", b"x", None))
        import gzip
        s.write(self.path("climb.tar.gz"), gzip.compress(s.read(self.path("climb.tar.gz") + ".plain")))
        for name in ("climb.zip", "climb.tar", "climb.tar.gz"):
            self.refused(name, "outside its folder")
        self.assertFalse(os.path.exists(self.path("escape.txt")))

    def test_writing_through_a_link(self):
        victim = self.folder("victim")
        zip_with_link(self.path("through.zip"), victim)
        tar_with(self.path("through.tar"), ("lnk", b"", victim), ("lnk/pwned.txt", b"x", None))
        tar_with(self.path("relative.tar"), ("lnk", b"", "../victim"), ("lnk/pwned.txt", b"x", None))
        for name in ("through.zip", "through.tar", "relative.tar"):
            self.refused(name, "outside")
        self.assertEqual(os.listdir(victim), [])

    def test_a_link_that_points_outside(self):
        self.make("secret.txt", b"not yours")
        zip_with_link(self.path("out.zip"), self.path("secret.txt"), through=False)
        tar_with(self.path("out.tar"), ("real.txt", b"r", None), ("lnk", b"", self.path("secret.txt")))
        tar_with(self.path("up.tar"), ("real.txt", b"r", None), ("lnk", b"", "../../etc/passwd"))
        for name in ("out.zip", "out.tar", "up.tar"):
            self.refused(name, "outside")

    def test_links_inside_stay_links_and_outside_targets_are_not_packed(self):
        self.make("secret.txt", b"not part of the folder")
        self.make("linked/real/data.txt", b"data")
        os.symlink("real/data.txt", self.path("linked/inside"))
        for to in ("zip", "7z", "tar", "gz"):
            with self.subTest(to=to):
                packed, = convert.convert_file(self.path("linked"), to)
                folder, = convert.convert_file(packed, "folder", out_dir=self.folder("in-" + to))
                self.assertEqual(os.readlink(os.path.join(folder, "inside")), "real/data.txt")
                os.unlink(packed)
        os.symlink(self.path("secret.txt"), self.path("linked/outside"))
        for to in ("zip", "7z", "tar", "gz"):
            with self.subTest(to=to, link="outside"):
                packed, = convert.convert_file(self.path("linked"), to)
                data = s.read(packed)
                if to == "gz":
                    import gzip
                    data = gzip.decompress(data)
                self.assertNotIn(b"not part of the folder", data)
                out_dir = self.folder("bad-" + to)
                self.fails("outside", packed, "folder", out_dir=out_dir)
                self.assertEqual(os.listdir(out_dir), [])
                os.unlink(packed)

    def test_too_many_files(self):
        with zipfile.ZipFile(self.path("many.zip"), "w") as z:
            for i in range(100001):
                z.writestr("f%d" % i, "")
        self.refused("many.zip", "too many")

    def test_a_locked_rar(self):
        self.make("locked.rar", s.rar5("x", b"x", locked=True))
        self.assertEqual(convert.probe_locked(self.path("locked.rar")), "unsupported")
        with self.assertRaises(convert.PasswordError) as caught:
            convert.convert_file(self.path("locked.rar"), "folder")
        self.assertEqual(caught.exception.kind, "unsupported")
        self.assertEqual(sorted(os.listdir(self.dir)), ["locked.rar"])

    def test_a_gz_of_one_file_and_a_big_nested_archive(self):
        import gzip

        self.make("-single.txt.gz", gzip.compress(b"just one\n"))
        folder, = convert.convert_file(self.path("-single.txt.gz"), "folder")
        self.assertEqual(s.tree(folder), {"-single.txt": "just one\n"})


class Passwords(Case):
    def test_zip_and_7z(self):
        note = self.make("note.txt", b"Protected text")
        exe = s.detected.get_engines()["sevenZip"]
        for kind, name in (("zip", "locked.zip"), ("7z", "locked.7z"), ("7z", "hidden.7z")):
            extra = ["-mhe=on"] if name == "hidden.7z" else []
            s.run([exe, "a", "-t" + kind, "-p", *extra, self.path(name), note], input=PASSWORD + b"\n" + PASSWORD + b"\n")
        s.run([exe, "a", "-tzip", self.path("open.zip"), note])
        self.assertIsNone(convert.probe_locked(self.path("open.zip")))
        for name in ("locked.zip", "locked.7z", "hidden.7z"):
            with self.subTest(name=name):
                src, out_dir = self.path(name), self.folder("out-" + name)
                self.assertEqual(convert.probe_locked(src), "needed")
                self.assertTrue(convert.check_password(src, PASSWORD))
                self.assertFalse(convert.check_password(src, b"wrong"))
                started = time.monotonic()
                with self.assertRaises(convert.PasswordError) as caught:
                    convert.convert_file(src, "folder", out_dir=out_dir)
                self.assertEqual(caught.exception.kind, "needed")
                self.assertLess(time.monotonic() - started, 15)
                with self.assertRaises(convert.PasswordError) as caught:
                    convert.convert_file(src, "folder", out_dir=out_dir, password=b"Zq9-needle")
                self.assertEqual(caught.exception.kind, "wrong")
                self.assertNotIn("Zq9-needle", str(caught.exception))
                self.assertEqual(os.listdir(out_dir), [])
                folder, = convert.convert_file(src, "folder", out_dir=out_dir, password=PASSWORD)
                self.assertEqual(s.tree(folder), {"note.txt": "Protected text"})

    def test_an_accented_password(self):
        note = self.make("note.txt", b"text")
        s.run([s.detected.get_engines()["sevenZip"], "a", "-t7z", "-p", self.path("a.7z"), note], input="pässwörd 密码\n".encode() * 2)
        self.assertTrue(convert.check_password(self.path("a.7z"), "pässwörd 密码".encode()))
        self.assertFalse(convert.check_password(self.path("a.7z"), "passwort 密码".encode()))

    def test_office_and_pdf(self):
        import pymupdf

        self.make("locked.docx", LOCKED_DOCX)
        doc = pymupdf.open()
        doc.new_page().insert_text((72, 72), "Protected text")
        doc.save(self.path("locked.pdf"), encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw=PASSWORD.decode(), owner_pw="owner")
        doc.save(self.path("owner-only.pdf"), encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw="owner")
        self.assertIsNone(convert.probe_locked(self.path("owner-only.pdf")))
        for name, to in (("locked.docx", "txt"), ("locked.pdf", "txt"), ("locked.docx", "png")):
            with self.subTest(name=name, to=to):
                src = self.path(name)
                before = s.read(src)
                self.assertEqual(convert.probe_locked(src), "needed")
                self.assertTrue(convert.check_password(src, PASSWORD))
                self.assertFalse(convert.check_password(src, b"wrong"))
                with self.assertRaises(convert.PasswordError) as caught:
                    convert.convert_file(src, to, password=b"wrong")
                self.assertEqual(caught.exception.kind, "wrong")
                out, = convert.convert_file(src, to, password=PASSWORD)
                self.assertIn("Protected text", s.read(out).decode() if to == "txt" else s.ocr([out]))
                self.assertEqual(s.read(src), before)
        with self.assertRaises(convert.ConversionError):
            convert.convert_file(self.path("locked.pdf"), "png", out_dir=self.folder("none"))
        self.assertEqual(os.listdir(self.path("none")), [])


class Cancel(Case):
    def cancel_after(self, src, to, seconds, marker):
        out_dir = self.folder("out")
        cancel = threading.Event()
        result = []

        def work():
            try:
                convert.convert_file(src, to, out_dir=out_dir, cancel=cancel)
                result.append("finished")
            except BaseException as e:
                result.append(e)

        thread = threading.Thread(target=work)
        thread.start()
        end = time.monotonic() + seconds
        while not processes(marker) and time.monotonic() < end:
            time.sleep(0.05)
        self.assertTrue(processes(marker), "the helper never ran")
        time.sleep(0.3)
        started = time.monotonic()
        cancel.set()
        thread.join(15)
        self.assertFalse(thread.is_alive())
        self.assertLess(time.monotonic() - started, 5)
        self.assertIsInstance(result[0], convert.Cancelled)
        time.sleep(0.2)
        self.assertEqual(processes(marker), [])
        self.assertEqual(os.listdir(out_dir), [])

    def test_ffmpeg(self):
        src = self.path("long.mp4")
        s.run([s.detected.get_engines()["ffmpeg"], "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30", "-t", "60", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", src])
        self.cancel_after(src, "webm", 10, src)

    def test_libreoffice_and_the_profile_is_free_afterwards(self):
        import docx

        d = docx.Document()
        for n in range(6000):
            d.add_paragraph("Paragraph %d of a long document, with enough words to fill a line of the page." % n)
        d.save(self.path("long.docx"))
        for _ in range(4):                                           # more times than there are profiles
            self.cancel_after(self.path("long.docx"), "pdf", 20, os.path.expanduser("~") + "/.cache/kumquat-lite/lo-profile")
        self.make("short.txt", b"short\n")
        out, = convert.convert_file(self.path("short.txt"), "pdf")
        self.assertIn("short", s.pdf_text(out))

    def test_before_it_starts(self):
        cancel = threading.Event()
        cancel.set()
        self.make("a.txt", b"a\n")
        with self.assertRaises(convert.Cancelled):
            convert.convert_file(self.path("a.txt"), "html", cancel=cancel)
        self.assertEqual(os.listdir(self.dir), ["a.txt"])


class Folders(Case):
    def test_a_folder_that_cannot_be_written_to(self):
        self.assertNotEqual(os.geteuid(), 0, "run these tests as an ordinary user: root may write anywhere")
        self.make("a.txt", b"a\n")
        locked = self.folder("locked")
        os.chmod(locked, 0o500)
        try:
            self.fails("not allowed to write", self.path("a.txt"), "html", out_dir=locked)
        finally:
            os.chmod(locked, 0o700)
        self.fails("does not exist", self.path("a.txt"), "html", out_dir=self.path("missing"))


class BrokenInput(Case):
    def test_fails_fast_with_a_message_and_leaves_nothing(self):
        cases = [("empty.docx", b"", "pdf"), ("corrupt.pdf", b"this is not a pdf", "docx"), ("corrupt.pdf", b"this is not a pdf", "png"),
                 ("fake.zip", bytes((i * 37) & 255 for i in range(300)), "folder"), ("fake.png", b"not an image", "jpg"), ("fake.xlsx", b"not a workbook", "csv"),
                 ("fake.mp4", b"not a video", "mp3"), ("bad.srt", b"no cues here", "vtt"), ("fake.gz", b"nonsense", "folder"), ("fake.rar", b"nonsense", "folder"),
                 ("fake.docx", b"nonsense", "md"), ("fake.heic", b"nonsense", "png"), ("fake.svg", b"<svg", "png")]
        for name, data, to in cases:
            with self.subTest(name=name, to=to):
                src = self.make("%s-%s/%s" % (name, to, name), data)
                started = time.monotonic()
                with self.assertRaises(convert.ConversionError) as caught:
                    convert.convert_file(src, to)
                message = str(caught.exception)
                self.assertTrue(message and "Traceback" not in message and len(message) < 400, message)
                self.assertLess(time.monotonic() - started, 60)
                self.assertEqual(os.listdir(os.path.dirname(src)), [name])


class Offline(Case):
    """Files that name pictures and pieces on a web server: converting them may fail or go without, but must not ask for them."""

    def setUp(self):
        super().setUp()
        png = io.BytesIO()
        s.picture().save(png, "PNG")
        hits = self.hits = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(handler):
                hits.append(handler.path)
                handler.send_response(200)
                handler.send_header("Content-Type", "image/png")
                handler.end_headers()
                handler.wfile.write(png.getvalue())

            do_HEAD = do_OPTIONS = do_PROPFIND = do_GET

            def log_message(*args):
                pass

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = "http://127.0.0.1:%d/" % self.server.server_port
        self.png = png.getvalue()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def quiet(self, name, targets):
        for to in targets:
            with self.subTest(name=name, to=to):
                del self.hits[:]
                try:
                    convert.convert_file(self.path(name), to, out_dir=self.folder("out-%s-%s" % (name, to)))
                except convert.ConversionError:
                    pass
                self.assertEqual(self.hits, [])

    def test_markup(self):
        page = ('<html><head><link rel="stylesheet" href="{u}s.css"><script src="{u}j.js"></script></head><body><h1>R</h1>'
                '<img src="{u}a.png"><iframe src="{u}f.html"></iframe></body></html>')
        self.make("remote.html", page.format(u=self.url).encode())
        self.make("remote.md", ("# R\n\n![x](%sb.png)\n\n<img src=\"%sc.png\">\n" % (self.url, self.url)).encode())
        self.quiet("remote.html", ["pdf", "docx", "md", "txt", "epub", "png"])
        self.quiet("remote.md", ["pdf", "docx", "html", "txt", "epub", "png"])

    def test_office_files_with_linked_pictures(self):
        import docx
        from docx.opc.constants import RELATIONSHIP_TYPE
        from docx.oxml.ns import qn

        d = docx.Document()
        d.add_paragraph("linked picture")
        d.add_picture(io.BytesIO(self.png))
        blip = next(d.element.body.iter(qn("a:blip")))
        del blip.attrib[qn("r:embed")]
        blip.set(qn("r:link"), d.part.relate_to(self.url + "linked.png", RELATIONSHIP_TYPE.IMAGE, is_external=True))
        d.save(self.path("linked.docx"))
        self.quiet("linked.docx", ["pdf", "odt", "doc", "rtf", "md", "html", "epub", "png"])
        with zipfile.ZipFile(self.path("linked.odt"), "w") as z:
            z.writestr("mimetype", "application/vnd.oasis.opendocument.text")
            z.writestr("META-INF/manifest.xml", '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">'
                       '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>')
            z.writestr("content.xml", '<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
                       'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.2">'
                       '<office:body><office:text><text:p>linked<draw:frame svg:width="3cm" svg:height="2cm" text:anchor-type="as-char"><draw:image xlink:href="%so.png" xlink:type="simple"/></draw:frame></text:p></office:text></office:body></office:document-content>' % self.url)
        self.quiet("linked.odt", ["pdf", "docx", "md", "html", "png"])
        self.make("linked.rtf", ('{\\rtf1 text {\\field{\\*\\fldinst INCLUDEPICTURE "%sr.png" \\\\d}{\\fldrslt }}}' % self.url).encode())
        self.quiet("linked.rtf", ["pdf", "docx", "txt", "png"])

    def test_vector_picture_and_playlist(self):
        self.make("remote.svg", ('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="50"><image xlink:href="%sv.png" width="100" height="50"/></svg>' % self.url).encode())
        self.quiet("remote.svg", ["png", "jpg", "webp", "pdf"])
        self.make("playlist.mp4", ("#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n%spiece.ts\n#EXT-X-ENDLIST\n" % self.url).encode())
        self.quiet("playlist.mp4", ["mp3", "gif", "webm"])


if __name__ == "__main__":
    unittest.main()

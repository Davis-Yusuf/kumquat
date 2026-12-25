# SPDX-License-Identifier: AGPL-3.0-or-later
"""The catalog is the desktop app's format registry, and names are read the way the app reads them."""
import json
import os
import shutil
import subprocess
import tempfile
import unittest

import test_convert_support as s
from kumquat_lite import catalog


class Names(unittest.TestCase):
    def test_extensions_and_bases(self):
        for name, ext, base in (("a.JPEG", "jpg", "a"), ("b.htm", "html", "b"), ("photos.tar.gz", "gz", "photos"), ("x.tgz", "gz", "x"),
                                ("résumé v1.2 (final).docx", "docx", "résumé v1.2 (final)"), ("-rf.md", "md", "-rf"), ("noext", "", "noext"), (".hidden", "", ".hidden")):
            self.assertEqual((catalog.ext_of("/nowhere/" + name), catalog.base_of("/nowhere/" + name)), (ext, base), name)

    def test_a_folder_keeps_its_whole_name(self):
        with tempfile.TemporaryDirectory() as d:
            folder = os.path.join(d, "Project v1.2")
            os.mkdir(folder)
            self.assertEqual((catalog.ext_of(folder), catalog.base_of(folder)), ("folder", "Project v1.2"))

    def test_common_targets_in_the_first_files_order(self):
        can = lambda a, b: True
        both = [t["ext"] for t in catalog.targets_for(["a.png", "b.jpg"], can)]
        self.assertEqual(both, [e for e in catalog.TARGET_ORDER["png"] if e in catalog.TARGET_ORDER["jpg"] and e != "jpg"])
        self.assertEqual(catalog.targets_for(["a.png", "b.mp3"], can), [])
        self.assertEqual(catalog.targets_for([], can), [])
        self.assertEqual(catalog.targets_for(["a.pdf"], can)[0], {"id": "docx", "ext": "docx", "label": "DOCX", "sub": "Word"})

    def test_reasons(self):
        self.assertIn("different kinds", catalog.explain_no_targets(["a.png", "b.mp3"])["title"])
        self.assertIn("Shortcuts", catalog.explain_no_targets(["a.desktop"])["title"])
        self.assertIn("doesn't support", catalog.explain_no_targets(["a.xyz"])["detail"])
        self.assertIn("No converter", catalog.explain_no_targets(["a.mp3"])["title"])


class SameAsTheApp(unittest.TestCase):
    """Needs Node, as the build does."""

    @unittest.skipUnless(shutil.which("node") and os.path.isdir(os.path.join(os.path.dirname(s.LITE), "src")), "Node or the app's source is not here: catalog.json cannot be remade")
    def test_catalog_json_is_current(self):
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "catalog.json")
            subprocess.run(["node", os.path.join(s.LITE, "make-catalog.js"), out], check=True, capture_output=True)
            with open(out, encoding="utf-8") as a, open(os.path.join(s.LITE, "kumquat_lite", "catalog.json"), encoding="utf-8") as b:
                self.assertEqual(json.load(a), json.load(b), "run: node lite/make-catalog.js")


if __name__ == "__main__":
    unittest.main()

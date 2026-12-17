import json
import sys
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "tools"))
import build
import upstream


class Description(HTMLParser):
    def handle_starttag(self, tag, attrs):
        if tag == "meta" and dict(attrs).get("name") == "description":
            self.description = dict(attrs)["content"]


class SiteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.out = Path(folder.name).resolve()
        cls.pages = build.build(cls.out)

    def test_problem_types(self):
        problems, _, _ = build.load()
        self.assertEqual(len(problems), len(build.EXERCISES) + len(build.EXPECTED))
        for p in problems:
            page = self.pages[self.out / "problems" / (p["slug"] + ".html")]
            if p["kind"] == "code":
                self.assertIn(build.esc(p["expectedOutput"]), page)
                self.assertIn("baseline.c", page)
            else:
                self.assertIn('class="answer"', page)
                self.assertNotIn("baseline.c", page)
                self.assertNotIn('id="targets"', page)

    def test_article_descriptions(self):
        for article in build.load_reading():
            parser = Description()
            parser.feed(self.pages[self.out / "reading" / (article["slug"] + ".html")])
            self.assertEqual(parser.description, article["summary"])

    def test_quoted_metadata(self):
        articles = {a["slug"]: a for a in build.load_reading()}
        article = articles["assembly-practice"]
        self.assertEqual(article["module"], "simd")
        self.assertIn("GCC", article["tags"])
        self.assertFalse(article["title"].startswith('"'))

    def test_experiment_navigation(self):
        tools = self.pages[self.out / "tools.html"]
        for slug, lab in build.LABS.items():
            path = f"labs/{slug}.html"
            page = self.pages[self.out / path]
            self.assertIn(path, self.pages[self.out / "labs.html"])
            self.assertIn(path, tools)
            self.assertIn(f'id="{lab.tool}"', tools)
            self.assertEqual(page.count('data-task='), 4)
            self.assertIn('src="../assets/models.js"', page)
            for problem in lab.problems.split():
                self.assertIn(path, self.pages[self.out / "problems" / (problem + ".html")])
        for page in (self.out / "problems").glob("*.html"):
            self.assertIn("关联实验", self.pages[page])

    def test_full_text(self):
        index = json.loads((self.out / "assets/search.json").read_text(encoding="utf-8"))
        entries = {item["url"]: item["text"] for item in index}
        self.assertIn("stackcollapse-perf.pl", entries["reading/perf-practice.html"])
        for item in json.loads(build.PROBLEMS_JSON.read_text(encoding="utf-8")):
            self.assertIn(item["starterCode"].strip(), entries[f'problems/{item["slug"]}.html'])

    def test_validation(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            (path / "test.html").write_text('<a href="#missing">x</a><pre data-code=""></pre>')
            self.assertEqual(len(build.check_internal_links(path)), 2)
            (path / "test.html").write_text('<h2 id="dup"></h2><div id="dup"></div>')
            self.assertIn("重复锚点", build.check_internal_links(path)[0][1])
        with patch.object(build, "EXERCISES", build.EXERCISES * 2):
            with self.assertRaises(ValueError):
                build.load()
        with patch.object(build, "EXPECTED", {}):
            with self.assertRaises(ValueError):
                build.load()

    def test_upstream_diff(self):
        old = upstream.read(upstream.DATA)
        new = upstream.read(upstream.DATA)
        new["problems"][0]["starterCode"] += " "
        new["curriculum"].pop()
        changes = upstream.compare(old, new)
        self.assertEqual(len(changes), 2)
        self.assertIn("starterCode", changes[0])
        self.assertTrue(changes[1].startswith("- curriculum"))
        with self.assertRaises(ValueError):
            upstream.indexed("problems", old["problems"] * 2)

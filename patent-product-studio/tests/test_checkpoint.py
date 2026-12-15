import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import quote

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
PRODUCT = "水壶 #1 50%"


class CheckpointTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / "工作稿"
        self.target = self.root / "交付处"

    def command(self, program, *args, code=0, env=None):
        result = subprocess.run([program, *args], capture_output=True, text=True,
                                encoding="utf-8", errors="replace", timeout=90,
                                env={**os.environ, "PYTHONUTF8": "1", **(env or {})})
        if code is None:
            self.assertNotEqual(result.returncode, 0, result.stdout)
        else:
            self.assertEqual(result.returncode, code, result.stderr + result.stdout)
        return result.stdout.strip()

    def create(self, *flags, example="starter", code=0):
        return self.command(sys.executable, SCRIPTS / "new_project.py", self.source,
                            "--example", example, "--product", PRODUCT, *flags, code=code)

    def sync(self, source=None, target=None, code=0):
        return self.command(sys.executable, SCRIPTS / "sync_delivery.py", source or self.source,
                            target or self.target, code=code)

    def verify(self, entry, label, *flags, code=0, env=None):
        output = self.root / label
        self.command("node", SCRIPTS / "verify_delivery.cjs", entry, output, "--strict",
                     *flags, code=code, env=env)
        return json.loads((output / "delivery-stats.json").read_bytes())

    def evidence(self):
        record = self.source / "delivery.json"
        data = json.loads(record.read_bytes())
        data["evidence"] = [{"goal": "核对入口", "source": "离线测试样例",
                             "result": "已核对首页与依据页链接", "file": "index.html"}]
        record.write_text(json.dumps(data), encoding="utf-8")

    def test_keep_index_links_and_existing_directory(self):
        self.assertEqual(self.create("--keep-index"), str(self.source / "index.html"))
        entry = self.source / "index.html"
        evidence = self.source / (PRODUCT + "-图解依据.html")
        self.assertIn('href="' + quote(evidence.name) + '"', entry.read_text(encoding="utf-8"))
        self.assertIn('href="index.html"', evidence.read_text(encoding="utf-8"))
        self.assertFalse(list(self.source.glob("*-三维*图解.html")))
        marker = self.source / "notes.md"
        marker.write_bytes(b"keep")
        self.create("--keep-index", code=None)
        self.assertEqual(marker.read_bytes(), b"keep")

    def test_keep_index_for_comparison(self):
        self.assertEqual(self.create("--keep-index", example="compare"), str(self.source / "index.html"))
        self.assertEqual(list(self.source.glob("*.html")), [self.source / "index.html"])

    def test_forward_sync_and_static_acceptance(self):
        self.create("--keep-index")
        self.evidence()
        (self.target / "extra").mkdir(parents=True)
        (self.target / "extra/keep.txt").write_bytes(b"private")
        (self.target / "notes.md").write_bytes(b"notes")
        old = ["前版-三维图解.html", "旧页-三维对比图解.html"]
        for name in old:
            (self.target / name).write_bytes(b"old")
        report = json.loads(self.sync())
        entry = self.target / "index.html"
        self.assertEqual(report["entry"], str(entry))
        self.assertCountEqual(report["removedConflictingEntries"], old)
        files = [p.relative_to(self.source).as_posix() for p in self.source.rglob("*") if p.is_file()]
        self.assertCountEqual(report["syncedFiles"], files)
        for name in files:
            self.assertEqual((self.target / name).read_bytes(), (self.source / name).read_bytes())
        self.assertTrue(all(not (self.target / name).exists() for name in old))
        self.assertEqual((self.target / "extra/keep.txt").read_bytes(), b"private")
        self.assertEqual((self.target / "notes.md").read_bytes(), b"notes")
        self.assertEqual(json.loads(self.sync())["removedConflictingEntries"], [])
        self.verify(entry, "static", "--static-only", "--web-only")

    @unittest.skipUnless(os.environ.get("PLAYWRIGHT_MODULE") or os.environ.get("CHROMIUM"),
                         "需要已配置的离线浏览器")
    def test_target_browser_and_evidence_return(self):
        self.create("--keep-index")
        self.evidence()
        entry = Path(json.loads(self.sync())["entry"])
        stats = self.verify(entry, "browser", "--web-only")
        self.assertEqual(stats["layers"]["web"]["status"], "passed")
        evidence = self.target / (PRODUCT + "-图解依据.html")
        html = evidence.read_text(encoding="utf-8")
        evidence.write_text(html.replace('href="index.html"', 'href="' + quote(evidence.name) + '"'),
                            encoding="utf-8")
        broken = self.verify(entry, "bad-return", "--web-only", code=2)
        self.assertIn("未返回指定", broken["layers"]["web"]["detail"])

    def test_reverse_sync_and_empty_directories(self):
        entry = Path(self.create(example="compare"))
        self.assertFalse((self.source / "delivery.json").exists())
        self.target.mkdir()
        for name in ("index.html", "旧-三维图解.html"):
            (self.target / name).write_bytes(b"old")
        (self.source / "空目录").mkdir()
        report = json.loads(self.sync())
        self.assertCountEqual(report["removedConflictingEntries"], ["index.html", "旧-三维图解.html"])
        self.assertTrue((self.target / "空目录").is_dir())
        self.assertTrue((self.target / entry.name).is_file())
        self.assertFalse((self.target / "index.html").exists())
        self.assertFalse((self.target / "旧-三维图解.html").exists())

    def test_bad_paths_and_types_precede_any_writes(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        self.target.mkdir()
        (self.target / "index.html").write_bytes(b"original")
        for source, target in [(self.source, self.source), (self.source, self.source / "nested"),
                               (self.source, self.root), (self.root / "absent", self.target),
                               (self.source / "index.html", self.target), (self.source, self.target / "index.html")]:
            with self.subTest(source=source, target=target):
                self.sync(source, target, code=None)
        (self.source / "other-三维图解.html").write_bytes(b"multiple")
        self.sync(code=None)
        (self.source / "other-三维图解.html").unlink()
        (self.source / "dir").mkdir()
        (self.target / "dir").write_bytes(b"unrelated")
        self.sync(code=None)
        self.assertEqual((self.target / "index.html").read_bytes(), b"original")
        self.assertEqual((self.target / "dir").read_bytes(), b"unrelated")
        self.assertFalse((self.source / "nested").exists())
        (self.source / "index.html").unlink()
        self.sync(code=None)

    def test_directory_links_and_ancestors(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        self.target.mkdir()
        (self.target / "index.html").write_bytes(b"old")
        outside = self.root / "外部"
        outside.mkdir()
        def link(path, destination):
            if os.name == "nt":
                import _winapi
                _winapi.CreateJunction(str(destination), str(path))
            else:
                path.symlink_to(destination, target_is_directory=True)
        source_alias = self.root / "source-link"
        target_alias = self.root / "target-link"
        link(source_alias, self.source)
        link(target_alias, outside)
        self.sync(source=source_alias, code=None)
        self.sync(target=target_alias, code=None)
        self.sync(target=target_alias / "new", code=None)
        link(self.source / "linked", outside)
        self.sync(code=None)
        if os.name == "nt":
            (self.source / "linked").rmdir()
        else:
            (self.source / "linked").unlink()
        (self.source / "linked").mkdir()
        (self.source / "linked/x").write_bytes(b"new")
        link(self.target / "linked", outside)
        self.sync(code=None)
        self.assertEqual(list(outside.iterdir()), [])
        self.assertEqual((self.target / "index.html").read_bytes(), b"old")

    def test_file_links(self):
        self.source.mkdir()
        self.target.mkdir()
        outside = self.root / "private"
        outside.write_bytes(b"private")
        (self.source / "index.html").write_bytes(b"new")
        link = self.source / "linked"
        try:
            link.symlink_to(outside)
        except OSError as error:
            self.skipTest(f"文件符号链接不可用: {error}")
        self.sync(code=None)
        link.unlink()
        (self.target / "index.html").symlink_to(outside)
        self.sync(code=None)
        self.assertEqual(outside.read_bytes(), b"private")

    def test_lock_rollback_and_retry(self):
        spec = importlib.util.spec_from_file_location("sync_delivery", SCRIPTS / "sync_delivery.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.source.mkdir()
        self.target.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        (self.source / "style.css").write_bytes(b"new css")
        (self.source / "nested").mkdir()
        (self.source / "nested/new").write_bytes(b"new asset")
        (self.target / "style.css").write_bytes(b"old css")
        (self.target / "旧-三维图解.html").write_bytes(b"old entry")
        other = self.root / "hardlink"
        os.link(self.target / "style.css", other)
        with module.target_lock(self.target):
            self.sync(code=None)
        replace = Path.replace

        def fail_on_entry(path, target):
            if path.name == "index.html":
                raise PermissionError("locked entry")
            return replace(path, target)

        with patch.object(Path, "replace", fail_on_entry), self.assertRaises(PermissionError):
            module.sync(self.source, self.target)
        self.assertCountEqual([p.name for p in self.target.iterdir()], ["style.css", "旧-三维图解.html"])
        self.assertEqual((self.target / "style.css").read_bytes(), b"old css")
        self.sync()
        self.assertEqual(other.read_bytes(), b"old css")
        self.assertEqual((self.target / "style.css").read_bytes(), b"new css")

    def test_partial_video_does_not_pass_formal_packaging(self):
        self.create("--keep-index", example="compare")
        self.evidence()
        (self.source / "交付说明.md").write_text("网页已生成；缺少可用的 FFmpeg，MP4 未导出。", encoding="utf-8")
        entry = Path(json.loads(self.sync())["entry"])
        env = {"FFMPEG": str(self.root / "missing-ffmpeg")}
        stats = self.verify(entry, "partial", "--static-only", "--final", code=3, env=env)
        self.assertEqual(stats["deliveryStatus"], "partial")
        self.assertNotEqual(stats["releaseStatus"], "ready")
        self.assertTrue((self.target / "交付说明.md").is_file())
        archive = self.root / "product.zip"
        self.command(sys.executable, SCRIPTS / "package_offline.py", self.target,
                     self.root / "partial/delivery-stats.json", archive, code=None)
        self.assertFalse(archive.exists())
        self.verify(entry, "web-scope", "--web-only", "--static-only", env=env)

    def test_index_keeps_evidence_and_prefix_checks(self):
        self.create("--keep-index")
        entry = self.source / "index.html"
        flags = ("--web-only", "--static-only")
        stats = self.verify(entry, "empty-evidence", *flags, code=2)
        self.assertIn("incomplete-evidence", [x["code"] for x in stats["references"]["issues"]])
        self.evidence()
        record = self.source / "delivery.json"
        valid = json.loads(record.read_bytes())
        for label, product in (("missing-name", None), ("wrong-name", "其他产品"), ("bad-name", "../bad")):
            record.write_text(json.dumps({**valid, "productName": product}), encoding="utf-8")
            self.verify(entry, label, *flags, code=2)
        record.write_text(json.dumps(valid), encoding="utf-8")
        (self.source / (PRODUCT + "-三维图解.html")).write_bytes(b"second")
        self.command("node", SCRIPTS / "verify_delivery.cjs", entry, self.root / "double",
                     "--strict", *flags, code=None)

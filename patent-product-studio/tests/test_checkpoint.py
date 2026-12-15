from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
PRODUCT = "水壶 #1 50%"
CACHE_ENV = "LOCALAPPDATA" if os.name == "nt" else "XDG_CACHE_HOME"

SPEC = importlib.util.spec_from_file_location("sync_delivery", SCRIPTS / "sync_delivery.py")
assert SPEC is not None and SPEC.loader is not None
sync_delivery = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(sync_delivery)

TRY_LOCK = """
import errno
import runpy
import sys
from pathlib import Path

target_lock = runpy.run_path(sys.argv[1])["target_lock"]
try:
    with target_lock(Path(sys.argv[2])):
        pass
except OSError as error:
    if error.errno not in (errno.EAGAIN, errno.EACCES, errno.EWOULDBLOCK):
        raise
    sys.exit(9)
"""


def link_directory(path: Path, destination: Path) -> None:
    if os.name == "nt":
        import _winapi

        _winapi.CreateJunction(str(destination), str(path))
    else:
        path.symlink_to(destination, target_is_directory=True)


class CheckpointTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / "工作稿"
        self.target = self.root / "交付处"
        self.cache = self.root / "cache"
        self.lock_dir = self.cache / "patent-product-studio" / "sync-locks"
        cache_env = patch.dict(os.environ, {CACHE_ENV: str(self.cache)})
        cache_env.start()
        self.addCleanup(cache_env.stop)

    def command(self, program, *args, code: int | None = 0, env=None):
        result = subprocess.run([program, *args], check=False, capture_output=True, text=True,
                                encoding="utf-8", errors="replace", timeout=90,
                                env={**os.environ, "PYTHONUTF8": "1", **(env or {})})
        if code is None:
            self.assertNotEqual(result.returncode, 0, result.stdout)
        else:
            self.assertEqual(result.returncode, code, result.stderr + result.stdout)
        return result.stdout.strip()

    def create(self, *flags, example="starter", code: int | None = 0):
        return self.command(sys.executable, SCRIPTS / "new_project.py", self.source,
                            "--example", example, "--product", PRODUCT, *flags, code=code)

    def sync(self, source=None, target=None, code: int | None = 0):
        return self.command(sys.executable, SCRIPTS / "sync_delivery.py", source or self.source,
                            target or self.target, code=code)

    def try_lock(self, target: Path, *, code: int, env=None):
        self.command(sys.executable, "-B", "-c", TRY_LOCK, SCRIPTS / "sync_delivery.py",
                     target, code=code, env=env)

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
        self.assertEqual(self.create("--keep-index"), str(self.source.resolve() / "index.html"))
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
        self.assertEqual(self.create("--keep-index", example="compare"),
                         str(self.source.resolve() / "index.html"))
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
        self.assertEqual(report["entry"], str(entry.resolve()))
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
        self.assertEqual(stats["layers"]["web"]["status"], "passed", stats["layers"]["web"])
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
        source_alias = self.root / "source-link"
        target_alias = self.root / "target-link"
        link_directory(source_alias, self.source)
        link_directory(target_alias, outside)
        self.sync(source=source_alias, code=None)
        self.sync(target=target_alias, code=None)
        self.sync(target=target_alias / "new", code=None)
        link_directory(self.source / "linked", outside)
        self.sync(code=None)
        if os.name == "nt":
            (self.source / "linked").rmdir()
        else:
            (self.source / "linked").unlink()
        (self.source / "linked").mkdir()
        (self.source / "linked/x").write_bytes(b"new")
        link_directory(self.target / "linked", outside)
        self.sync(code=None)
        self.assertEqual(list(outside.iterdir()), [])
        self.assertEqual((self.target / "index.html").read_bytes(), b"old")

    def test_missing_directory_dot_dot_link_is_rejected(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        self.target.mkdir()
        (self.target / "index.html").write_bytes(b"old")
        outside = self.root / "outside"
        outside.mkdir()
        link_directory(self.root / "source-link", self.source)
        link_directory(self.root / "target-link", outside)
        junction = self.root / "missing" / ".."
        self.sync(source=junction / "source-link", code=None)
        self.sync(target=junction / "target-link" / "new", code=None)
        self.assertFalse((self.root / "missing").exists())
        self.assertEqual(list(outside.iterdir()), [])
        self.assertEqual((self.target / "index.html").read_bytes(), b"old")

    def test_system_roots_cannot_be_sync_endpoints(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        blocked = [Path(self.root.anchor)]
        if os.name != "nt":
            blocked += [Path(root) for root in ("/tmp", "/var", "/private/tmp", "/private/var")]
        for root in blocked:
            with self.subTest(root=root):
                with self.assertRaisesRegex(ValueError, "根目录不能参与同步"):
                    sync_delivery.sync(root, self.target)
                with self.assertRaisesRegex(ValueError, "根目录不能参与同步"):
                    sync_delivery.sync(self.source, root)
        self.assertFalse(self.target.exists())

    @unittest.skipUnless(sys.platform == "darwin", "需要 macOS 根级目录别名")
    def test_macos_tmp_and_var_aliases(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp, tempfile.TemporaryDirectory(dir="/var/tmp") as var:
            source = Path(tmp) / "source"
            source.mkdir()
            (source / "index.html").write_bytes(b"new")
            target = Path(var) / "new" / "target"
            self.assertEqual(json.loads(self.sync(source, target))["entry"],
                             str(target.resolve() / "index.html"))
            self.assertEqual((target / "index.html").read_bytes(), b"new")
            self.assertEqual(json.loads(self.sync(target, Path(tmp) / "copy"))["entry"],
                             str(Path(tmp).resolve() / "copy" / "index.html"))

    @unittest.skipUnless(sys.platform == "darwin", "需要 macOS 大小写别名")
    def test_macos_case_alias_overlap_and_lock_across_tmpdir(self):
        with tempfile.TemporaryDirectory(dir="/tmp", prefix="studio-case-") as temp:
            root = Path(temp)
            target = root / "target"
            target.mkdir()
            alias = root.resolve() / "TARGET"
            if not alias.exists():
                self.skipTest("测试卷区分大小写")
            (target / "index.html").write_bytes(b"old")
            (target / "child").mkdir()
            (target / "child/index.html").write_bytes(b"nested")
            for source, dest in ((target, alias), (target, alias / "missing"),
                                 (alias / "child", target)):
                with self.subTest(source=source, target=dest), self.assertRaisesRegex(ValueError, "互不包含"):
                    sync_delivery.sync(source, dest)
            first_tmp = root / "first-temp"
            second_tmp = root / "second-temp"
            first_tmp.mkdir()
            second_tmp.mkdir()
            child_env = {"TMPDIR": str(second_tmp)}
            with patch.dict(os.environ, {"TMPDIR": str(first_tmp)}), sync_delivery.target_lock(target):
                self.try_lock(alias, code=9, env=child_env)
            self.try_lock(alias, code=0, env=child_env)
            self.assertEqual((target / "index.html").read_bytes(), b"old")

    @unittest.skipUnless(sys.platform == "darwin", "需要 macOS Unicode 路径别名")
    def test_macos_unicode_alias_overlap_and_lock(self):
        target = self.root / "café"
        alias = self.root / "cafe\u0301"
        with sync_delivery.target_lock(target):
            target.mkdir()
            if not alias.exists():
                self.skipTest("测试卷区分 Unicode 规范化形式")
            self.try_lock(alias, code=9)
        with self.assertRaisesRegex(ValueError, "互不包含"):
            sync_delivery.sync(target, alias)

    def test_lock_stays_shared_while_missing_target_is_created(self):
        target = self.root / "new" / "target"
        physical = self.root.resolve() / "new" / "target"
        with sync_delivery.target_lock(target):
            self.try_lock(physical, code=9)
            target.parent.mkdir()
            self.try_lock(physical, code=9)
            target.mkdir()
            self.try_lock(physical, code=9)
        self.try_lock(physical, code=0)

    def test_lock_directory_links_are_rejected(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        outside = self.root / "outside"
        outside.mkdir()
        self.lock_dir.parent.mkdir(parents=True)
        link_directory(self.lock_dir, outside)
        self.sync(code=None)
        self.assertEqual(list(outside.iterdir()), [])
        self.assertFalse(self.target.exists())

    @unittest.skipIf(os.name == "nt", "需要 POSIX 目录权限")
    def test_lock_directory_must_be_private(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        self.lock_dir.mkdir(parents=True)
        self.lock_dir.chmod(0o750)
        self.sync(code=None)
        self.assertEqual(list(self.lock_dir.iterdir()), [])
        self.assertFalse(self.target.exists())

    def test_lock_file_links_are_rejected(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        outside = self.root / "outside"
        outside.write_bytes(b"keep")
        with sync_delivery.target_lock(self.target):
            pass
        lock_files = list(self.lock_dir.iterdir())
        self.assertTrue(lock_files)
        for lock in lock_files:
            lock.unlink()
            try:
                lock.symlink_to(outside)
            except OSError as error:
                self.skipTest(f"文件符号链接不可用: {error}")
        self.sync(code=None)
        self.assertEqual(outside.read_bytes(), b"keep")
        self.assertFalse(self.target.exists())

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
        with sync_delivery.target_lock(self.target):
            self.sync(code=None)
        replace = Path.replace

        def fail_on_entry(path: Path, target: Path):
            if path.name == "index.html":
                raise PermissionError("locked entry")
            return replace(path, target)

        with patch.object(Path, "replace", fail_on_entry), self.assertRaises(PermissionError):
            sync_delivery.sync(self.source, self.target)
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

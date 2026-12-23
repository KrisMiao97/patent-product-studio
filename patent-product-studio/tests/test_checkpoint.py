from __future__ import annotations

import errno
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
PRODUCT = "水壶 #1 50%"
CACHE_ENV = "LOCALAPPDATA" if os.name == "nt" else "XDG_CACHE_HOME"

LOADER = SourceFileLoader("sync_delivery", str(SCRIPTS / "sync_delivery.py"))
SPEC = importlib.util.spec_from_file_location(LOADER.name, LOADER.path, loader=LOADER)
assert SPEC is not None
sync_delivery = importlib.util.module_from_spec(SPEC)
LOADER.exec_module(sync_delivery)

TRY_LOCK = """
import runpy
import sys
from pathlib import Path

module = runpy.run_path(sys.argv[1])
try:
    with module["target_lock"](Path(sys.argv[2])):
        pass
except module["LockBusyError"] as error:
    print(error, file=sys.stderr)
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

    def command(self, program, *args, code: int = 0, error: str | None = None, env=None):
        result = subprocess.run([program, *args], check=False, capture_output=True, text=True,
                                encoding="utf-8", errors="replace", timeout=90,
                                env={**os.environ, "PYTHONUTF8": "1", **(env or {})})
        self.assertEqual(result.returncode, code, result.stderr + result.stdout)
        if error is not None:
            self.assertIn(error, result.stderr)
            self.assertNotIn("Traceback (most recent call last)", result.stderr)
        return result.stdout.strip()

    def create(self, *flags, example="starter", error=None):
        return self.command(sys.executable, SCRIPTS / "new_project.py", self.source,
                            "--example", example, "--product", PRODUCT, *flags,
                            code=1 if error else 0, error=error)

    def sync(self, source=None, target=None, *, error=None):
        return self.command(sys.executable, SCRIPTS / "sync_delivery.py", source or self.source,
                            target or self.target, code=1 if error else 0, error=error)

    def try_lock(self, target: Path, *, code: int, env=None):
        self.command(sys.executable, "-B", "-c", TRY_LOCK, SCRIPTS / "sync_delivery.py",
                     target, code=code, error="目标正在由另一个进程同步" if code == 9 else None, env=env)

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
        self.create("--keep-index", error="Choose a new output directory")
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
        self.assertIn("studio-stage.js", files)
        for name in files:
            self.assertEqual((self.target / name).read_bytes(), (self.source / name).read_bytes())
        self.assertTrue(all(not (self.target / name).exists() for name in old))
        self.assertEqual((self.target / "extra/keep.txt").read_bytes(), b"private")
        self.assertEqual((self.target / "notes.md").read_bytes(), b"notes")
        self.assertEqual(json.loads(self.sync())["removedConflictingEntries"], [])
        self.verify(entry, "static", "--static-only", "--web-only")

    def test_legacy_package_still_passes_static_acceptance_without_studio(self):
        self.create("--keep-index")
        self.evidence()
        entry = self.source / "index.html"
        entry.write_text(entry.read_text(encoding="utf-8").replace(
            '<script src="studio-stage.js"></script>', ""), encoding="utf-8")
        (self.source / "studio-stage.js").unlink()
        product = self.source / "product.js"
        product.write_text(product.read_text(encoding="utf-8").replace(
            '    "studio": true,\n', ""), encoding="utf-8")
        result = self.verify(entry, "legacy", "--static-only", "--web-only")
        self.assertEqual(result["layers"]["references"]["status"], "passed")
        self.assertEqual(result["declaration"]["status"], "parsed")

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

    def test_sync_replaces_entry_alias_with_exact_spelling(self):
        for old_name, new_name in (("Index.html", "index.html"),
                                   ("Cafe\u0301-三维图解.html", "Café-三维图解.html")):
            with self.subTest(old=old_name, new=new_name), tempfile.TemporaryDirectory(dir=self.root) as scratch:
                source = Path(scratch) / "source"
                target = Path(scratch) / "target"
                source.mkdir()
                target.mkdir()
                (source / new_name).write_bytes(b"new entry")
                (target / old_name).write_bytes(b"old entry")
                if not (target / new_name).exists():
                    self.skipTest("测试卷未将两种入口拼写识别为同一文件")
                independent = target / "notes.html"
                os.link(target / old_name, independent)
                report = json.loads(self.sync(source, target))
                self.assertEqual(Path(report["entry"]).name, new_name)
                self.assertEqual(Path(report["entry"]).read_bytes(), b"new entry")
                self.assertCountEqual([item.name for item in target.iterdir()], [new_name, independent.name])
                self.assertEqual(report["removedConflictingEntries"], [old_name])
                self.assertEqual(independent.read_bytes(), b"old entry")

    def test_exact_entry_and_case_sensitive_hardlink_have_distinct_names(self):
        self.target.mkdir()
        entry = Path("index.html")
        other = Path("Index.html")
        (self.target / entry).write_bytes(b"old entry")
        hardlink = self.target / "independent.html"
        os.link(self.target / entry, hardlink)
        self.assertTrue(os.path.samestat((self.target / entry).stat(), hardlink.stat()))
        original_lstat = Path.lstat

        def lstat(path):
            if path.parent == self.target and path.name == other.name:
                return original_lstat(hardlink)
            return original_lstat(path)

        # Present the two real hard links with names a case-sensitive volume can store.
        entries = [self.target / entry, self.target / other]
        with patch.object(Path, "iterdir", return_value=entries), patch.object(Path, "lstat", lstat):
            for files in ([entry], [entry, other]):
                with self.subTest(files=files):
                    alias, conflicts = sync_delivery.check_target(self.target, [], files, entry, case_insensitive=False)
                    self.assertIsNone(alias)
                    self.assertEqual(conflicts, [])

    def test_case_insensitive_named_entry_replaces_uppercase_default(self):
        self.source.mkdir()
        self.target.mkdir()
        entry = self.source / "产品-三维图解.html"
        entry.write_bytes(b"new entry")
        (self.target / "Index.html").write_bytes(b"old entry")
        if not (self.target / "index.html").exists():
            self.skipTest("测试卷区分大小写")
        report = json.loads(self.sync())
        self.assertEqual(report["removedConflictingEntries"], ["Index.html"])
        self.assertEqual([item.name for item in self.target.iterdir()], [entry.name])
        self.assertEqual(Path(report["entry"]).read_bytes(), b"new entry")

    def test_case_insensitive_destinations_reject_two_entries_before_staging(self):
        self.source.mkdir()
        (self.source / "产品-三维图解.html").write_bytes(b"new entry")
        (self.source / "Index.html").write_bytes(b"ordinary file")
        if not sync_delivery.target_is_case_insensitive(self.root.resolve()):
            self.skipTest("测试卷区分大小写")
        empty = self.root / "empty"
        empty.mkdir()
        occupied = self.root / "occupied"
        occupied.mkdir()
        (occupied / "index.html").write_bytes(b"old entry")
        with patch.object(sync_delivery.tempfile, "mkdtemp", side_effect=AssertionError("staging began")):
            for target in (self.target, empty, occupied):
                with self.subTest(target=target.name):
                    with self.assertRaises(ValueError) as error:
                        sync_delivery.sync(self.source, target)
                    self.assertEqual(str(error.exception), "源项目根目录须有且仅有一个主入口")
        self.assertFalse(self.target.exists())
        self.assertEqual(list(empty.iterdir()), [])
        self.assertEqual([item.name for item in occupied.iterdir()], ["index.html"])
        self.assertEqual((occupied / "index.html").read_bytes(), b"old entry")

    def test_case_sensitive_destination_preserves_mixed_case_file_on_repeat_sync(self):
        self.source.mkdir()
        entry = "产品-三维图解.html"
        contents = {entry: b"named entry", "Index.html": b"ordinary file"}
        for name, data in contents.items():
            (self.source / name).write_bytes(data)
        with patch.object(sync_delivery, "target_is_case_insensitive", return_value=False) as detect:
            for attempt in (1, 2):
                with self.subTest(attempt=attempt):
                    report = sync_delivery.sync(self.source, self.target)
                    self.assertEqual(Path(report["entry"]).name, entry)
                    self.assertEqual(report["removedConflictingEntries"], [])
                    self.assertEqual({item.name: item.read_bytes() for item in self.target.iterdir()}, contents)
            self.assertEqual(detect.call_count, 2)

    def test_post_install_conflict_check_never_removes_new_entry(self):
        self.source.mkdir()
        self.target.mkdir()
        (self.source / "index.html").write_bytes(b"new entry")
        (self.source / "asset.css").write_bytes(b"new asset")
        with patch.object(sync_delivery, "check_target", return_value=(None, [Path("index.html"), Path("asset.css")])):
            report = sync_delivery.sync(self.source, self.target)
        self.assertEqual(Path(report["entry"]).read_bytes(), b"new entry")
        self.assertEqual((self.target / "asset.css").read_bytes(), b"new asset")
        self.assertEqual(report["removedConflictingEntries"], [])

    def test_staging_rejects_alias_collisions_before_installing(self):
        self.source.mkdir()
        self.target.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        (self.target / "index.html").write_bytes(b"old")
        (self.source / "A.css").write_bytes(b"one")
        (self.source / "Café.css").write_bytes(b"two")
        (self.source / "Assets").mkdir()
        cases = (
            ([], ["A.css", "a.css"]),
            ([], ["Café.css", "Cafe\u0301.css"]),
            (["Assets", "assets"], []),
        )
        available = [(names, files) for names, files in cases if (self.source / (names or files)[1]).exists()]
        if not available:
            self.skipTest("测试卷区分大小写和 Unicode 规范化形式")
        for names, files in available:
            with self.subTest(dirs=names, files=files):
                # Simulate a project enumerated on a volume with distinct spellings.
                plan = (list(map(Path, names)), [Path("index.html"), *map(Path, files)], Path("index.html"))
                with (patch.object(sync_delivery, "project_files", return_value=plan),
                      self.assertRaisesRegex(ValueError, "暂存路径发生大小写或 Unicode 名称冲突")):
                    sync_delivery.sync(self.source, self.target)
                self.assertEqual((self.target / "index.html").read_bytes(), b"old")
                self.assertEqual([item.name for item in self.target.iterdir()], ["index.html"])
                self.assertFalse(list(self.root.glob(".studio-sync-*")))

    def test_bad_paths_and_types_precede_any_writes(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        self.target.mkdir()
        (self.target / "index.html").write_bytes(b"original")
        for source, target, error in [
            (self.source, self.source, "互不包含"),
            (self.source, self.source / "nested", "互不包含"),
            (self.source, self.root, "互不包含"),
            (self.root / "absent", self.target, "源目录不存在"),
            (self.source / "index.html", self.target, "路径不是目录"),
            (self.source, self.target / "index.html", "路径不是目录"),
        ]:
            with self.subTest(source=source, target=target):
                self.sync(source, target, error=error)
        (self.source / "other-三维图解.html").write_bytes(b"multiple")
        self.sync(error="须有且仅有一个主入口")
        (self.source / "other-三维图解.html").unlink()
        (self.source / "dir").mkdir()
        (self.target / "dir").write_bytes(b"unrelated")
        self.sync(error="目标文件与目录类型冲突")
        self.assertEqual((self.target / "index.html").read_bytes(), b"original")
        self.assertEqual((self.target / "dir").read_bytes(), b"unrelated")
        self.assertFalse((self.source / "nested").exists())
        (self.source / "index.html").unlink()
        self.sync(error="须有且仅有一个主入口")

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
        self.sync(source=source_alias, error="链接或重解析点不能参与同步")
        self.sync(target=target_alias, error="链接或重解析点不能参与同步")
        self.sync(target=target_alias / "new", error="链接或重解析点不能参与同步")
        link_directory(self.source / "linked", outside)
        self.sync(error="链接或重解析点不能参与同步")
        if os.name == "nt":
            (self.source / "linked").rmdir()
        else:
            (self.source / "linked").unlink()
        (self.source / "linked").mkdir()
        (self.source / "linked/x").write_bytes(b"new")
        link_directory(self.target / "linked", outside)
        self.sync(error="链接或重解析点不能参与同步")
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
        self.sync(source=junction / "source-link", error="同步路径不能包含 ..")
        self.sync(target=junction / "target-link" / "new", error="同步路径不能包含 ..")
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

    @unittest.skipUnless(sys.platform == "darwin", "需要 macOS 系统卷别名")
    def test_macos_physical_root_identities_are_rejected(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        data = Path("/System/Volumes/Data")
        if not data.is_dir():
            self.skipTest("系统卷数据目录不可用")
        aliases = [data]
        for reserved in (Path("/private/tmp"), Path("/private/var")):
            alias = data / reserved.relative_to("/")
            if alias.is_dir():
                self.assertTrue(os.path.samestat(alias.stat(), reserved.stat()))
                aliases.append(alias)
        for alias in aliases:
            with self.subTest(err_for=alias):
                self.sync(source=alias, error="根目录不能参与同步")
                self.sync(target=alias, error="根目录不能参与同步")
                with self.assertRaisesRegex(ValueError, "根目录不能参与同步"), sync_delivery.target_lock(alias):
                    self.fail("系统根目录不应获得同步锁")
        self.assertFalse(self.target.exists())
        self.assertFalse(self.lock_dir.exists())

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
        self.try_lock(alias, code=0)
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

    def test_lock_file_permission_error_is_not_contention(self):
        failure = PermissionError(errno.EACCES, "lock file cannot be opened")
        with (patch.object(Path, "open", side_effect=failure),
              self.assertRaisesRegex(PermissionError, "lock file cannot be opened"),
              sync_delivery.target_lock(self.target)):
            self.fail("锁文件未打开时不应获得同步锁")
        self.try_lock(self.target, code=0)

    def test_lock_directory_links_are_rejected(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        outside = self.root / "outside"
        outside.mkdir()
        self.lock_dir.parent.mkdir(parents=True)
        link_directory(self.lock_dir, outside)
        self.sync(error="链接或重解析点不能参与同步")
        self.assertEqual(list(outside.iterdir()), [])
        self.assertFalse(self.target.exists())

    @unittest.skipIf(os.name == "nt", "需要 POSIX 目录权限")
    def test_lock_directory_must_be_private(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        self.lock_dir.mkdir(parents=True)
        self.lock_dir.chmod(0o750)
        self.sync(error="权限不宽于 0700")
        self.assertEqual(list(self.lock_dir.iterdir()), [])
        self.assertFalse(self.target.exists())

    def test_lock_file_links_are_rejected(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        outside = self.root / "outside"
        outside.write_bytes(b"keep")
        with sync_delivery.target_lock(self.target):
            pass
        self.try_lock(self.target, code=0)
        lock_files = list(self.lock_dir.iterdir())
        self.assertTrue(lock_files)
        for lock in lock_files:
            lock.unlink()
            try:
                lock.symlink_to(outside)
            except OSError as error:
                self.skipTest(f"文件符号链接不可用: {error}")
        self.sync(error="链接或重解析点不能参与同步")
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
        self.sync(error="链接或重解析点不能参与同步")
        link.unlink()
        (self.target / "index.html").symlink_to(outside)
        self.sync(error="链接或重解析点不能参与同步")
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
            self.sync(error="目标正在由另一个进程同步")
        self.try_lock(self.target, code=0)
        replace = Path.replace

        def fail_on_entry(path: Path, target: Path):
            if path.name == "index.html":
                raise PermissionError("locked entry")
            return replace(path, target)

        with patch.object(Path, "replace", fail_on_entry), self.assertRaises(PermissionError) as error:
            sync_delivery.sync(self.source, self.target)
        self.assertEqual(str(error.exception), "locked entry")
        self.assertCountEqual([p.name for p in self.target.iterdir()], ["style.css", "旧-三维图解.html"])
        self.assertEqual((self.target / "style.css").read_bytes(), b"old css")
        self.sync()
        self.assertEqual(other.read_bytes(), b"old css")
        self.assertEqual((self.target / "style.css").read_bytes(), b"new css")

    def test_backup_collision_never_writes_through_hardlink(self):
        self.source.mkdir()
        self.target.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        (self.source / "style.css").write_bytes(b"new style")
        (self.target / "index.html").write_bytes(b"old")
        (self.target / "style.css").write_bytes(b"old style")
        outside = self.root / "outside"
        outside.write_bytes(b"keep")
        link = os.link

        for fallback in (False, True):
            def collide(source, saved, *, fallback=fallback):
                if Path(source).name == "style.css":
                    link(outside, saved)
                    if fallback:
                        raise OSError(errno.EXDEV, "cross-device link")
                return link(source, saved)

            with (self.subTest(fallback=fallback), patch.object(os, "link", side_effect=collide),
                  self.assertRaises(FileExistsError)):
                sync_delivery.sync(self.source, self.target)
            self.assertEqual(outside.read_bytes(), b"keep")
            self.assertEqual((self.target / "style.css").read_bytes(), b"old style")
            self.assertEqual((self.target / "index.html").read_bytes(), b"old")
            self.assertFalse(list(self.root.glob(".studio-sync-*")))
        with patch.object(os, "link", side_effect=OSError(errno.EXDEV, "cross-device link")):
            self.assertEqual(Path(sync_delivery.sync(self.source, self.target)["entry"]).read_bytes(), b"new")

    def test_rollback_restores_alias_after_entry_replace_completed(self):
        self.source.mkdir()
        self.target.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        (self.target / "Index.html").write_bytes(b"old")
        if not (self.target / "index.html").exists():
            self.skipTest("测试卷区分大小写")
        replace = Path.replace

        def interrupt_after_install(path, destination):
            installed = replace(path, destination)
            if path.parent.name == "project" and path.name == "index.html":
                raise RuntimeError("after replace")
            return installed

        with (patch.object(Path, "replace", interrupt_after_install),
              self.assertRaisesRegex(RuntimeError, "after replace")):
            sync_delivery.sync(self.source, self.target)
        self.assertEqual([path.name for path in self.target.iterdir()], ["Index.html"])
        self.assertEqual((self.target / "Index.html").read_bytes(), b"old")
        self.assertFalse(list(self.root.glob(".studio-sync-*")))

    def test_failed_rollback_preserves_recovery_files(self):
        self.source.mkdir()
        self.target.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        (self.source / "style.css").write_bytes(b"new style")
        (self.target / "index.html").write_bytes(b"old")
        (self.target / "style.css").write_bytes(b"old style")
        replace = Path.replace

        def fail_during_install_and_rollback(path, destination):
            if path.parent.name == "project" and path.name == "index.html":
                raise PermissionError("install interrupted")
            if path.parent.name == "files" and path.name == "style.css":
                raise RuntimeError("restore interrupted")
            return replace(path, destination)

        with (patch.object(Path, "replace", fail_during_install_and_rollback),
              self.assertRaisesRegex(sync_delivery.RecoveryError, "回滚未完成.*restore interrupted") as error):
            sync_delivery.sync(self.source, self.target)
        self.assertIsInstance(error.exception.__cause__, RuntimeError)
        (recovery,) = self.root.glob(".studio-sync-*")
        self.assertEqual((recovery / "previous/files/style.css").read_bytes(), b"old style")
        self.assertEqual((recovery / "project/index.html").read_bytes(), b"new")
        self.assertEqual((self.target / "index.html").read_bytes(), b"old")
        self.assertEqual((self.target / "style.css").read_bytes(), b"new style")

    def test_failed_new_delivery_reclaims_only_empty_created_parents(self):
        self.source.mkdir()
        (self.source / "index.html").write_bytes(b"new")
        existing = self.root / "existing"
        existing.mkdir()
        destination = existing / "created" / "nested" / "target"
        with (patch.object(sync_delivery.shutil, "copy2", side_effect=PermissionError("staging failed")),
              self.assertRaisesRegex(PermissionError, "staging failed")):
            sync_delivery.sync(self.source, destination)
        self.assertTrue(existing.is_dir())
        self.assertEqual(list(existing.iterdir()), [])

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
                     self.root / "partial/delivery-stats.json", archive,
                     code=2, error="仅允许为最终验收状态 ready 的图解构建对外离线包")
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
        for label, product, issue in (("missing-name", None, "product-name-required"),
                                      ("wrong-name", "其他产品", "product-prefix-required"),
                                      ("bad-name", "../bad", "product-name-required")):
            record.write_text(json.dumps({**valid, "productName": product}), encoding="utf-8")
            stats = self.verify(entry, label, *flags, code=2)
            self.assertIn(issue, [item["code"] for item in stats["references"]["issues"]])
        record.write_text(json.dumps(valid), encoding="utf-8")
        (self.source / (PRODUCT + "-三维图解.html")).write_bytes(b"second")
        self.command("node", SCRIPTS / "verify_delivery.cjs", entry, self.root / "double",
                     "--strict", *flags, code=1, error="同时包含旧版 index.html 和产品命名的主页面")

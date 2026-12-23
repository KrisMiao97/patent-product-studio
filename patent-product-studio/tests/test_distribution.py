import contextlib
import importlib.util
import io
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from collections.abc import Iterable
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
DISTRIBUTION_DIRS = ("agents", "references", "scripts", "templates")
LOADER = SourceFileLoader("studio_package", str(ROOT / "scripts/package_workbuddy.py"))
SPEC = importlib.util.spec_from_file_location(LOADER.name, LOADER.path, loader=LOADER)
assert SPEC is not None
package = importlib.util.module_from_spec(SPEC)
LOADER.exec_module(package)


def source_paths(root: Path) -> list[Path]:
    return [root / "SKILL.md", *(path for directory in DISTRIBUTION_DIRS
                                for path in (root / directory).rglob("*"))]


class DistributionTests(unittest.TestCase):
    def assert_distribution_members(self, names: Iterable[str], *, flattened: bool = False) -> None:
        for name in names:
            segments = name.split("/")
            if flattened:
                segments.extend(segments[-1].split("--"))
            forbidden = {"tests", ".ds_store"}.intersection(segment.casefold() for segment in segments)
            self.assertFalse(forbidden, f"Forbidden distribution member: {name}")

    def test_reproducible_and_equal_scaffold(self):
        native, buddy, manifest = package.payloads()
        stage = "templates/starter/studio-stage.js"
        flat_stage = "templates/starter--studio-stage.js"
        self.assertIn(stage, native)
        self.assertIn(flat_stage, buddy)
        self.assertEqual(native[stage], buddy[flat_stage])
        self.assertNotIn("--", Path(stage).name)
        with tempfile.TemporaryDirectory() as folder, contextlib.redirect_stdout(io.StringIO()):
            root = Path(folder)
            first, second = root / "a.zip", root / "b.zip"
            package.build(first)
            package.build(second)
            self.assertEqual(first.read_bytes(), second.read_bytes())
            codex_first, codex_second = root / "codex-a.zip", root / "codex-b.zip"
            package.build(codex_first, layout="codex")
            package.build(codex_second, layout="codex")
            self.assertEqual(codex_first.read_bytes(), codex_second.read_bytes())
            with zipfile.ZipFile(codex_first) as archive:
                self.assertEqual({name: archive.read(name) for name in archive.namelist()}, native)
                self.assertEqual({name: value for name, value in package.hashes(native).items()
                                  if name != package.MANIFEST}, manifest["files"])
                archive.extractall(root / "codex")
            with zipfile.ZipFile(first) as archive:
                self.assertEqual({name: archive.read(name) for name in archive.namelist()}, buddy)
                archive.extractall(root / "wb")
            wb_manifest = json.loads(buddy[package.MANIFEST])
            self.assertEqual(manifest["build_id"], wb_manifest["build_id"])
            self.assertEqual(manifest["canonical_files"], wb_manifest["canonical_files"])
            self.assertEqual({name: value for name, value in package.hashes(buddy).items()
                              if name != package.MANIFEST}, wb_manifest["files"])
            self.assertEqual(package.metadata(native["SKILL.md"])[3],
                             package.metadata(buddy["SKILL.md"])[3])
            for example in ("starter", "aeropress", "compare", "aeropress-compare"):
                a, b = root / "native" / example, root / "workbuddy" / example
                for script, project in ((root / "codex", a), (root / "wb", b)):
                    subprocess.run([sys.executable, str(script / "scripts/new_project.py"),
                                    str(project), "--example", example], check=True, capture_output=True, timeout=20)
                self.assertEqual(package.tree_entries(a), package.tree_entries(b), example)
                role = "三维对比图解" if "compare" in example else "三维图解"
                self.assertTrue((b / f"{example}-{role}.html").is_file())
                self.assertFalse((b / "index.html").exists())
                for generated in (a, b):
                    stage_file = generated / "studio-stage.js"
                    html = (generated / f"{example}-{role}.html").read_text(encoding="utf-8")
                    if example == "starter":
                        self.assertEqual(stage_file.read_bytes(), native[stage])
                        scripts = re.findall(r'<script src="([^"]+)">', html)
                        self.assertLess(scripts.index("studio-stage.js"), scripts.index("product.js"))
                        self.assertLess(scripts.index("product.js"), scripts.index("viewer.js"))
                        self.assertTrue(all((generated / name).is_file() for name in scripts))
                        evidence = (generated / f"{example}-图解依据.html").read_text(encoding="utf-8")
                        self.assertNotIn("studio-stage.js", evidence)
                    else:
                        self.assertFalse(stage_file.exists())
                        self.assertNotIn("studio-stage.js", html)
                # Catch stale local URLs in any shipped template, including JS-built links.
                old_page = re.compile(r"""["'](?:\./)?(?:index|evidence)\.html(?:[?#"'])""", re.IGNORECASE)
                for file in b.rglob("*"):
                    if file.suffix.lower() in {".html", ".js", ".css", ".json", ".md"}:
                        self.assertNotRegex(file.read_text(encoding="utf-8"), old_page, file.name)

    def test_distribution_excludes_tests_and_finder_metadata(self):
        paths = source_paths(ROOT)
        self.assertTrue((ROOT / "SKILL.md").is_file())
        for directory in DISTRIBUTION_DIRS:
            self.assertTrue((ROOT / directory).is_dir())
        self.assertTrue((ROOT / "tests/test_distribution.py").is_file())
        self.assert_distribution_members(path.relative_to(ROOT).as_posix() for path in paths)

        codex = {"build-manifest.json"}
        workbuddy = {"SKILL.md", "build-manifest.json"}
        for path in paths:
            relative = path.relative_to(ROOT)
            if not path.is_file() or "__pycache__" in relative.parts or path.suffix == ".pyc":
                continue
            if relative.as_posix() == "scripts/package_workbuddy.py":
                continue
            directory, *nested = relative.parts
            if directory == "templates" and path.suffix.lower() == ".mp4":
                continue
            codex.add(relative.as_posix())
            if directory != "agents" and nested:
                workbuddy.add(directory + "/" + "--".join(nested))

        with tempfile.TemporaryDirectory() as folder, contextlib.redirect_stdout(io.StringIO()):
            for layout, expected in (("codex", codex), ("workbuddy", workbuddy)):
                output = Path(folder) / f"{layout}.zip"
                package.build(output, layout=layout)
                with zipfile.ZipFile(output) as archive:
                    names = archive.namelist()
                    self.assert_distribution_members(names, flattened=layout == "workbuddy")
                    self.assertCountEqual(names, expected)

    def test_distribution_check_rejects_nested_and_flattened_finder_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            copy = root / "source"
            copy.mkdir()
            shutil.copyfile(ROOT / "SKILL.md", copy / "SKILL.md")
            for directory in DISTRIBUTION_DIRS:
                shutil.copytree(ROOT / directory, copy / directory)
            nested = "templates/shared/.DS_Store"
            (copy / nested).write_bytes(b"Finder regression fixture")
            with self.assertRaisesRegex(AssertionError, re.escape(nested)):
                self.assert_distribution_members(path.relative_to(copy).as_posix() for path in source_paths(copy))

            for layout, forbidden in (("codex", nested), ("workbuddy", "templates/shared--.DS_Store")):
                output = root / f"{layout}.zip"
                subprocess.run([sys.executable, "-B", str(copy / "scripts/package_workbuddy.py"),
                                str(output), "--layout", layout], check=True, capture_output=True, timeout=20)
                with zipfile.ZipFile(output) as archive:
                    names = archive.namelist()
                    self.assertIn(forbidden, names)
                    with self.assertRaisesRegex(AssertionError, re.escape(forbidden)):
                        self.assert_distribution_members(names, flattened=layout == "workbuddy")

    def test_product_filename_boundaries(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "设备三维图解"
            cmd = [sys.executable, str(ROOT / "scripts/new_project.py"), str(target)]
            self.assertNotEqual(subprocess.run(cmd + ["--product", ":/?"], capture_output=True,
                                               check=False, timeout=20).returncode, 0)
            self.assertFalse(target.exists())
            subprocess.run(cmd, check=True, capture_output=True, timeout=20)
            self.assertTrue((target / "设备-三维图解.html").is_file())
            self.assertNotEqual(subprocess.run(cmd, capture_output=True, check=False, timeout=20).returncode, 0)
            name = "CON.设备/型号:" + "测" * 100
            other = Path(folder) / "long"
            subprocess.run(cmd[:-1] + [str(other), "--product", name], check=True, capture_output=True, timeout=20)
            entry, = other.glob("*-三维图解.html")
            self.assertTrue(entry.name.startswith("_CON.设备-型号-"))
            self.assertLessEqual(len(entry.name.encode("utf-8")), 255)

    def test_install_and_restore_on_failed_publication(self):
        native, _, manifest = package.payloads()
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            install = root / "skills" / manifest["name"]
            install.mkdir(parents=True)
            original = {"SKILL.md": (ROOT / "SKILL.md").read_bytes(), "old-local.txt": b"saved"}
            for name, data in original.items():
                (install / name).write_bytes(data)
            with (patch.object(package, "publish", side_effect=FileExistsError("concurrent target")),
                  self.assertRaises(FileExistsError)):
                package.install_and_publish(root / "out.zip", root / "unused", native, manifest, install)
            self.assertEqual(package.tree_entries(install), original)
            with contextlib.redirect_stdout(io.StringIO()):
                result = package.build(root / "installed.zip", install)
            self.assertEqual(package.tree_entries(install), native)
            self.assertEqual(package.tree_entries(Path(result["backup"])), original)
            (install / package.MANIFEST).write_text(json.dumps({**manifest, "build_id":"different"}))
            with self.assertRaisesRegex(ValueError, "same version"):
                package.build(root / "invalid.zip", install)
            self.assertFalse((root / "invalid.zip").exists())


    def test_recover_after_termination_between_renames(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            install = root / "skills" / "patent-product-studio"
            install.mkdir(parents=True)
            entry = (ROOT / "SKILL.md").read_bytes()
            (install / "SKILL.md").write_bytes(entry)
            original = package.hashes(package.tree_entries(install))
            script = """
import importlib.util
import os
import sys
from importlib.machinery import SourceFileLoader
from pathlib import Path

loader = SourceFileLoader("package", sys.argv[1])
spec = importlib.util.spec_from_file_location(loader.name, loader.path, loader=loader)
assert spec is not None
package = importlib.util.module_from_spec(spec)
loader.exec_module(package)
rename = Path.rename
def interrupted(self,target):
    result=rename(self,target)
    if Path(target).name=="previous":
        os._exit(37)
    return result
Path.rename=interrupted
package.build(Path(sys.argv[2]),Path(sys.argv[3]))
"""
            proc = subprocess.run([sys.executable, "-B", "-c", script,
                                   str(ROOT / "scripts/package_workbuddy.py"),
                                   str(root / "aborted.zip"), str(install)],
                                  check=False, capture_output=True, timeout=20)
            self.assertEqual(proc.returncode, 37, proc.stderr)
            self.assertFalse(install.exists())
            with package.installation_lock(root):
                package.recover_interrupted_install(install)
            self.assertEqual(package.hashes(package.tree_entries(install)), original)
            self.assertFalse(list(root.glob(".patent-product-studio-*/pending.json")))


if __name__ == "__main__":
    unittest.main()

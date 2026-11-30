"""Build either distribution layout from the same maintenance tree."""
import argparse
from contextlib import contextmanager
import errno
import hashlib
import json
import os
import re
import shutil
import tempfile
import unicodedata
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "build-manifest.json"


def metadata(payload):
    entry = payload.decode("utf-8")
    _, front, body = entry.split("---", 2)
    name = re.search(r"^name: (.+)$", front, re.M).group(1).strip()
    version = re.search(r'^ *version: "([^"]+)"$', front, re.M).group(1)
    description = re.search(r"^description: (.+)$", front, re.M).group(1)
    return name, version, description, body


def workbuddy_entry(payload, build_id):
    name, version, description, body = metadata(payload)
    info = [
        "---", "name: " + name, "display_name: 专利产品三维图解",
        "display_name_en: Patent Product Studio", "description: " + description,
        "description_zh: 根据公开专利和产品资料制作三维拆解或对比网页。用户提出视频、动画、讲解片或 MP4 时直接制作网页和 MP4。仅交付形式未定时询问一次。",
        "description_en: Create evidence-linked 3D teardowns and paired accessory or operating-condition comparisons.",
        'version: "' + version + '"', 'build_id: "' + build_id + '"', 'author: "专利产品三维图解"',
        'examples_zh:', '  - "根据这个型号的公开专利和说明书，做成可旋转、能拆解的网页，并导出 MP4 讲解动画。"',
        'examples_en:', '  - "Use the published patent and manual to build a 3D explainer for this product."',
        "---",
    ]
    return ("\n".join(info) + body).encode("utf-8")


def hashes(entries):
    return {name: hashlib.sha256(entries[name]).hexdigest() for name in sorted(entries)}


def json_data(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")


def payloads():
    native = {"SKILL.md": (ROOT / "SKILL.md").read_bytes()}
    common = {}
    for folder in ("agents", "references", "scripts", "templates"):
        for item in sorted((ROOT / folder).rglob("*")):
            if item.is_symlink():
                raise ValueError(f"Unexpected source symlink: {item}")
            if not item.is_file() or "__pycache__" in item.parts or item.suffix == ".pyc":
                continue
            if item == Path(__file__) or (folder == "templates" and item.suffix.lower() == ".mp4"):
                continue
            name = item.relative_to(ROOT).as_posix()
            (native if folder == "agents" else common)[name] = item.read_bytes()
    native.update(common)
    name, version, _, body = metadata(native["SKILL.md"])
    # Canonical paths and raw bytes define the build, independent of archive layout or mtime.
    source_hashes = hashes({**native, "scripts/package_workbuddy.py": Path(__file__).read_bytes()})
    build_id = hashlib.sha256(json_data(source_hashes)).hexdigest()
    skill = native["SKILL.md"].decode("utf-8")
    native["SKILL.md"] = skill.replace('  version: "' + version + '"',
        '  version: "' + version + '"\n  build_id: "' + build_id + '"', 1).encode("utf-8")
    wb = {"SKILL.md": workbuddy_entry(native["SKILL.md"], build_id)}
    portable = {"skill.md", MANIFEST.casefold()}
    basenames = set(portable)
    for filename,data in sorted(common.items()):
        folder, rest = filename.split("/", 1)
        key = folder + "/" + rest.replace("/", "--")
        normalized = unicodedata.normalize("NFC", key).casefold()
        basename = normalized.rsplit("/", 1)[-1]
        if normalized in portable or basename in basenames:
            raise ValueError(f"Resource name collision: {key}")
        portable.add(normalized)
        basenames.add(basename)
        wb[key] = data
    for kind,entries in [("codex",native),("workbuddy",wb)]:
        if metadata(entries["SKILL.md"])[3] != body:
            raise ValueError("Skill instruction drift between formats")
        entries[MANIFEST] = json_data({"name":name,"version":version,"build_id":build_id,"format":kind,
            "canonical_files":source_hashes,"files":hashes(entries)})
    return native, wb, json.loads(native[MANIFEST])


def publish(out, target):
    try:
        os.link(out, target)
        return
    except OSError as error:
        if error.errno not in {errno.EXDEV, errno.EPERM, errno.EACCES, errno.ENOTSUP, errno.ENOSYS}:
            raise
    # Exclusive creation also checks for a concurrent publisher after the link fails.
    with target.open("xb") as reserved:
        identity = os.fstat(reserved.fileno())
    try:
        shutil.copy2(out, target)
    except BaseException:
        try:
            if os.path.samestat(identity, target.lstat()):
                target.unlink()
        except FileNotFoundError:
            pass
        raise



def write_archive(target, entries):
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name,data in sorted(entries.items()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(target) as archive:
        if archive.testzip() or set(archive.namelist()) != set(entries) or any(
            archive.read(name) != data for name,data in entries.items()
        ):
            raise ValueError("ZIP validation failed")


def tree_entries(root):
    return {file.relative_to(root).as_posix():file.read_bytes() for file in root.rglob("*") if file.is_file()}


@contextmanager
def installation_lock(root):
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".patent-product-studio-install.lock").open("a+b") as lock:
        lock.seek(0, os.SEEK_END)
        if lock.tell() == 0:
            lock.write(b"1")
            lock.flush()
        lock.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise RuntimeError("Another Codex installation is in progress") from error
        yield


def recover_interrupted_install(install):
    pending = []
    for journal in install.parent.parent.glob(".patent-product-studio-*/pending.json"):
        state = json.loads(journal.read_bytes())
        if state["install"] != str(install):
            continue
        backup = journal.parent / "previous"
        if backup.is_dir():
            if hashes(tree_entries(backup)) != state["previous_files"]:
                raise ValueError(f"Interrupted install backup hash mismatch: {backup}")
            pending.append((journal,backup))
        elif not install.exists() and state["previous_files"]:
            raise ValueError(f"Interrupted install has no verified backup: {journal.parent}")
        else:
            journal.unlink()
    if not install.exists() and len(pending)>1:
        raise ValueError("Multiple interrupted installations require selecting a verified backup")
    for journal,backup in pending:
        if not install.exists():
            backup.rename(install)
        journal.unlink()


def install_and_publish(target, archive, native, manifest, install):
    if not install:
        publish(archive, target)
        return None
    if install.name != manifest["name"] or install.is_symlink() or install.resolve() == ROOT:
        raise ValueError("Select the regular Codex patent-product-studio installation directory")
    with installation_lock(install.parent.parent):
        recover_interrupted_install(install)
        return replace_installation(target,archive,native,manifest,install)


def replace_installation(target, archive, native, manifest, install):
    if install.exists() and (not install.is_dir() or any(item.is_symlink() for item in install.rglob("*")) or
            metadata((install / "SKILL.md").read_bytes())[0] != manifest["name"]):
        raise ValueError("Cannot identify the existing Skill installation safely")
    if install.exists() and (install / MANIFEST).exists():
        previous = json.loads((install / MANIFEST).read_bytes())
        if previous.get("name") != manifest["name"] or previous.get("format") != "codex":
            raise ValueError("Existing installation has an invalid Codex manifest")
        if previous["version"] == manifest["version"] and previous["build_id"] != manifest["build_id"]:
            raise ValueError("An installation with the same version has a different build ID. Bump the version.")
    install.parent.mkdir(parents=True, exist_ok=True)
    # Keep the entire previous tree on the same volume so Windows can rename it back.
    recovery = Path(tempfile.mkdtemp(prefix=".patent-product-studio-", dir=install.parent.parent))
    staged = recovery / "staged"
    backup = recovery / "previous"
    journal = recovery / "pending.json"
    previous_files = hashes(tree_entries(install)) if install.exists() else {}
    moved_previous = moved_new = False
    try:
        for name,data in native.items():
            file = staged / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
        if tree_entries(staged) != native:
            raise ValueError("Staged Codex files do not match the build")
        marker = recovery / "pending.tmp"
        marker.write_bytes(json_data({"install":str(install), "previous_files":previous_files}))
        marker.rename(journal)
        if install.exists():
            install.rename(backup)
            moved_previous = True
            if hashes(tree_entries(backup)) != previous_files:
                raise ValueError(f"Previous installation backup hash mismatch: {backup}")
        staged.rename(install)
        moved_new = True
        if tree_entries(install) != native:
            raise ValueError("Installed Codex files do not match the build")
        publish(archive,target)
    except BaseException:
        if moved_new:
            install.rename(staged)
        if moved_previous:
            backup.rename(install)
            if hashes(tree_entries(install)) != previous_files:
                raise ValueError(f"Restored installation hash mismatch: {install}")
        journal.unlink(missing_ok=True)
        raise
    journal.unlink()
    if moved_previous:
        return backup
    recovery.rmdir()
    return None


def build(target, install=None, layout="workbuddy"):
    if target.suffix.lower() != ".zip":
        raise ValueError("Choose a new .zip output path")
    if target.exists():
        raise FileExistsError(target)
    if install and target.is_relative_to(install):
        raise ValueError("Place the WorkBuddy ZIP outside the Codex installation")
    native, wb, manifest = payloads()
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".studio-zip-") as tmp:
        archive = Path(tmp) / "package.zip"
        write_archive(archive, native if layout == "codex" else wb)
        backup = install_and_publish(target, archive, native, manifest, install)
    record = {key:manifest[key] for key in ("name","version","build_id")}
    record.update(zip=str(target),codex=str(install) if install else None,
                  backup=str(backup) if backup else None)
    print(json.dumps(record, ensure_ascii=False))
    return record


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--install-codex", action="store_true")
    parser.add_argument("--layout", choices=("workbuddy", "codex"), default="workbuddy")
    args = parser.parse_args()
    destination = Path.home() / ".codex" / "skills" / "patent-product-studio" if args.install_codex else None
    build(args.output.resolve(), destination, layout=args.layout)

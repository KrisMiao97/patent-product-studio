"""Copy one runnable project to its delivery directory. Requires Python 3.9+."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile


NAMED_ENTRY = re.compile(r".+-三维(?:对比)?图解\.html", re.IGNORECASE)


class RecoveryError(OSError):
    """Rollback was interrupted; retain the staging directory and its original files."""


def is_entry(name):
    return os.path.normcase(name) == "index.html" or NAMED_ENTRY.fullmatch(name) is not None


def file_mode(path):
    """lstat also sees dangling links and Windows junctions on Python 3.9."""
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if (stat.S_ISLNK(info.st_mode) or
            getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError(f"链接或重解析点不能参与同步：{path}")
    return info.st_mode


def checked_path(path):
    absolute = Path.cwd() / path
    for part in (*reversed(absolute.parents), absolute):
        file_mode(part)
    return absolute.resolve()


def project_files(source):
    dirs, files = [], []

    def visit(folder):
        for item in sorted(folder.iterdir()):
            relative = item.relative_to(source)
            mode = file_mode(item)
            if mode is not None and stat.S_ISDIR(mode):
                dirs.append(relative)
                visit(item)
            elif mode is not None and stat.S_ISREG(mode):
                files.append(relative)
            else:
                raise ValueError(f"源项目包含非常规文件：{item}")

    visit(source)
    entries = [p for p in files + dirs if len(p.parts) == 1 and is_entry(p.name)]
    if len(entries) != 1:
        raise ValueError("源项目根目录须有且仅有一个主入口")
    entry = entries[0]
    if entry not in files or (entry.name != "index.html" and not NAMED_ENTRY.fullmatch(entry.name)):
        raise ValueError(f"主入口须为 index.html 或产品命名的 HTML 文件：{entry}")
    return dirs, files, entry


def check_target(target, dirs, files, entry):
    mode = file_mode(target)
    if mode is None:
        return []
    if not stat.S_ISDIR(mode):
        raise ValueError(f"目标不是目录：{target}")
    for paths, expected in ((dirs, stat.S_ISDIR), (files, stat.S_ISREG)):
        for relative in paths:
            mode = file_mode(target / relative)
            if mode is not None and not expected(mode):
                raise ValueError(f"目标文件与目录类型冲突：{target / relative}")
    conflicts = []
    for item in sorted(target.iterdir()):
        if is_entry(item.name):
            mode = file_mode(item)
            if mode is None:
                continue
            if not stat.S_ISREG(mode):
                raise ValueError(f"旧入口不是常规文件：{item}")
            if item != target / entry:
                conflicts.append(Path(item.name))
    return conflicts


@contextmanager
def target_lock(target):
    # OS releases the lock if the process exits. Keep the lock inode between runs.
    key = hashlib.sha256(os.fsencode(os.path.normcase(str(target)))).hexdigest()
    lock_dir = Path(tempfile.gettempdir()) / "patent-product-studio-sync-locks"
    lock_dir.mkdir(mode=0o700, exist_ok=True)
    lock_path = checked_path(lock_dir / key)
    with lock_path.open("a+b") as lock:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def install_existing(staged, backup, target, dirs, files, entry, conflicts):
    """Commit the entry after its assets. Restore replaced files on ordinary I/O errors."""
    created_dirs, changed = [], []
    backup.mkdir()

    def save(relative):
        dest = target / relative
        if file_mode(dest) is None:
            return None
        saved = backup / relative
        saved.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(dest, saved)
        except OSError:
            shutil.copy2(dest, saved)
        return saved

    try:
        for relative in dirs:
            dest = target / relative
            if file_mode(dest) is None:
                dest.mkdir()
                created_dirs.append(dest)
        for relative in [p for p in files if p != entry] + [entry]:
            saved = save(relative)
            (staged / relative).replace(target / relative)
            changed.append((target / relative, saved))
        for relative in conflicts:
            saved = backup / relative
            (target / relative).replace(saved)
            changed.append((target / relative, saved))
    except BaseException:
        try:
            for dest, saved in reversed(changed):
                if saved is None:
                    dest.unlink()
                else:
                    saved.replace(dest)
            for directory in reversed(created_dirs):
                directory.rmdir()
        except OSError as error:
            raise RecoveryError(f"回滚未完成，原文件备份见 {backup}：{error}") from error
        raise


def sync(source, target):
    source, target = checked_path(source), checked_path(target)
    if not source.is_dir() or source == target or source in target.parents or target in source.parents:
        raise ValueError("源须为目录，且源与目标须为互不包含的不同目录")
    with target_lock(target):
        dirs, files, entry = project_files(source)
        check_target(target, dirs, files, entry)
        target.parent.mkdir(parents=True, exist_ok=True)
        temp = Path(tempfile.mkdtemp(prefix=".studio-sync-", dir=target.parent))
        cleanup = True
        try:
            staged = temp / "project"
            staged.mkdir()
            for relative in dirs:
                (staged / relative).mkdir()
            for relative in files:
                checked_path(source / relative)
                shutil.copy2(source / relative, staged / relative, follow_symlinks=False)
                file_mode(staged / relative)
            checked_path(target)
            conflicts = check_target(target, dirs, files, entry)
            if not target.exists():
                staged.rename(target)
            else:
                install_existing(staged, temp / "previous", target, dirs, files, entry, conflicts)
        except RecoveryError:
            cleanup = False
            raise
        finally:
            if cleanup:
                shutil.rmtree(temp)
    return {"entry": str(target / entry), "syncedFiles": [p.as_posix() for p in files],
            "removedConflictingEntries": [p.name for p in conflicts]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_dir", type=Path)
    parser.add_argument("target_dir", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(sync(args.source_dir, args.target_dir)))
    except (OSError, ValueError) as error:
        parser.exit(1, str(error) + "\n")

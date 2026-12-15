"""Copy one runnable project to its delivery directory. Requires Python 3.9+.

Reject static links and coordinate concurrent syncs. Path checks do not sandbox
a same-user process that deliberately replaces directories during a sync.
"""

from __future__ import annotations

import argparse
import errno
import hashlib
import json
import os
import re
import shutil
import stat
import sys
import tempfile
import unicodedata
from contextlib import ExitStack, contextmanager
from pathlib import Path

NAMED_ENTRY = re.compile(r".+-三维(?:对比)?图解\.html", re.IGNORECASE)
SYSTEM_TEMP_ROOTS = {("tmp",), ("var",), ("private", "tmp"), ("private", "var")}
LINK_COPY_ERRORS = {errno.EXDEV, errno.EPERM, errno.EACCES, errno.ENOSYS, errno.ENOTSUP, errno.EOPNOTSUPP}


class RecoveryError(OSError):
    """Rollback was interrupted; retain the staging directory and its original files."""


class LockBusyError(BlockingIOError):
    """Another sync holds the requested lock."""


def is_entry(name: str, *, case_insensitive: bool) -> bool:
    default_name = name.casefold() if case_insensitive else name
    return default_name == "index.html" or NAMED_ENTRY.fullmatch(name) is not None


def checked_stat(path: Path) -> os.stat_result | None:
    """lstat also sees dangling links and Windows junctions on Python 3.9."""
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if (stat.S_ISLNK(info.st_mode) or
            getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError(f"链接或重解析点不能参与同步：{path}")
    return info


def file_mode(path: Path) -> int | None:
    info = checked_stat(path)
    return info.st_mode if info is not None else None


def absolute_path(path: Path) -> Path:
    if ".." in path.parts:
        raise ValueError(f"同步路径不能包含 ..：{path}")
    absolute = Path.cwd() / path
    if not absolute.is_absolute():
        raise ValueError(f"无法确定同步路径的盘符：{path}")
    if os.name == "nt" and any(part.endswith((".", " ")) for part in absolute.parts[1:]):
        raise ValueError(f"Windows 同步路径的目录名不能以空格或点结尾：{path}")
    if sys.platform == "darwin" and absolute.parts[1:2] in {("tmp",), ("var",)}:
        name = absolute.parts[1]
        alias = Path("/") / name
        info = alias.lstat()
        if stat.S_ISLNK(info.st_mode) and info.st_uid == 0:
            destination = f"private/{name}"
            if os.readlink(alias) in (destination, f"/{destination}"):
                absolute = Path("/") / destination / Path(*absolute.parts[2:])
    return absolute


def sync_endpoint(path: Path) -> Path:
    absolute = absolute_path(path)
    parts = absolute.parts[1:]
    if sys.platform == "darwin":
        parts = tuple(part.casefold() for part in parts)
    if not parts or (os.name != "nt" and parts in SYSTEM_TEMP_ROOTS):
        raise ValueError(f"系统根目录和临时根目录不能参与同步：{path}")
    return absolute


def directory_chain(
    path: Path, *, create_mode: int | None = None, created: list[tuple[Path, os.stat_result]] | None = None
) -> list[Path]:
    """Check from the root down; only a missing tail can be created."""
    existing = []
    for part in (*reversed(path.parents), path):
        mode = file_mode(part)
        if mode is None:
            if create_mode is None:
                break
            if part == Path(path.anchor):
                raise ValueError(f"路径根目录不存在：{part}")
            try:
                part.mkdir(mode=create_mode)
            except FileExistsError:
                pass
            else:
                if created is not None:
                    created.append((part, part.lstat()))
            mode = file_mode(part)
        if mode is None or not stat.S_ISDIR(mode):
            raise ValueError(f"路径不是目录：{part}")
        existing.append(part)
    return existing


def path_identity(path: Path) -> tuple[int, int]:
    info = path.lstat()
    return info.st_dev, info.st_ino


def reject_reserved_identities(*endpoints: Path) -> None:
    if os.name == "nt":
        return
    root = Path("/")
    system_roots = [root, *(root.joinpath(*parts) for parts in SYSTEM_TEMP_ROOTS)]
    if sys.platform == "darwin":
        system_roots.append(Path("/System/Volumes/Data"))
    reserved = set()
    for system_root in system_roots:
        try:
            info = system_root.stat()
        except FileNotFoundError:
            continue
        if stat.S_ISDIR(info.st_mode):
            reserved.add((info.st_dev, info.st_ino))
    for endpoint in endpoints:
        if path_identity(endpoint) in reserved:
            raise ValueError(f"系统根目录和临时根目录不能参与同步：{endpoint}")


def check_endpoints(source: Path, target: Path) -> None:
    source_dirs = directory_chain(source)
    if source not in source_dirs:
        raise ValueError(f"源目录不存在：{source}")
    target_dirs = directory_chain(target)
    target_exists = target in target_dirs
    if target_exists:
        reject_reserved_identities(source, target)
    else:
        reject_reserved_identities(source)
    if (path_identity(source) in {path_identity(part) for part in target_dirs} or
            (target_exists and path_identity(target) in
             {path_identity(part) for part in source_dirs})):
        raise ValueError("源与目标须为互不包含的不同目录")


def check_source_file(path: Path) -> None:
    directory_chain(path.parent)
    mode = file_mode(path)
    if mode is None or not stat.S_ISREG(mode):
        raise ValueError(f"源项目包含非常规文件或文件已不存在：{path}")


def project_files(source, *, case_insensitive: bool):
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
    entries = [p for p in files + dirs if len(p.parts) == 1 and is_entry(p.name, case_insensitive=case_insensitive)]
    if len(entries) != 1:
        raise ValueError("源项目根目录须有且仅有一个主入口")
    entry = entries[0]
    if entry not in files or (entry.name != "index.html" and not NAMED_ENTRY.fullmatch(entry.name)):
        raise ValueError(f"主入口须为 index.html 或产品命名的 HTML 文件：{entry}")
    return dirs, files, entry


def case_insensitive(directory: Path) -> bool:
    if sys.platform == "darwin":
        # Darwin's _PC_CASE_SENSITIVE, which Python omits from pathconf_names.
        return os.pathconf(directory, 11) == 0
    return os.name == "nt"


def target_is_case_insensitive(target: Path) -> bool:
    return case_insensitive(directory_chain(target)[-1])


def find_entry_alias(
    target: Path, entry: Path, existing_names: set[str], current_entry: os.stat_result | None, fold_case: bool
) -> Path | None:
    if entry.name in existing_names or current_entry is None:
        return None
    # Use spelling as well as identity. Other names of a hard-linked file
    # can be independent directory entries, even on a case-insensitive volume.
    for fold in (True,) if fold_case else (False, True):
        name = unicodedata.normalize("NFC", entry.name.casefold() if fold else entry.name)
        candidates = [
            old for old in existing_names
            if unicodedata.normalize("NFC", old.casefold() if fold else old) == name
            and os.path.samestat((target / old).lstat(), current_entry)
        ]
        if len(candidates) == 1:
            return Path(candidates[0])
        if candidates:
            break
    raise ValueError(f"无法确认目标主入口的唯一拼写别名：{target / entry}")


def check_target(target, dirs, files, entry, *, case_insensitive: bool):
    mode = file_mode(target)
    if mode is None:
        return None, []
    if not stat.S_ISDIR(mode):
        raise ValueError(f"目标不是目录：{target}")
    for paths, expected in ((dirs, stat.S_ISDIR), (files, stat.S_ISREG)):
        for relative in paths:
            mode = file_mode(target / relative)
            if mode is not None and not expected(mode):
                raise ValueError(f"目标文件与目录类型冲突：{target / relative}")
    items = sorted(target.iterdir())
    existing_names = {item.name for item in items}
    root_files = {relative.name: checked_stat(target / relative) for relative in files if len(relative.parts) == 1}
    alias = find_entry_alias(target, entry, existing_names, root_files[entry.name], case_insensitive)
    alias_name = alias.name if alias is not None else None
    old_default = (
        checked_stat(target / "index.html") if case_insensitive and "index.html" not in existing_names else None
    )
    conflicts = []
    for item in items:
        if item.name == entry.name:
            continue
        renames_entry = item.name == alias_name
        if not renames_entry and not is_entry(item.name, case_insensitive=case_insensitive):
            continue
        info = checked_stat(item)
        if info is None:
            continue
        if (not renames_entry and item.name != "index.html" and item.name.casefold() == "index.html"
                and (old_default is None or not os.path.samestat(info, old_default))):
            continue
        if not stat.S_ISREG(info.st_mode):
            raise ValueError(f"旧入口不是常规文件：{item}")
        for name, destination in root_files.items():
            if name == entry.name and renames_entry:
                continue
            if (name == item.name or (name not in existing_names and destination is not None
                                      and os.path.samestat(info, destination))):
                raise ValueError(f"旧入口清理与本次同步文件冲突：{item.name} → {name}")
        conflicts.append(Path(item.name))
    return alias, conflicts


def lock_keys(target: Path, ancestors: list[Path]):
    # Keep keys for earlier ancestors too, so creating any part of a missing
    # tail under lock cannot change the keys another sync can contend on.
    for ancestor in reversed(ancestors):
        relative = target.relative_to(ancestor).parts
        fold_case = bool(relative) and case_insensitive(ancestor)
        segments = [
            unicodedata.normalize("NFC", os.path.normcase(part).casefold() if fold_case else part)
            for part in relative
        ]
        payload = json.dumps((*path_identity(ancestor), segments)).encode("ascii")
        yield hashlib.sha256(payload).hexdigest()


def check_lock_file(path: Path, info: os.stat_result) -> None:
    if not stat.S_ISREG(info.st_mode) or (os.name != "nt" and info.st_uid != os.getuid()):
        raise ValueError(f"同步锁文件须为当前用户的常规文件：{path}")


def acquire_lock(fd: int, lock_path: Path) -> None:
    try:
        if os.name == "nt":
            import msvcrt

            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as error:
        # The Windows CRT reports a lock violation as EACCES from locking().
        if (error.errno in {errno.EAGAIN, errno.EWOULDBLOCK} or
                (os.name == "nt" and (error.errno == errno.EACCES or getattr(error, "winerror", None) == 33))):
            raise LockBusyError(error.errno or errno.EAGAIN, f"目标正在由另一个进程同步：{lock_path}") from error
        raise


@contextmanager
def target_lock(target: Path):
    target = sync_endpoint(target)
    ancestors = directory_chain(target)
    if not ancestors:
        raise ValueError(f"目标路径根目录不存在：{target}")
    if target in ancestors:
        reject_reserved_identities(target)
    cache = os.environ.get("LOCALAPPDATA" if os.name == "nt" else "XDG_CACHE_HOME")
    cache_root = Path(cache) if cache else Path.home() / ".cache"
    if not cache_root.is_absolute():
        raise ValueError(f"同步锁缓存须为绝对路径：{cache_root}")
    lock_dir = absolute_path(cache_root / "patent-product-studio" / "sync-locks")
    directory_chain(lock_dir, create_mode=0o700)
    info = lock_dir.lstat()
    if os.name != "nt" and (info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) & ~0o700):
        raise ValueError(f"同步锁目录须归当前用户所有，权限不宽于 0700：{lock_dir}")

    # The OS releases locks on exit. Keep the files so contenders share the inode.
    with ExitStack() as locks:
        for key in lock_keys(target, ancestors):
            lock_path = lock_dir / key
            info = checked_stat(lock_path)
            if info is not None:
                check_lock_file(lock_path, info)
            lock = locks.enter_context(lock_path.open("a+b"))
            check_lock_file(lock_path, os.fstat(lock.fileno()))
            lock.seek(0)
            acquire_lock(lock.fileno(), lock_path)
        yield


def save_original(dest: Path, saved: Path) -> None:
    saved.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(dest, saved)
    except FileExistsError:
        raise
    except OSError as error:
        if error.errno not in LINK_COPY_ERRORS:
            raise
        with dest.open("rb") as original, saved.open("xb") as copy:
            shutil.copyfileobj(original, copy)
        shutil.copystat(dest, saved)


def install_existing(staged, backup, target, dirs, files, entry, alias, conflicts):
    """Commit the entry after its assets. Restore replaced files on ordinary I/O errors."""
    created_dirs, changed = [], []
    removed = set()
    backup.mkdir()

    def remember(relative, category):
        dest = target / relative
        previous = checked_stat(dest)
        saved = None
        if previous is not None:
            saved = backup / category / relative
            save_original(dest, saved)
        changed.append((dest, saved, previous))

    def remove_conflict(relative):
        remember(relative, "conflicts")
        (target / relative).unlink()
        removed.add(relative.name)

    try:
        for relative in dirs:
            dest = target / relative
            if file_mode(dest) is None:
                dest.mkdir()
                created_dirs.append(dest)
        for relative in files:
            if relative != entry:
                remember(relative, "files")
                (staged / relative).replace(target / relative)

        # Free a case/Unicode alias before installing the entry under its new name.
        if alias is not None:
            remove_conflict(alias)

        remember(entry, "files")
        (staged / entry).replace(target / entry)
        installed = {path_identity(target / relative) for relative in files if len(relative.parts) == 1}
        for relative in conflicts:
            old = checked_stat(target / relative)
            if old is not None and (old.st_dev, old.st_ino) not in installed:
                remove_conflict(relative)
    except BaseException:
        try:
            for dest, saved, previous in reversed(changed):
                current = checked_stat(dest)
                if previous is None:
                    if current is not None:
                        dest.unlink()
                elif current is None or not os.path.samestat(current, previous):
                    assert saved is not None
                    saved.replace(dest)
            for directory in reversed(created_dirs):
                directory.rmdir()
        except BaseException as error:
            raise RecoveryError(f"回滚未完成，原文件备份见 {backup}：{error}") from error
        raise
    return [relative for relative in conflicts if relative.name in removed]


def remove_empty_parents(created: list[tuple[Path, os.stat_result]]) -> None:
    for directory, original in reversed(created):
        try:
            current = directory.lstat()
            if stat.S_ISDIR(current.st_mode) and os.path.samestat(current, original):
                directory.rmdir()
        except OSError:
            pass


def stage_path(staged: Path, relative: Path) -> Path:
    path = staged / relative
    if file_mode(path) is not None:
        raise ValueError(f"暂存路径发生大小写或 Unicode 名称冲突：{relative}")
    return path


def sync(source: Path, target: Path):
    source, target = sync_endpoint(source), sync_endpoint(target)
    check_endpoints(source, target)
    with target_lock(target):
        check_endpoints(source, target)
        fold_case = target_is_case_insensitive(target)
        dirs, files, entry = project_files(source, case_insensitive=fold_case)
        check_target(target, dirs, files, entry, case_insensitive=fold_case)
        created_parents = []
        temp = None
        keep_recovery = committed = False
        try:
            directory_chain(target.parent, create_mode=0o777, created=created_parents)
            temp = Path(tempfile.mkdtemp(prefix=".studio-sync-", dir=target.parent))
            staged = temp / "project"
            staged.mkdir()
            for relative in dirs:
                stage_path(staged, relative).mkdir()
            for relative in files:
                check_source_file(source / relative)
                staged_file = stage_path(staged, relative)
                shutil.copy2(source / relative, staged_file, follow_symlinks=False)
                file_mode(staged_file)
            directory_chain(target)
            alias, conflicts = check_target(target, dirs, files, entry, case_insensitive=fold_case)
            if file_mode(target) is None:
                staged.rename(target)
            else:
                conflicts = install_existing(staged, temp / "previous", target, dirs, files, entry, alias, conflicts)
            committed = True
        except RecoveryError:
            keep_recovery = True
            raise
        finally:
            if not keep_recovery:
                try:
                    if temp is not None:
                        shutil.rmtree(temp)
                finally:
                    if not committed:
                        remove_empty_parents(created_parents)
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

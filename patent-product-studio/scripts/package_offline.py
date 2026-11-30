"""Package a product directory only after a matching final acceptance."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile


def members(directory):
    files = []
    for parent, dirs, names in os.walk(directory, followlinks=False):
        for name in dirs + names:
            file = Path(parent) / name
            if file.is_symlink() or getattr(file, "is_junction", lambda: False)():
                raise ValueError(f"交付目录包含链接: {file}")
            if file.is_file():
                files.append(file)
    return sorted(files, key=lambda p: p.relative_to(directory).as_posix().encode("utf-16-be"))


def package(directory, review, output):
    directory = directory.resolve(strict=True)
    output = output.resolve()
    if not directory.is_dir() or output.suffix.lower() != ".zip" or output.is_relative_to(directory):
        raise ValueError("须提供交付目录和位于目录之外的新 ZIP 路径")
    record = json.loads(review.read_text(encoding="utf-8"))
    if (record.get("final") is not True or record.get("releaseStatus") != "ready" or
            record.get("deliveryStatus") != "present" or
            record.get("sourceReview") not in {"passed", "not-applicable"} or
            record.get("visualReview") != "passed"):
        raise ValueError("仅允许为最终验收状态 ready 的图解构建对外离线包")
    stamp = hashlib.sha256()
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".studio-package-") as stage:
        archive = Path(stage) / "product.zip"
        with ZipFile(archive, "w", compression=ZIP_DEFLATED) as zip_file:
            for file in members(directory):
                name = file.relative_to(directory).as_posix()
                digest = hashlib.sha256()
                with file.open("rb") as source, zip_file.open(directory.name + "/" + name, "w") as target:
                    while block := source.read(1024 * 1024):
                        digest.update(block)
                        target.write(block)
                line = json.dumps([name, digest.hexdigest()], ensure_ascii=False, separators=(",", ":"))
                stamp.update((line + "\n").encode("utf-8"))
        if stamp.hexdigest() != record.get("artifactSha256"):
            raise ValueError("图解内容或文件名发生变化，须对当前目录复验")
        with ZipFile(archive) as zip_file:
            if zip_file.testzip() is not None:
                raise ValueError("ZIP 解压校验失败")
        os.link(archive, output)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("final_report", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        print(package(args.directory, args.final_report, args.output))
    except (OSError, ValueError) as error:
        parser.exit(2, str(error) + "\n")

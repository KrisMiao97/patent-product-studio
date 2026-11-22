"""Create a WorkBuddy import archive from the maintained skill, using a new ZIP path."""
import argparse
import os
import re
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def workbuddy_entry():
    entry = (ROOT / "SKILL.md").read_text(encoding="utf-8")
    _, front, body = entry.split("---", 2)
    name = re.search(r"^name: (.+)$", front, re.M).group(1).strip()
    version = re.search(r'^\s+version: "([^"]+)"$', front, re.M).group(1)
    description = re.search(r"^description: (.+)$", front, re.M).group(1)
    info = [
        "---", "name: " + name, "display_name: 专利产品三维图解",
        "display_name_en: Patent Product Studio", "description: " + description,
        "description_zh: 根据公开专利和产品资料制作三维拆解、配件或工况对比网页，并先询问是否另行生成讲解动画。",
        "description_en: Create evidence-linked 3D teardowns and paired accessory or operating-condition comparisons.",
        'version: "' + version + '"', 'author: "专利产品三维图解"',
        'examples_zh:', '  - "根据这个型号的公开专利和说明书，做成可旋转、能拆解的网页，先问我是否另做讲解动画。"',
        'examples_en:', '  - "Use the published patent and manual to build a 3D explainer for this product."',
        "---",
    ]
    return ("\n".join(info) + body).encode("utf-8")

def build(target):
    if target.suffix.lower() != ".zip":
        raise ValueError("Choose a new .zip output path")
    if target.exists():
        raise FileExistsError(target)
    entries = {"SKILL.md": workbuddy_entry()}
    for folder in ("references", "scripts", "templates"):
        for item in sorted((ROOT / folder).rglob("*")):
            if not item.is_file() or "__pycache__" in item.parts or item.suffix == ".pyc":
                continue
            if item.resolve() == Path(__file__).resolve():
                continue
            relative = item.relative_to(ROOT / folder)
            key = folder + "/" + "--".join(relative.parts)
            if key in entries:
                raise ValueError(f"Resource name collision: {key}")
            entries[key] = item.read_bytes()
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".studio-zip-") as tmp:
        out = Path(tmp) / "package.zip"
        with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, data in entries.items():
                info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                archive.writestr(info, data)
        with zipfile.ZipFile(out) as archive:
            if archive.testzip() or set(archive.namelist()) != set(entries):
                raise ValueError("ZIP validation failed")
        os.link(out, target)
    print(target)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output.resolve())

"""Materialize an offline study in a new directory. Requires Python 3.9+."""
import argparse
import json
import re
import shutil
import sys
import tempfile
import unicodedata
from pathlib import Path
from typing import Optional
from urllib.parse import quote

ASSETS = Path(__file__).resolve().parents[1] / "templates"
COMPARISON_EXAMPLES = ("compare", "aeropress-compare")
EXAMPLES = ("starter", "aeropress", *COMPARISON_EXAMPLES)
PAIRED_SHARED = ("lib", "evidence.js", "inspection.js", "parts-lib.js", "pins.js", "audit.js")

def product_stem(label: str) -> str:
    label = unicodedata.normalize("NFC", label)
    label = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "-", label).strip(" .-")
    # Leave room for the role and extension on filesystems with 255-byte names.
    label = label.encode("utf-8")[:180].decode("utf-8", errors="ignore").rstrip(" .-")
    if not label:
        raise ValueError("请提供可辨认的产品名称（--product）。")
    if re.match(r"^(CON|PRN|AUX|NUL|(?:COM|LPT)[1-9¹²³])\.", label, re.I):
        label = "_" + label
    return label


def name_pages(directory: Path, stem: str, paired: bool, keep_index: bool = False) -> str:
    role = "三维对比图解" if paired else "三维图解"
    entry = "index.html" if keep_index else f"{stem}-{role}.html"
    main = directory / "index.html"
    evidence = directory / "evidence.html"
    if evidence.exists():
        evidence_name = f"{stem}-图解依据.html"
        for page, old, new in ((main, evidence.name, evidence_name), (evidence, main.name, entry)):
            html = page.read_text(encoding="utf-8")
            link = f'href="{old}"'
            if html.count(link) != 1:
                raise ValueError(f"模板中的页面链接需要核对：{page.name} → {old}")
            page.write_text(html.replace(link, f'href="{quote(new)}"'), encoding="utf-8")
        evidence.rename(directory / evidence_name)
    if not keep_index:
        main.rename(directory / entry)
    return entry


def create(target: Path, example: str, product: Optional[str] = None, keep_index: bool = False) -> None:
    target = target.resolve()
    if target.exists():
        raise FileExistsError(f"Choose a new output directory: {target}")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".studio-setup-", dir=target.parent) as tmp:
        assembled = Path(tmp) / "project"
        paired = example in COMPARISON_EXAMPLES
        label = product
        if label is None:
            label = re.sub(r"[-_ ]*三维(?:对比)?图解$", "", target.name) or target.name
        stem = product_stem(label)
        groups = ("shared", "comparison-ui", example) if paired else ("shared", example)
        if (ASSETS / "shared").is_dir():
            if paired:
                shutil.copytree(ASSETS / "shared" / "lib", assembled / "lib")
                for name in PAIRED_SHARED[1:]:
                    shutil.copy2(ASSETS / "shared" / name, assembled / name)
            else:
                shutil.copytree(ASSETS / "shared", assembled)
            for group in groups[1:]:
                shutil.copytree(ASSETS / group, assembled, dirs_exist_ok=True,
                                ignore=shutil.ignore_patterns("*.mp4"))
        else:
            # A WorkBuddy upload stores templates one level deep.
            for group in groups:
                inputs = list(ASSETS.glob(group + "--*"))
                if not inputs:
                    raise FileNotFoundError(f"Missing template group: {group}")
                for item in inputs:
                    if item.suffix.lower() == ".mp4":
                        continue
                    parts = item.name.split("--")[1:]
                    if paired and group == "shared" and parts[0] not in PAIRED_SHARED:
                        continue
                    if any(part in {"", ".", ".."} for part in parts):
                        raise ValueError(f"Invalid template name: {item.name}")
                    dest = assembled.joinpath(*parts)
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(item, dest)
        # Only a completed full-length export may add an entry to this project index.
        (assembled / "films.js").write_text("window.productFilms = Object.create(null);\n", encoding="utf-8")
        entry = name_pages(assembled, stem, paired, keep_index)
        if keep_index:
            draft = {"schema": 1, "entry": entry, "productName": stem, "evidence": []}
            with (assembled / "delivery.json").open("x", encoding="utf-8") as record:
                json.dump(draft, record, ensure_ascii=False, indent=2)
                record.write("\n")
        if target.exists():
            raise FileExistsError(f"Output appeared during setup: {target}")
        assembled.rename(target)
    print(target / entry)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--product", help="用于交付文件名的产品名称和已确认型号，默认取输出目录名")
    parser.add_argument("--example", choices=EXAMPLES, default="starter")
    parser.add_argument("--keep-index", action="store_true", help="保留 index.html 为主入口")
    args = parser.parse_args()
    try:
        create(args.output, args.example, args.product, args.keep_index)
    except (OSError, ValueError) as error:
        sys.exit(str(error))

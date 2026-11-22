"""Materialize an offline study in a new directory. Requires Python 3.9+."""
import argparse
import shutil
import sys
import tempfile
from pathlib import Path

ASSETS = Path(__file__).resolve().parents[1] / "templates"
COMPARISON_EXAMPLES = ("compare", "aeropress-compare")
EXAMPLES = ("starter", "aeropress", *COMPARISON_EXAMPLES)

def create(target: Path, example: str) -> None:
    target = target.resolve()
    if target.exists():
        raise FileExistsError(f"Choose a new output directory: {target}")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".studio-setup-", dir=target.parent) as tmp:
        assembled = Path(tmp) / "project"
        paired = example in COMPARISON_EXAMPLES
        groups = ("shared", "comparison-ui", example) if paired else ("shared", example)
        if (ASSETS / "shared").is_dir():
            if paired:
                shutil.copytree(ASSETS / "shared" / "lib", assembled / "lib")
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
                    if paired and group == "shared" and parts[0] != "lib":
                        continue
                    if any(part in {"", ".", ".."} for part in parts):
                        raise ValueError(f"Invalid template name: {item.name}")
                    dest = assembled.joinpath(*parts)
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(item, dest)
        # Only a completed full-length export may add an entry to this project index.
        (assembled / "films.js").write_text("window.productFilms = Object.create(null);\n", encoding="utf-8")
        if example == "aeropress":
            page = assembled / "index.html"
            html = page.read_text(encoding="utf-8")
            adapter = '<script src="film-api.js"></script>'
            page.write_text(html.replace("</body>", adapter + "</body>"), encoding="utf-8")
        if target.exists():
            raise FileExistsError(f"Output appeared during setup: {target}")
        assembled.rename(target)
    print(target / "index.html")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--example", choices=EXAMPLES, default="starter")
    args = parser.parse_args()
    try:
        create(args.output, args.example)
    except OSError as error:
        sys.exit(str(error))

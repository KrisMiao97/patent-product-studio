"""Check changed Python files for hard errors and lint changed lines."""

import json
import os
import re
import subprocess
import sys

HUNK = re.compile(rb"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", re.MULTILINE)
FILE_MODES = {"100644", "100755"}


def resolve(*args):
    result = subprocess.run(["git", *args], capture_output=True, text=True, check=False)
    return result.stdout.strip() if result.returncode == 0 else ""


def commit(revision):
    return resolve("rev-parse", "--verify", "--quiet", "--end-of-options", f"{revision}^{{commit}}")


def changed_lines(base, head):
    raw = subprocess.check_output(["git", "diff", "--raw", "-z", "--no-abbrev", "-M",
                                   "--diff-filter=AMRT", base, head, "--"])
    entries = iter(raw.split(b"\0")[:-1])
    for metadata in entries:
        old_mode, new_mode, old_blob, new_blob, status = metadata[1:].decode("ascii").split()
        source = next(entries)
        target = next(entries) if status.startswith("R") else source
        if new_mode not in FILE_MODES or not target.endswith(b".py"):
            continue
        path = os.fsdecode(target)
        if not source.endswith(b".py"):
            yield path, None  # Every line enters Python lint scope after the rename.
            continue
        comparison = (old_blob, new_blob) if old_mode in FILE_MODES else (base, head, "--", path)
        patch = subprocess.check_output(["git", "--literal-pathspecs", "diff", "-U0", "--inter-hunk-context=0",
                                         "--no-ext-diff", "-M", "--no-color", "--no-textconv", "--text", *comparison])
        lines = set()
        for start, size in HUNK.findall(patch):
            first = int(start)
            lines.update(range(first, first + int(size or b"1")))
        yield path, lines


def diagnostics(path, lines, *options):
    result = subprocess.run(["ruff", "check", "--no-cache", "--output-format", "json", *options, "--", path],
                            stdout=subprocess.PIPE, check=False)
    if result.returncode not in (0, 1):
        sys.exit(f"Ruff could not check {path!r} (exit {result.returncode}).")
    for item in json.loads(result.stdout):
        location = item["location"]
        row, end = location["row"], item["end_location"]["row"]
        if lines is None or not lines.isdisjoint(range(row, end + 1)):
            yield f"{path!r}:{row}:{location['column']}: {item['code']} {item['message']}"


def main():
    base_ref, head_ref = sys.argv[1:]
    head = commit(head_ref) or sys.exit("The Ruff comparison head is unavailable.")
    if os.environ.get("GITHUB_EVENT_NAME") == "push" and base_ref == "0" * 40:
        main_ref = commit("refs/remotes/origin/main") or commit("refs/heads/main")
        base_ref = resolve("merge-base", main_ref, head) if main_ref else ""
        if not base_ref:
            sys.exit("Cannot determine the new branch base from origin/main or local main.")
    base = commit(base_ref) or sys.exit(f"The Ruff comparison base commit is unavailable: {base_ref!r}")

    failed = False
    for path, lines in changed_lines(base, head):
        messages = set(diagnostics(path, None, "--target-version", "py39", "--select", "E9,F63,F7,F82"))
        if lines is None or lines:
            messages.update(diagnostics(path, lines, "--target-version", "py39",
                                        "--extend-select", "I001", "--ignore", "FA100"))
        for message in sorted(messages):
            print(message)
        failed |= bool(messages)
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())

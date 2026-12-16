"""Check Ruff diagnostics whose reported lines changed between two commits."""

import json
import os
import re
import subprocess
import sys

HUNK = re.compile(rb"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", re.MULTILINE)
FILE_MODES = {"100644", "100755"}


def git(*args):
    return subprocess.check_output(["git", *args])


def commit(revision):
    result = subprocess.run(
        ["git", "rev-parse", "--verify", "--quiet", "--end-of-options", f"{revision}^{{commit}}"],
        stdout=subprocess.PIPE,
        check=False,
    )
    return result.stdout.decode("ascii").strip()


def changed_lines(base, head):
    raw = git("diff", "--raw", "-z", "--no-abbrev", "--find-renames", "--diff-filter=AMRT", base, head, "--")
    entries = iter(raw.split(b"\0")[:-1])
    for metadata in entries:
        old_mode, new_mode, old_blob, new_blob, status = metadata[1:].decode("ascii").split()
        name = next(entries)
        if status.startswith("R"):
            name = next(entries)
        if not name.endswith(b".py") or new_mode not in FILE_MODES:
            continue
        path = os.fsdecode(name)
        # Blob comparisons preserve line numbers across renames.
        comparison = (old_blob, new_blob) if old_mode in FILE_MODES else (base, head, "--", path)
        patch = git("--literal-pathspecs", "diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv",
                    "--text", *comparison)
        lines = set()
        for start, size in HUNK.findall(patch):
            first = int(start)
            lines.update(range(first, first + int(size or b"1")))
        if lines:
            yield path, lines


def main():
    base_ref, head_ref = sys.argv[1:]
    head = commit(head_ref)
    if not head:
        sys.exit("The Ruff comparison head is unavailable.")
    is_pr = os.environ.get("GITHUB_EVENT_NAME") == "pull_request"
    # The merge commit's first parent is the base when the event omits its SHA.
    base = commit(f"{head}^1" if is_pr and not base_ref else base_ref)
    if not base:
        if is_pr:
            sys.exit("The pull request base commit is unavailable.")
        print("Push base unavailable. Checking the latest commit only.", flush=True)
        base = commit(f"{head}^1") or git("hash-object", "-t", "tree", os.devnull).decode("ascii").strip()

    failed = False
    for path, lines in changed_lines(base, head):
        result = subprocess.run(["ruff", "check", "--no-cache", "--output-format", "json", "--", path],
                                stdout=subprocess.PIPE, check=False)
        if result.returncode not in (0, 1):
            sys.exit(f"Ruff could not check {path!r} (exit {result.returncode}).")
        for diagnostic in json.loads(result.stdout):
            location = diagnostic["location"]
            row = location["row"]
            if row in lines:
                print(f"{path!r}:{row}:{location['column']}: {diagnostic['code']} {diagnostic['message']}")
                failed = True
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())

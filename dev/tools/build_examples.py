#!/usr/bin/env python3
"""Build the viewable example pages dev/samples/example-<name>.html from dev/examples/example-<name>.json.

The JSON lives in dev/examples/ (not shipped with the skill); the built pages stay in dev/samples/.

The pages are generated output (shell + type plugin + laid-out data), so they go stale whenever the shell, a
plugin or an engine changes. Rebuild them after such a change:

  python dev/build_examples.py                   rebuild every example page
  python dev/build_examples.py --check [-v]      exit 2 if any page is missing or out of date (does not write)

--check also checks what an agent reading a page relies on: the reading guide on line 2 with the data block's
real line numbers, the data block in <head> with the end marker straight after it and "_readme" as its first
key, no huge (font) lines just past it, the real title, and that the guide's sed and python commands print the
model as valid JSON.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

# The signed-off pages are built with the Python minifier. With esbuild in node_modules (after `npm ci`, as CI does),
# scripts/strip_bundle.py would minify differently and every page would look stale, so pin the choice here.
os.environ["UD_NO_ESBUILD"] = "1"

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from engine_runner import run_layout  # noqa: E402
from layout_engine import assemble_page, choose_flowchart_direction, is_bpmn_input, normalize_diagram_type, read_bpmn_input  # noqa: E402


def load_source(source: Path) -> dict:
    if is_bpmn_input(source):
        return read_bpmn_input(source)
    return normalize_diagram_type(json.loads(source.read_text(encoding="utf-8")))


def build_from_data(data: dict) -> str:
    if data["diagramType"] == "flowchart" and "direction" not in data:  # as --layout does
        return assemble_page("flowchart", choose_flowchart_direction(data, 30, None)[0])
    if data["diagramType"] == "c4" and "layout" not in data:
        return assemble_page("c4", data)
    return assemble_page(data["diagramType"], run_layout(data["diagramType"], data))


def build(source: Path) -> str:
    return build_from_data(load_source(source))


def reader_problems(page: str, title: str) -> list:
    """What an agent opening the page relies on (see the reading guide in assets/shell/shell.html)."""
    problems = []
    lines = page.split(chr(10))
    if not lines[1].startswith("<!-- For agents:"):
        problems.append("the reading guide is not on line 2")
    open_tag = '<script id="diagram-data" type="application/json">'
    start, head_end = page.find(open_tag), page.find("</head>")
    if not 0 < start < head_end:
        problems.append("the data block is not in <head>")
    close = page.find("</script>", start)
    if not page[close:].startswith("</script>" + chr(10) + "  <!-- end diagram-data -->"):
        problems.append("the end marker does not follow the data block")
    # The guide's line numbers name the real block, and reading exactly that many lines gets the whole model
    first, last = page.count(chr(10), 0, start) + 1, page.count(chr(10), 0, page.find("<!-- end diagram-data -->")) + 1
    expect = f"on lines {first}-{last} of this file. Read lines 1-{last} only (offset 1, limit {last}); everything after line {last} "
    if expect not in lines[1]:
        problems.append(f"the reading guide's line numbers are wrong (expected {expect!r})")
    try:
        model = json.loads(chr(10).join(lines[first:last - 2]))
        if next(iter(model)) != "_readme":
            problems.append('"_readme" is not the first key of the model')
    except ValueError:
        problems.append(f"lines {first + 1}-{last - 2} are not the model JSON")
    # A reader that overshoots the end marker must not land on huge lines (inlined assets of tens of KB)
    long_line = next((i + 1 for i, line in enumerate(lines[last:last + 500], start=last) if len(line) > 2000), None)
    if long_line:
        problems.append(f"line {long_line} (within 500 lines after the data block) is over 2000 characters")
    escaped = html.escape(title, quote=False)
    if f"<title>{escaped}</title>" not in page or f'title="Double-click to rename diagram">{escaped}</h1>' not in page:
        problems.append(f"<title>/<h1> do not show the diagram title {title!r}")
    guide = page[: page.find("-->")]
    commands = [line.strip() for line in guide.split(chr(10)) if line.strip().startswith(("sed ", "python "))]
    with tempfile.TemporaryDirectory() as tmp:
        file = Path(tmp) / "page.html"
        file.write_text(page, encoding="utf-8")
        for command in commands:
            argv = shlex.split(command.replace(" FILE", ""))
            if argv[0] == "python":
                argv[0] = sys.executable
            elif not shutil.which(argv[0]):
                continue  # no sed on this machine
            out = subprocess.run(argv + [str(file)], capture_output=True, text=True, encoding="utf-8").stdout
            body = out.strip()
            if argv[0] == "sed":  # sed prints the tag lines too
                body = chr(10).join(body.split(chr(10))[1:-1])
            try:
                json.loads(body)
            except ValueError:
                problems.append(f"the guide's {argv[0] if argv[0] == 'sed' else 'python'} command does not print valid JSON")
    if len(commands) != 2:
        problems.append(f"expected a sed and a python command in the reading guide, found {len(commands)}")
    return problems


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    parser = argparse.ArgumentParser(description="Build dev/samples/example-*.html from the example JSON files.")
    parser.add_argument("--check", action="store_true", help="Report pages that are missing or stale; write nothing")
    parser.add_argument("-v", "--verbose", action="store_true", help="Print passing pages in --check mode")
    args = parser.parse_args()

    stale = False
    total = 0
    ok_count = 0
    examples_dir = ROOT / "dev" / "examples"
    sources = sorted([*examples_dir.glob("example-*.json"), *examples_dir.glob("example-*.bpmn")])
    for source in sources:
        target = ROOT / "dev" / "samples" / source.with_suffix(".html").name
        data = load_source(source)
        page = build_from_data(data)
        # Compare as text so a CRLF checkout does not look stale.
        current = target.read_text(encoding="utf-8") if target.exists() else None
        if args.check:
            total += 1
            ok = current == page
            meta_title = json.loads((ROOT / "assets" / "types" / data["diagramType"] / "meta.json").read_text(encoding="utf-8")).get("title", "")
            title = str(data.get("title") or meta_title)
            problems = reader_problems(page, title)
            clean = ok and not problems
            ok_count += clean
            stale |= not clean
            if not clean or args.verbose:
                print(f"[{'PASS' if clean else 'STALE' if not ok else 'FAIL'}] {target.relative_to(ROOT)}")
                for problem in problems:
                    print(f"  - {problem}")
        else:
            target.write_text(page, encoding="utf-8", newline="\n")
            print(f"[OK] {target.relative_to(ROOT)} ({len(page) // 1024} KB)")
    if args.check:
        print(f"{ok_count}/{total} example pages up to date" + (f" ({total - ok_count} failed)" if stale else ""))
    return 2 if stale else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        sys.exit(1)

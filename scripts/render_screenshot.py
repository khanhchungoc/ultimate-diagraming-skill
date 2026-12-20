#!/usr/bin/env python3
"""Headless Chromium/Edge renderer and layout checker for interactive HTML flowcharts.

1. Opens the page in report mode and measures it (edge-label overlaps, rendered text
   size at the "Fit" zoom, natural diagram size).
2. Captures a clean PNG: editing controls hidden, cropped to the diagram, 1.5x by default.

Exit codes: 0 ok, 1 render failure. Edge-label overlaps and text below --min-text-px are layout findings: they
print as "[INFO] Layout: ..." (to report, not to fix in the JSON) and never fail the run. Truncated labels are data
problems and print as [WARN].
Zero external dependencies (standard library Python 3 + system Chrome/Edge).
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import functools
import http.server
import json
import math
import os
import re
import shutil
import struct
import sys
import threading
import time
import urllib.parse
import uuid
from pathlib import Path

sys.dont_write_bytecode = True  # leave no __pycache__ in the installed skill


# Chrome/Chromium first: Edge's launcher can return before the screenshot is
# written, so it is only a fallback (the wait loop below still handles it).
BROWSER_NAMES = (
    "chrome",
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
    "msedge",
    "microsoft-edge",
)

LAYOUT_NOTE = "report it; do not change the JSON for it"

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def find_browser() -> Path:
    for name in BROWSER_NAMES:
        executable = shutil.which(name)
        if executable:
            return Path(executable)

    locations = []
    bases = [
        os.environ.get("ProgramFiles"),
        os.environ.get("ProgramFiles(x86)"),
        os.environ.get("LOCALAPPDATA"),
    ]
    for base in bases:
        if base:
            locations.append(Path(base) / "Google/Chrome/Application/chrome.exe")
    for base in bases:
        if base:
            locations.append(Path(base) / "Microsoft/Edge/Application/msedge.exe")
    locations.extend((
        Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
        Path("/Applications/Chromium.app/Contents/MacOS/Chromium"),
        Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
        Path("/usr/bin/google-chrome"),
        Path("/usr/bin/chromium"),
        Path("/usr/bin/microsoft-edge"),
        Path("/snap/bin/chromium"),
    ))
    for location in locations:
        if location.is_file():
            return location
    raise FileNotFoundError(
        "No Chromium or Edge browser executable found. Install Chrome/Edge or pass --browser PATH."
    )


def parse_viewport(value: str) -> tuple[int, int]:
    presets = {
        "desktop": (1440, 900),
        "wide": (1920, 1080),
        "compact": (1280, 800),
    }
    v = value.strip().lower()
    if v in presets:
        return presets[v]
    if "x" in v:
        parts = v.split("x")
        if len(parts) == 2 and all(p.isdigit() and int(p) > 0 for p in parts):
            return int(parts[0]), int(parts[1])
    raise ValueError("Invalid viewport. Use 'desktop', 'wide', 'compact', or WIDTHxHEIGHT (e.g. 1440x900).")


def _ensure_utf8_output() -> None:
    """Avoid UnicodeEncodeError on Windows consoles that default to cp1252."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass


def open_page(call, uri: str, width: int, height: int, scale: float, timeout: int) -> None:
    """Navigate a DevTools session (measure_font.chrome_session) to `uri` at a window size and wait for it to load.
    A one-shot `--dump-dom` or `--screenshot` run never exits in some sandboxes, DevTools does not."""
    call("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": scale, "mobile": False})
    call("Page.enable")
    start = len(call.events)  # reuse on the same session must ignore prior Page.loadEventFired events
    call("Page.navigate", {"url": uri})
    call.settimeout(timeout)
    deadline = time.monotonic() + timeout
    # A stalled third-party stylesheet (the Google Fonts link, offline) must not hold the report back: go on after half the time.
    while time.monotonic() < deadline - timeout / 2 and not any(m == "Page.loadEventFired" for m, _ in call.events[start:]):
        call("Runtime.evaluate", {"expression": "1"})
        time.sleep(0.1)


def page_value(call, expression: str, await_promise: bool = False):
    res = call("Runtime.evaluate", {"expression": expression, "returnByValue": True, "awaitPromise": await_promise})
    if "exceptionDetails" in res:
        raise RuntimeError(res["exceptionDetails"].get("exception", {}).get("description", "script error in the page"))
    return res["result"].get("value")


def axe_path() -> Path | None:
    """axe-core is a dev dependency (npm install in the repo); an installed skill has none, so the step is skipped."""
    p = Path(__file__).resolve().parent.parent / "node_modules" / "axe-core" / "axe.min.js"
    return p if p.is_file() else None


def run_axe(call, axe: Path) -> dict:
    """Violations axe-core finds on the open page, in light and then dark mode: {mode: [(id, impact, nodes, first target)]}."""
    page_value(call, axe.read_text(encoding="utf-8"))
    out = {}
    for mode in ("light", "dark"):
        page_value(call, f"document.documentElement.setAttribute('data-theme', '{mode}')")
        found = page_value(call, "axe.run(document, {resultTypes: ['violations'], runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']}).then(r => r.violations.map(v => "
                                 "[v.id, v.impact, v.nodes.length, (v.nodes[0].target || []).join(' ')]))", True)
        out[mode] = found
    return out


def _collect_layout_report(call, uri: str, width: int, height: int, timeout: int, min_px: float,
                           with_axe: bool = False, emit=print):
    try:
        open_page(call, f"{uri}?report&present&minpx={min_px}", width, height, 1, timeout)
        deadline = time.monotonic() + timeout / 2
        text = None
        while text is None and time.monotonic() < deadline:
            text = page_value(call, "(document.getElementById('render-report') || {}).textContent || null")
            time.sleep(0.1)
        axe = axe_path() if with_axe and text else None
        try:
            return json.loads(text) if text else None, (run_axe(call, axe) if axe else None)
        except RuntimeError as exc:  # axe failing must not lose the layout report
            emit(f"[WARN] axe-core step failed: {exc}")
            return json.loads(text), None
    except (RuntimeError, ConnectionError, OSError, json.JSONDecodeError):
        return None, None


def collect_layout_report(browser: Path, uri: str, width: int, height: int, timeout: int, min_px: float, with_axe: bool = False):
    """Open the page in report mode and read the layout report it publishes into the DOM (and, when asked, run axe).
    Returns (report or None, axe result or None)."""
    from measure_font import chrome_session  # not at the top: measure_font imports find_browser from here
    try:
        with chrome_session(str(browser), timeout, (f"--window-size={width},{height}", "--hide-scrollbars")) as call:
            return _collect_layout_report(call, uri, width, height, timeout, min_px, with_axe)
    except (RuntimeError, ConnectionError, OSError):
        return None, None


def _is_split_artifact(input_path: Path) -> bool:
    """Return True when the input HTML has no inline diagram-data and loads app.js or a sibling diagram.json."""
    text = input_path.read_text(encoding="utf-8", errors="replace")
    return '<script id="diagram-data"' not in text and (
        '<script src="app.js">' in text or input_path.with_name("diagram.json").is_file()
    )


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    """Serve split artifact assets quietly with reliable MIME types on Windows."""
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html",
        ".js": "text/javascript",
        ".css": "text/css",
        ".json": "application/json",
    }

    def log_message(self, format: str, *args) -> None:
        pass


class _QuietHTTPServer(http.server.ThreadingHTTPServer):
    def handle_error(self, request, client_address) -> None:
        if isinstance(sys.exc_info()[1], (ConnectionResetError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


@contextlib.contextmanager
def _serve_dir(directory: Path):
    """Serve `directory` over a loopback HTTP server in a daemon thread until the context exits."""
    handler = functools.partial(_QuietHandler, directory=str(directory))
    server = _QuietHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()


def _take_screenshot(call, uri: str, width: int, height: int, scale: float,
                     output_path: Path, timeout: int, wait_ready: bool = False) -> None:
    open_page(call, uri, width, height, scale, timeout)
    # Wait for shell.js's post-rAF / font-ready pass (diagramSettled === '1'); older templates only set
    # diagramReady === '1' (or neither), so cap waiting at 0.5s total or 0.5s after diagramReady appears.
    now = time.monotonic()
    deadline = now + (3.0 if wait_ready else 0.5)
    settled_cap: float | None = None
    while now < deadline:
        state = page_value(
            call,
            "(d => d ? (d.dataset.diagramSettled === '1' ? 2 : d.dataset.diagramReady === '1' ? 1 : 0) : 0)(document.documentElement)",
        )
        if state == 2:
            break
        if state == 1 and settled_cap is None:
            settled_cap = now + 0.5
            if settled_cap < deadline:
                deadline = settled_cap
        time.sleep(0.02)
        now = time.monotonic()
    raw = base64.b64decode(call("Page.captureScreenshot", {"format": "png"})["data"])
    if len(raw) < 24 or raw[:8] != PNG_SIGNATURE:
        raise RuntimeError("Rendered output is not a valid PNG file.")
    temp_out = output_path.with_name(f"{output_path.name}.{uuid.uuid4().hex}.png")
    try:
        temp_out.write_bytes(raw)
        os.replace(temp_out, output_path)
    finally:
        temp_out.unlink(missing_ok=True)


def take_screenshot(browser: Path, uri: str, width: int, height: int, scale: float,
                    output_path: Path, timeout: int, wait_ready: bool = False) -> None:
    from measure_font import chrome_session
    with chrome_session(str(browser), timeout, (f"--window-size={width},{height}", "--hide-scrollbars")) as call:
        _take_screenshot(call, uri, width, height, scale, output_path, timeout, wait_ready)


def _shot_params(report, width: int, height: int, max_width: int, full_window: bool) -> tuple[int, int, str, bool]:
    if report and report.get("natural") and report["natural"].get("w") and not full_window:
        nat = report["natural"]
        crop_w = min(int(nat["w"]), max_width)
        crop_h = math.ceil(nat["h"] * crop_w / nat["w"])
        # In screenshot mode the page viewport equals the window, so no offset is needed.
        return crop_w, crop_h, f"?capture&w={crop_w}", True
    return width, height, "?present", False


def png_size(path: Path) -> tuple[int, int]:
    with path.open("rb") as fh:
        head = fh.read(24)
    return struct.unpack(">II", head[16:24])


def render_and_report(
    input_path: Path | str,
    output_path: Path | str | None = None,
    browser: Path | str | None = None,
    *,
    viewport: str = "wide",
    timeout: int = 20,
    scale: float = 1.5,
    max_width: int = 1600,
    min_text_px: float = 11.0,
    full_window: bool = False,
    no_report: bool = False,
) -> tuple[int, bool]:
    """Render `input_path` to PNG at `output_path`, print layout/axe findings, and return (exit_code, clean)."""
    clean = True

    def emit(line: str) -> None:
        nonlocal clean
        if "[WARN]" in line or "[ERROR]" in line:
            clean = False
        print(line)

    try:
        resolved_in = Path(input_path).resolve()
        if not resolved_in.is_file():
            raise FileNotFoundError(f"Input HTML file does not exist: {resolved_in}")

        resolved_out = Path(output_path).resolve() if output_path else resolved_in.with_suffix(".png")
        width, height = parse_viewport(viewport)
        browser_path = Path(browser).resolve() if browser else find_browser()
        is_split = _is_split_artifact(resolved_in)

        resolved_out.parent.mkdir(parents=True, exist_ok=True)

        from measure_font import chrome_session

        ctx = _serve_dir(resolved_in.parent) if is_split else contextlib.nullcontext()
        with ctx as base_url:
            uri = f"{base_url}/{urllib.parse.quote(resolved_in.name)}" if is_split else resolved_in.as_uri()
            report, axe = None, None
            if no_report:
                shot_w, shot_h, query, cropped = _shot_params(None, width, height, max_width, full_window)
                take_screenshot(browser_path, uri + query, shot_w, shot_h, scale, resolved_out, timeout, wait_ready=is_split)
            else:
                for attempt in range(2):  # the first browser launch occasionally returns no DOM
                    try:
                        with chrome_session(str(browser_path), timeout, (f"--window-size={width},{height}", "--hide-scrollbars")) as call:
                            report, axe = _collect_layout_report(call, uri, width, height, timeout, min_text_px, True, emit=emit)
                            if report is None and attempt == 0:
                                continue
                            shot_w, shot_h, query, cropped = _shot_params(report, width, height, max_width, full_window)
                            _take_screenshot(call, uri + query, shot_w, shot_h, scale, resolved_out, timeout, wait_ready=is_split)
                            break
                    except (RuntimeError, ConnectionError, OSError):
                        if attempt == 1:
                            raise
        px_w, px_h = png_size(resolved_out)
        mode = "cropped to diagram" if cropped else "full window"
        emit(f"[OK] Rendered screenshot ({px_w}x{px_h}px, {scale:g}x, {mode}): {resolved_out}")

        if no_report:
            return 0, clean
        if report is None:
            emit("[INFO] Layout: report unavailable (older template, or this browser returned no DOM), "
                 "so label overlaps were not checked (report it; do not change the JSON for it).")
            return 0, clean

        for mode, found in (axe or {}).items():
            for rule, impact, count, target in found:
                emit(f"[INFO] Layout: axe ({mode} mode): {rule} ({impact}), {count} element{'s' if count != 1 else ''}, first {target} ({LAYOUT_NOTE})")
            if not found:
                emit(f"[PASS] axe ({mode} mode): no violations.")
        for msg in report.get("warnings", []):
            # Truncated text the reader can still hover to read is layout; anything else is data to shorten
            emit(f"[INFO] Layout: {msg} ({LAYOUT_NOTE})" if "shows on hover" in msg else f"[WARN] {msg}")
        for msg in report["errors"]:
            emit(f"[INFO] Layout: {msg.rstrip('.')} ({LAYOUT_NOTE})")
        # Small text at the fit zoom: only worth reporting on a diagram meant for one screen (12 nodes or fewer);
        # a larger one is read with pan and zoom
        if report.get("nodeCount", 0) <= 12:
            for msg in report.get("legibility", []):
                emit(f"[INFO] Layout: {msg.rstrip('.')} ({LAYOUT_NOTE})")
        if not report["errors"]:
            emit("[PASS] No edge-label overlaps detected.")
        return 0, clean
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1, False


def main() -> int:
    _ensure_utf8_output()
    parser = argparse.ArgumentParser(description="Render an HTML flowchart to PNG and check its layout.")
    parser.add_argument("--input", "-i", required=True, help="Input HTML flowchart file")
    parser.add_argument("--output", "-o", help="Output PNG path (defaults to <input>.png)")
    parser.add_argument("--viewport", default="wide",
                        help="Screen size the diagram is judged at: wide (1920x1080), desktop (1440x900), compact, or WIDTHxHEIGHT (default: wide)")
    parser.add_argument("--timeout", type=int, default=20, help="Render timeout in seconds")
    parser.add_argument("--browser", help="Explicit path to Chrome/Edge executable")
    parser.add_argument("--scale", type=float, default=1.5, help="Screenshot device scale factor (default: 1.5)")
    parser.add_argument("--max-width", type=int, default=1600,
                        help="Widest the cropped screenshot is laid out, in CSS px (default: 1600)")
    parser.add_argument("--min-text-px", type=float, default=11.0,
                        help="Report (an [INFO] Layout line) text that renders smaller than this at Fit zoom (default: 11)")
    parser.add_argument("--full-window", action="store_true",
                        help="Screenshot the whole viewport instead of cropping to the diagram")
    parser.add_argument("--no-report", action="store_true",
                        help="Skip the layout report (label overlaps, text size); screenshot only")
    args = parser.parse_args()
    code, _ = render_and_report(
        args.input,
        args.output,
        args.browser,
        viewport=args.viewport,
        timeout=args.timeout,
        scale=args.scale,
        max_width=args.max_width,
        min_text_px=args.min_text_px,
        full_window=args.full_window,
        no_report=args.no_report,
    )
    return code


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        sys.exit(1)
    finally:
        shutil.rmtree(Path(__file__).resolve().parent / "__pycache__", ignore_errors=True)

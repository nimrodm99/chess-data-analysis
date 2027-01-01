"""Renders docs/dashboard/icons/icon.svg into crisp PNG PWA icons using headless Edge/Chrome."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = REPO_ROOT / "docs" / "dashboard" / "icons"
SVG_PATH = ICONS_DIR / "icon.svg"


def find_browser() -> str:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for path in candidates:
        if os.path.exists(path):
            return path
    for name in ("msedge", "google-chrome", "chromium", "chrome"):
        found = shutil.which(name)
        if found:
            return found
    raise FileNotFoundError("Could not locate headless Edge or Chrome executable.")


def render_icon(browser: str, svg_text: str, out_path: Path, size: int) -> None:
    tmp_html = ICONS_DIR / f"_tmp_icon_{size}.html"
    tmp_html.write_text(
        f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * {{ margin: 0; padding: 0; box-sizing: border-box; }}
    html, body {{ width: {size}px; height: {size}px; overflow: hidden; background: #0b0c0f; }}
    svg {{ width: {size}px; height: {size}px; display: block; }}
  </style>
</head>
<body>{svg_text}</body>
</html>""",
        encoding="utf-8",
    )
    try:
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--hide-scrollbars",
            f"--window-size={size},{size}",
            f"--screenshot={out_path}",
            tmp_html.resolve().as_uri(),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=30, check=False)
        if not out_path.exists() or out_path.stat().st_size == 0:
            raise RuntimeError(f"Failed to render {out_path} (rc={res.returncode}): {res.stderr[-300:]}")
        print(f"[icons] Saved {out_path.name} ({size}x{size}, {out_path.stat().st_size} bytes)")
    finally:
        tmp_html.unlink(missing_ok=True)


def main() -> int:
    browser = find_browser()
    svg_text = SVG_PATH.read_text(encoding="utf-8")
    for filename, size in (
        ("icon-192.png", 192),
        ("icon-512.png", 512),
        ("apple-touch-icon.png", 180),
    ):
        render_icon(browser, svg_text, ICONS_DIR / filename, size)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

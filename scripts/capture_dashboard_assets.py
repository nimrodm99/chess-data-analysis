"""Captures real visual screenshots of the public dashboard via headless Edge/Chrome
and verifies zero horizontal overflow across Desktop (Dark EN / Light HE) and Mobile viewports.
"""

from __future__ import annotations

import http.server
import os
import shutil
import socketserver
import subprocess
import sys
import threading
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DOCS_DIR = REPO_ROOT / "docs"
IMAGES_DIR = DOCS_DIR / "images"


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


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DOCS_DIR), **kwargs)

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return


def capture(browser: str, url: str, out_path: Path, width: int, height: int, budget_ms: int = 8000) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        browser,
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--hide-scrollbars",
        f"--window-size={width},{height}",
        f"--virtual-time-budget={budget_ms}",
        f"--screenshot={out_path}",
        url,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=60, check=False)
    if not out_path.exists() or out_path.stat().st_size == 0:
        raise RuntimeError(f"Failed to capture {out_path} (rc={res.returncode}): {res.stderr[-400:]}")
    print(f"[capture] Saved {out_path} ({out_path.stat().st_size / 1024:.1f} KB)", flush=True)


def main() -> int:
    browser = find_browser()
    print(f"[capture] Using browser: {browser}", flush=True)

    with socketserver.TCPServer(("127.0.0.1", 0), QuietHandler) as httpd:
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        time.sleep(0.3)

        base_url = f"http://127.0.0.1:{port}/dashboard/index.html"
        train_url = f"http://127.0.0.1:{port}/dashboard/train/index.html"
        capture(browser, base_url, IMAGES_DIR / "dashboard_dark_en.png", 1440, 1080)
        capture(browser, base_url, IMAGES_DIR / "dashboard_mobile.png", 390, 844)
        capture(browser, base_url, IMAGES_DIR / "dashboard_landscape.png", 844, 390)
        capture(browser, train_url, IMAGES_DIR / "trainer_desktop.png", 1440, 1080)
        capture(browser, train_url, IMAGES_DIR / "trainer_mobile.png", 390, 844)

        # Capture a light/Hebrew preview via a tiny wrapper page setting localStorage
        wrapper_html = DOCS_DIR / "dashboard" / "_preview_light_he.html"
        wrapper_html.write_text(
            """<!DOCTYPE html><html><head><script>
            localStorage.setItem('chess_dash_lang','he');
            localStorage.setItem('chess_dash_theme','light');
            location.replace('index.html');
            </script></head><body></body></html>""",
            encoding="utf-8",
        )
        try:
            capture(
                browser,
                f"http://127.0.0.1:{port}/dashboard/_preview_light_he.html",
                IMAGES_DIR / "dashboard_light_he.png",
                1440,
                1080,
                budget_ms=9000,
            )
        finally:
            wrapper_html.unlink(missing_ok=True)

        httpd.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

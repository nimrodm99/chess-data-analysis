"""Downloads same-origin browser assets for the Chess Blunder Puzzles trainer tab.

GitHub Pages does not serve COOP/COEP headers (no SharedArrayBuffer) and browsers
block cross-origin Web Workers, so these lightweight single-threaded assets are
vendored directly under docs/dashboard/train/vendor/.
"""

from __future__ import annotations

from pathlib import Path

import requests

REPO_ROOT = Path(__file__).resolve().parent.parent
VENDOR_DIR = REPO_ROOT / "docs" / "dashboard" / "train" / "vendor"

ASSETS: dict[str, str] = {
    "chess.min.js": "https://cdn.jsdelivr.net/npm/chess.js@0.12.1/chess.min.js",
    "stockfish.wasm.js": "https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.wasm.js",
    "stockfish.wasm": "https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.wasm",
    "stockfish.js": "https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.js",
}

PIECE_CODES = ["wK", "wQ", "wR", "wB", "wN", "wP", "bK", "bQ", "bR", "bB", "bN", "bP"]
PIECE_BASE_URL = "https://cdn.jsdelivr.net/gh/lichess-org/lila@master/public/piece/cburnett"


def main() -> int:
    VENDOR_DIR.mkdir(parents=True, exist_ok=True)
    pieces_dir = VENDOR_DIR / "pieces"
    pieces_dir.mkdir(parents=True, exist_ok=True)
    session = requests.Session()
    session.headers.update({"User-Agent": "chess-com-data-analysis/1.0 (vendor-fetch)"})

    for filename, url in ASSETS.items():
        dest = VENDOR_DIR / filename
        resp = session.get(url, timeout=30)
        resp.raise_for_status()
        dest.write_bytes(resp.content)
        size_kb = dest.stat().st_size / 1024.0
        print(f"[vendor] Saved {filename} ({size_kb:.1f} KB) from {url}")

    for code in PIECE_CODES:
        url = f"{PIECE_BASE_URL}/{code}.svg"
        dest = pieces_dir / f"{code}.svg"
        resp = session.get(url, timeout=30)
        resp.raise_for_status()
        dest.write_bytes(resp.content)
        print(f"[vendor] Saved pieces/{code}.svg ({dest.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

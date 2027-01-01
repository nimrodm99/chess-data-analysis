"""Regression checks for the Chess Blunder Puzzles trainer tab and shared navigation."""

from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DASH_DIR = REPO_ROOT / "docs" / "dashboard"
ANALYSIS_HTML = DASH_DIR / "index.html"
TRAIN_DIR = DASH_DIR / "train"
TRAIN_HTML = TRAIN_DIR / "index.html"
VENDOR_DIR = TRAIN_DIR / "vendor"
SUPABASE_SQL = REPO_ROOT / "supabase" / "schema.sql"


def test_shared_top_navigation_links_both_tabs() -> None:
    analysis = ANALYSIS_HTML.read_text(encoding="utf-8")
    train = TRAIN_HTML.read_text(encoding="utf-8")

    assert 'class="site-nav"' in analysis
    assert 'href="train/index.html"' in analysis
    assert "Train by your mistakes" in analysis
    assert "Chess analysis" in analysis

    assert 'class="site-nav"' in train
    assert 'href="../index.html"' in train
    assert "Train by your mistakes" in train
    assert "Chess analysis" in train


def test_trainer_landmarks_disclaimer_and_no_password_input() -> None:
    html = TRAIN_HTML.read_text(encoding="utf-8")
    required_tokens = [
        'id="nicknameInput"',
        'id="monthsSelect"',
        'id="fetchBtn"',
        'id="demoBtn"',
        "MagnusCarlsen",
        'id="progressPanel"',
        'id="boardContainer"',
        'id="hintBtn"',
        'id="mistakeBtn"',
        'id="solutionBtn"',
        'id="nextBtn"',
        'id="langToggleBtn"',
        'id="explainBox"',
        'id="goalRingFg"',
        'id="badgesGrid"',
        'id="dualChartBox"',
        'id="toggleRatingLine"',
        'id="togglePuzzlesLine"',
        'id="historyBody"',
        'id="accountBtn"',
        "Not affiliated with Chess.com",
        "Correlation does not imply causation",
    ]
    for token in required_tokens:
        assert token in html, f"Missing required trainer landmark: {token}"

    # Rule: Never ask for a Chess.com password
    assert 'type="password"' not in html.lower()


def test_vendored_browser_assets_present_and_non_empty() -> None:
    for fname in ("chess.min.js", "stockfish.wasm.js", "stockfish.wasm", "stockfish.js"):
        p = VENDOR_DIR / fname
        assert p.exists(), f"Missing vendored asset: {p}"
        assert p.stat().st_size > 5_000, f"Vendored asset unexpectedly small: {p} ({p.stat().st_size} bytes)"

    pieces_dir = VENDOR_DIR / "pieces"
    for code in ("wK", "wQ", "wR", "wB", "wN", "wP", "bK", "bQ", "bR", "bB", "bN", "bP"):
        svg = pieces_dir / f"{code}.svg"
        assert svg.exists(), f"Missing standard piece SVG: {svg}"
        assert svg.stat().st_size > 200, f"Piece SVG unexpectedly small: {svg}"


def test_trainer_i18n_parity_and_explainer_present() -> None:
    i18n_js = (TRAIN_DIR / "js" / "i18n.js").read_text(encoding="utf-8")
    en_block = re.search(r"\ben:\s*\{(.*?)\n\s*\},\n\s*he:", i18n_js, flags=re.DOTALL)
    he_block = re.search(r"\bhe:\s*\{(.*?)\n\s*\}\n\s*\};", i18n_js, flags=re.DOTALL)
    assert en_block is not None and he_block is not None
    en_keys = set(re.findall(r"^\s{6}([a-zA-Z0-9_]+)\s*:", en_block.group(1), flags=re.MULTILINE))
    he_keys = set(re.findall(r"^\s{6}([a-zA-Z0-9_]+)\s*:", he_block.group(1), flags=re.MULTILINE))
    assert len(en_keys) >= 70
    assert en_keys == he_keys, f"Trainer I18N mismatch: EN-only={en_keys - he_keys}, HE-only={he_keys - en_keys}"

    explainer_js = (TRAIN_DIR / "js" / "explainer.js").read_text(encoding="utf-8")
    assert "explainMistake" in explainer_js and "explainBest" in explainer_js
    assert "מזלג" in explainer_js and "ללא הגנה" in explainer_js
    # Mistake explanation must never spoil the solution move
    mistake_fn = re.search(r"function explainMistake\(.*?\n  function explainBest", explainer_js, flags=re.DOTALL)
    assert mistake_fn is not None
    assert "${bestSan}" not in mistake_fn.group(0), "explainMistake must not reveal bestSan!"

    # Canonical unique puzzle key & non-repetition
    storage_js = (TRAIN_DIR / "js" / "storage.js").read_text(encoding="utf-8")
    assert "computePuzzleKey" in storage_js
    assert "solvedPuzzleKeys" in storage_js
    assert "promptAllCaughtUp" in i18n_js


def test_pwa_install_assets_and_buttons() -> None:
    for rel in (
        "manifest.webmanifest",
        "sw.js",
        "pwa-install.js",
        "icons/icon.svg",
        "icons/icon-192.png",
        "icons/icon-512.png",
        "icons/apple-touch-icon.png",
    ):
        p = DASH_DIR / rel
        assert p.exists(), f"Missing PWA asset: {p}"
        assert p.stat().st_size > 200, f"PWA asset unexpectedly small: {p}"

    for html_path in (ANALYSIS_HTML, TRAIN_HTML):
        text = html_path.read_text(encoding="utf-8")
        assert 'id="installAppBtn"' in text, f"Missing installAppBtn in {html_path}"
        assert 'id="installHint"' in text, f"Missing installHint in {html_path}"


def test_supabase_schema_enforces_rls_on_all_tables() -> None:
    assert SUPABASE_SQL.exists(), "Missing supabase/schema.sql"
    sql = SUPABASE_SQL.read_text(encoding="utf-8").lower()
    for table in ("trainer_profiles", "trainer_puzzles", "trainer_daily_snapshots", "trainer_badges"):
        assert f"create table if not exists public.{table}" in sql
        assert f"alter table public.{table} enable row level security;" in sql
        assert f'create policy "{table}_own"' in sql
    assert sql.count("auth.uid() = user_id") >= 8


def test_no_secrets_or_local_paths_in_trainer_or_supabase() -> None:
    patterns = [
        re.compile(r"dapi[a-f0-9]{20,}", re.IGNORECASE),
        re.compile(r"service_role", re.IGNORECASE),
        re.compile(r"ghp_[A-Za-z0-9]{20,}"),
        re.compile(r"C:\\Users\\", re.IGNORECASE),
    ]
    for folder in (TRAIN_DIR, REPO_ROOT / "supabase"):
        for path in folder.rglob("*"):
            if not path.is_file() or "vendor" in path.parts or path.suffix.lower() in (".wasm", ".png", ".jpg"):
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            for pat in patterns:
                if pat.pattern == "service_role" and path.suffix in (".sql", ".js") and "never" in text.lower():
                    continue
                assert not pat.search(text), f"Forbidden pattern {pat.pattern} found in {path}"

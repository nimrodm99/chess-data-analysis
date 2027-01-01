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
        "chessrelax42",
        'id="progressPanel"',
        'id="boardContainer"',
        'id="hintBtn"',
        'id="mistakeBtn"',
        'id="solutionBtn"',
        'id="nextBtn"',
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

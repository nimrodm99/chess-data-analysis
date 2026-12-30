"""Unit tests for ingestion helpers, SHA-256 idempotency, SQL guards, and unbiased games/day."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from countries_config import assign_elo_bucket, load_countries  # noqa: E402
from ingest_daily import (  # noqa: E402
    LIST_COLUMNS,
    assert_safe_identifier,
    compute_rolling_30d_activity,
    parse_stats_row,
    sample_usernames,
    write_csv_gz,
)


def test_countries_seed_has_36_countries_including_israel() -> None:
    countries = load_countries()
    assert len(countries) >= 31
    codes = {c.country_code for c in countries}
    assert len(codes) == 36
    assert "IL" in codes
    assert all(c.population_2024 > 0 for c in countries)


def test_deterministic_sampling() -> None:
    pool = [f"player_{i}" for i in range(500)]
    s1 = sample_usernames(pool, 50, "2026-12-30:IL")
    s2 = sample_usernames(pool, 50, "2026-12-30:IL")
    s3 = sample_usernames(pool, 50, "2026-12-31:IL")
    assert s1 == s2
    assert len(s1) == 50
    assert len(set(s1)) == 50
    assert s1 != s3


def test_sql_identifier_guard() -> None:
    assert assert_safe_identifier("chess_com_dev", "schema") == "chess_com_dev"
    with pytest.raises(ValueError):
        assert_safe_identifier("bad; DROP TABLE x", "schema")


def test_sha256_gzip_idempotency(tmp_path: Path) -> None:
    rows = [
        {
            "snapshot_date": "2026-12-30",
            "country_code": "IL",
            "api_listed_players": 10000,
            "is_capped_10k": "true",
            "sample_size_requested": 200,
            "sample_size_fetched": 200,
        }
    ]
    h1 = write_csv_gz(tmp_path / "a.csv.gz", LIST_COLUMNS, rows)
    h2 = write_csv_gz(tmp_path / "b.csv.gz", LIST_COLUMNS, rows)
    assert h1 == h2
    assert len(h1) == 64


def test_rolling_30d_activity_counts_and_dedupes() -> None:
    snap_end = 1798675199  # 2026-12-30 23:59:59 UTC
    games = [
        {"url": "https://www.chess.com/game/live/1", "time_class": "rapid", "end_time": snap_end - 86400},
        {"url": "https://www.chess.com/game/live/1", "time_class": "rapid", "end_time": snap_end - 86400},  # dup
        {"url": "https://www.chess.com/game/live/2", "time_class": "blitz", "end_time": snap_end - 2 * 86400},
        {"url": "https://www.chess.com/game/live/3", "time_class": "bullet", "end_time": snap_end - 29 * 86400},
        {"url": "https://www.chess.com/game/live/old", "time_class": "rapid", "end_time": snap_end - 45 * 86400},
    ]
    agg = compute_rolling_30d_activity(games, snap_end, lookback_days=30)
    assert agg["games_30d_rapid"] == 1
    assert agg["games_30d_blitz"] == 1
    assert agg["games_30d_bullet"] == 1
    assert agg["games_30d_total"] == 3

    zero_agg = compute_rolling_30d_activity([], snap_end, lookback_days=30)
    assert zero_agg["games_30d_total"] == 0


def test_parse_stats_and_elo_buckets() -> None:
    stats = {
        "chess_rapid": {
            "last": {"rating": 1450, "date": 1798500000},
            "best": {"rating": 1500, "game": "https://www.chess.com/game/live/99"},
            "record": {"win": 20, "loss": 10, "draw": 5},
        }
    }
    row = parse_stats_row("2026-12-30", "il", "PlayerOne", stats)
    assert row["country_code"] == "IL"
    assert row["username"] == "playerone"
    assert row["rapid_rating"] == 1450
    assert row["blitz_rating"] == ""
    assert assign_elo_bucket(799) == (1, "<800")
    assert assign_elo_bucket(1450) == (5, "1400-1599")
    assert assign_elo_bucket(2400) == (9, "2200+")

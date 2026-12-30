"""Unit tests for ChessComClient (User-Agent, retry/backoff on 429/5xx, 404 handling)."""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from chess_api import ChessComClient  # noqa: E402


def _mock_response(status_code: int, json_body: dict | None = None, headers: dict | None = None) -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.headers = headers or {}
    if json_body is not None:
        resp.json.return_value = json_body
    return resp


def test_user_agent_header_sent() -> None:
    session = MagicMock()
    session.get.return_value = _mock_response(200, {"players": ["alice", "bob"]})
    client = ChessComClient(user_agent="test-agent/1.0", min_interval_s=0.0, session=session)

    players = client.get_country_players("il")
    assert players == ["alice", "bob"]
    called_headers = session.get.call_args.kwargs["headers"]
    assert called_headers["User-Agent"] == "test-agent/1.0"
    assert "/country/IL/players" in session.get.call_args.args[0]


def test_blank_user_agent_rejected() -> None:
    with pytest.raises(ValueError):
        ChessComClient(user_agent="   ")


def test_retries_on_429_and_500_then_succeeds() -> None:
    session = MagicMock()
    session.get.side_effect = [
        _mock_response(429, headers={"Retry-After": "1"}),
        _mock_response(503),
        _mock_response(200, {"chess_rapid": {"last": {"rating": 1520}}}),
    ]
    client = ChessComClient(
        user_agent="test-agent/1.0",
        min_interval_s=0.0,
        backoff_base_s=0.01,
        max_retries=3,
        session=session,
    )
    with patch("chess_api.time.sleep"):
        stats = client.get_player_stats("SomePlayer")
    assert stats == {"chess_rapid": {"last": {"rating": 1520}}}
    assert session.get.call_count == 3


def test_404_returns_none_and_empty_list() -> None:
    session = MagicMock()
    session.get.return_value = _mock_response(404)
    client = ChessComClient(user_agent="test-agent/1.0", min_interval_s=0.0, session=session)

    assert client.get_player_stats("nonexistent_user") is None
    assert client.get_country_players("ZZ") == []
    assert client.get_player_games_month("nonexistent_user", 2026, 12) == []

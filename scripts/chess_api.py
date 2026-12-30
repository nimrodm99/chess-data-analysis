"""Polite HTTP client for the free public Chess.com API (https://api.chess.com/pub/).

Features:
- Required descriptive User-Agent header (configurable via CHESS_API_USER_AGENT env var).
- Thread-local requests.Session for HTTP keep-alive connection pooling.
- Adaptive rate-limiter and exponential backoff with jitter on 429 (honors Retry-After),
  5xx responses, and transient connection/timeout errors.
- Graceful handling of 404/410 (returns None / empty list).
"""

from __future__ import annotations

import os
import random
import threading
import time
from typing import Any
from urllib.parse import quote

import requests

DEFAULT_USER_AGENT = (
    "chess-com-data-analysis/1.0 "
    "(open-data-project; +https://github.com/chess-com-data-analysis)"
)
CHESS_API_BASE = "https://api.chess.com/pub"


class RateLimiter:
    """Thread-safe minimum-interval rate limiter with dynamic backoff support."""

    def __init__(self, min_interval_s: float = 0.08) -> None:
        self.min_interval_s = min_interval_s
        self._lock = threading.Lock()
        self._next_allowed = 0.0

    def wait(self) -> None:
        with self._lock:
            now = time.monotonic()
            scheduled = max(now, self._next_allowed)
            self._next_allowed = scheduled + self.min_interval_s
            sleep_for = scheduled - now
        if sleep_for > 0:
            time.sleep(sleep_for)

    def pause(self, seconds: float) -> None:
        with self._lock:
            self._next_allowed = max(self._next_allowed, time.monotonic() + seconds)


class ChessComClient:
    """Reusable thread-safe client for public Chess.com API endpoints."""

    def __init__(
        self,
        user_agent: str | None = None,
        timeout_s: float = 15.0,
        max_retries: int = 4,
        min_interval_s: float = 0.03,
        backoff_base_s: float = 1.0,
        session: requests.Session | None = None,
    ) -> None:
        self.user_agent = (
            user_agent
            or os.getenv("CHESS_API_USER_AGENT")
            or DEFAULT_USER_AGENT
        ).strip()
        if not self.user_agent:
            raise ValueError("A descriptive User-Agent is required for the Chess.com API.")
        self.timeout_s = timeout_s
        self.max_retries = max_retries
        self.backoff_base_s = backoff_base_s
        self.rate_limiter = RateLimiter(min_interval_s=min_interval_s)
        self._external_session = session
        self._local = threading.local()

    def _get_session(self) -> requests.Session:
        if self._external_session is not None:
            return self._external_session
        sess = getattr(self._local, "session", None)
        if sess is None:
            sess = requests.Session()
            sess.headers.update(
                {
                    "User-Agent": self.user_agent,
                    "Accept": "application/json",
                }
            )
            self._local.session = sess
        return sess

    def get_json(self, path: str) -> dict[str, Any] | None:
        url = path if path.startswith("http") else f"{CHESS_API_BASE}{path}"
        sess = self._get_session()
        headers = {"User-Agent": self.user_agent, "Accept": "application/json"}

        for attempt in range(self.max_retries + 1):
            self.rate_limiter.wait()
            try:
                resp = sess.get(url, headers=headers, timeout=self.timeout_s)
            except (requests.Timeout, requests.ConnectionError):
                if attempt >= self.max_retries:
                    return None
                sleep_s = self.backoff_base_s * (2**attempt) + random.uniform(0.05, 0.35)
                time.sleep(sleep_s)
                continue

            status = resp.status_code
            if status == 200:
                try:
                    return resp.json()
                except ValueError:
                    return None
            if status in (404, 410):
                return None
            if status == 429:
                if attempt >= self.max_retries:
                    return None
                retry_after_raw = resp.headers.get("Retry-After", "")
                try:
                    retry_after = float(retry_after_raw)
                except ValueError:
                    retry_after = self.backoff_base_s * (2 ** (attempt + 1))
                sleep_s = min(max(retry_after, 1.0), 30.0) + random.uniform(0.1, 0.5)
                self.rate_limiter.pause(sleep_s)
                time.sleep(sleep_s)
                continue
            if 500 <= status < 600:
                if attempt >= self.max_retries:
                    return None
                sleep_s = self.backoff_base_s * (2**attempt) + random.uniform(0.1, 0.4)
                time.sleep(sleep_s)
                continue
            # Other 4xx responses (e.g., forbidden/malformed username)
            return None
        return None

    def get_country_players_with_status(self, country_code: str) -> tuple[list[str], str, int | None]:
        """Fetches /pub/country/{code}/players and reports structured upstream API status.

        Returns `(players, api_status, http_status)` where `api_status` is `"ok"` on HTTP 200
        or `"upstream_error_<code>"` (e.g. `"upstream_error_3024"`) on upstream failure.
        """
        code = country_code.strip().upper()
        url = f"{CHESS_API_BASE}/country/{quote(code)}/players"
        sess = self._get_session()
        headers = {"User-Agent": self.user_agent, "Accept": "application/json"}

        for attempt in range(self.max_retries + 1):
            self.rate_limiter.wait()
            try:
                resp = sess.get(url, headers=headers, timeout=self.timeout_s)
            except (requests.Timeout, requests.ConnectionError):
                if attempt >= self.max_retries:
                    return [], "upstream_error_timeout", None
                sleep_s = self.backoff_base_s * (2**attempt) + random.uniform(0.05, 0.35)
                time.sleep(sleep_s)
                continue

            status = resp.status_code
            if status == 200:
                try:
                    payload = resp.json()
                except ValueError:
                    return [], "upstream_error_invalid_json", status
                players_raw = payload.get("players") if isinstance(payload, dict) else None
                if not isinstance(players_raw, list):
                    return [], "upstream_error_malformed_payload", status
                return [str(u).strip() for u in players_raw if str(u).strip()], "ok", status

            # Extract Chess.com error code (e.g. 3024) when present in JSON error body
            err_code: str | int = status
            try:
                body = resp.json()
                if isinstance(body, dict) and body.get("code") is not None:
                    err_code = body["code"]
            except Exception:
                pass

            if status in (404, 410):
                return [], f"upstream_error_{err_code}", status
            if status == 429:
                if attempt >= self.max_retries:
                    return [], f"upstream_error_{err_code}", status
                retry_after_raw = resp.headers.get("Retry-After", "")
                try:
                    retry_after = float(retry_after_raw)
                except ValueError:
                    retry_after = self.backoff_base_s * (2 ** (attempt + 1))
                sleep_s = min(max(retry_after, 1.0), 30.0) + random.uniform(0.1, 0.5)
                self.rate_limiter.pause(sleep_s)
                time.sleep(sleep_s)
                continue
            if 500 <= status < 600:
                if attempt >= self.max_retries:
                    return [], f"upstream_error_{err_code}", status
                sleep_s = self.backoff_base_s * (2**attempt) + random.uniform(0.1, 0.4)
                time.sleep(sleep_s)
                continue
            return [], f"upstream_error_{err_code}", status

        return [], "upstream_error_retries_exhausted", None

    def get_country_players(self, country_code: str) -> list[str]:
        players, _, _ = self.get_country_players_with_status(country_code)
        return players

    def get_player_stats(self, username: str) -> dict[str, Any] | None:
        safe_user = quote(username.strip().lower(), safe="")
        return self.get_json(f"/player/{safe_user}/stats")

    def get_player_games_month(self, username: str, year: int, month: int) -> list[dict[str, Any]]:
        safe_user = quote(username.strip().lower(), safe="")
        payload = self.get_json(f"/player/{safe_user}/games/{year:04d}/{month:02d}")
        if not payload or not isinstance(payload.get("games"), list):
            return []
        return payload["games"]

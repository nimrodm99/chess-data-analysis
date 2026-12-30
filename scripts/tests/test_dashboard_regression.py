"""Mandatory regression checks for the public bilingual Chess.com dashboard.

Verifies before any dashboard change or automated data commit:
1. Required UI landmarks exist (world map, country table, distribution chart, top-20 table,
   dark/light toggle, EN/HE language switch, all 3 required known limitations).
2. EN and HE I18N dictionaries have identical keys and non-empty strings.
3. Exported data bundles (`chess_marts.js`, `chess_marts.json`, `world_geo.js`) parse cleanly,
   cover all 36 countries (including IL), satisfy Elo distribution sum invariants, and have
   valid Chess.com recent games URLs for every Top-20 player.
4. No secrets or hardcoded tokens appear anywhere in docs/ or scripts/.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DASH_DIR = REPO_ROOT / "docs" / "dashboard"
INDEX_HTML = DASH_DIR / "index.html"
MARTS_JS = DASH_DIR / "data" / "chess_marts.js"
MARTS_JSON = DASH_DIR / "data" / "chess_marts.json"
GEO_JS = DASH_DIR / "data" / "world_geo.js"


def _extract_i18n_keys(html: str, lang: str) -> set[str]:
    match = re.search(rf"\b{lang}:\s*\{{(.*?)\n\s*\}}", html, flags=re.DOTALL)
    assert match is not None, f"Could not find I18N.{lang} block in dashboard HTML"
    return set(re.findall(r"^\s*([a-zA-Z0-9_]+)\s*:", match.group(1), flags=re.MULTILINE))


def test_dashboard_landmarks_and_limitations() -> None:
    html = INDEX_HTML.read_text(encoding="utf-8")
    required_ids = [
        'id="worldMap"',
        'id="distChart"',
        'id="top20Body"',
        'id="countryTable"',
        'id="themeToggleBtn"',
        'id="langToggleBtn"',
        'id="jumpIsraelBtn"',
        'id="methodology"',
        'id="trendsChart"',
        'data-theme="dark"',
    ]
    for token in required_ids:
        assert token in html, f"Missing required dashboard landmark: {token}"

    # Verify all 3 required known limitations are clearly documented
    lower = html.lower()
    assert "10,000" in html
    assert "sample" in lower and "census" in lower
    assert "self-selected" in lower or "chosen voluntarily" in lower
    assert "leaderboard" in lower


def test_bilingual_i18n_key_parity() -> None:
    html = INDEX_HTML.read_text(encoding="utf-8")
    en_keys = _extract_i18n_keys(html, "en")
    he_keys = _extract_i18n_keys(html, "he")
    assert len(en_keys) >= 50
    assert en_keys == he_keys, f"I18N mismatch: EN-only={en_keys - he_keys}, HE-only={he_keys - en_keys}"


def test_marts_and_world_geo_bundles_valid() -> None:
    assert MARTS_JS.exists(), "Missing docs/dashboard/data/chess_marts.js"
    assert MARTS_JSON.exists(), "Missing docs/dashboard/data/chess_marts.json"
    assert GEO_JS.exists(), "Missing docs/dashboard/data/world_geo.js"

    raw_js = MARTS_JS.read_text(encoding="utf-8").strip()
    assert raw_js.startswith("window.CHESS_MARTS = ") and raw_js.endswith(";")
    marts = json.loads(raw_js[len("window.CHESS_MARTS = ") : -1])

    raw_geo = GEO_JS.read_text(encoding="utf-8").strip()
    assert raw_geo.startswith("window.WORLD_GEOJSON = ") and raw_geo.endswith(";")
    geo = json.loads(raw_geo[len("window.WORLD_GEOJSON = ") : -1])
    geo_codes = {f["properties"]["name"] for f in geo["features"]}

    countries = marts["countries"]
    assert len(countries) == 36
    codes = {c["country_code"] for c in countries}
    assert "IL" in codes
    assert codes.issubset(geo_codes), f"Countries missing from world_geo.js: {codes - geo_codes}"

    live_countries = [c for c in countries if c.get("api_status") == "ok" and c["sampled_players"] > 0]
    offline_countries = [c for c in countries if not (c.get("api_status") == "ok" and c["sampled_players"] > 0)]
    assert len(live_countries) >= 31, f"Expected >= 31 live countries (30+IL), got {len(live_countries)}"
    assert any(c["country_code"] == "IL" for c in live_countries), "Israel (IL) must be live"

    for c in offline_countries:
        assert c.get("api_status") != "ok", f"{c['country_code']} has 0 samples but api_status=ok"
        assert c["sampled_players"] == 0

    for c in live_countries:
        cc = c["country_code"]
        assert c["country_name_en"] and c["country_name_he"]
        assert c["population_2024"] > 0
        for tc in ("rapid", "blitz", "bullet"):
            m = c["metrics"][tc]
            assert m["rated_players"] > 0, f"{cc} {tc} has no rated players"
            assert 100 <= m["mean_rating"] <= 3500
            assert m["p25_rating"] <= m["median_rating"] <= m["p75_rating"]
            assert m["games_per_player_per_day"] >= 0

            dist = marts["distributions"][cc][tc]
            assert len(dist) == 9
            pct_sum = sum(d["pct"] for d in dist)
            assert 99.5 <= pct_sum <= 100.5, f"{cc} {tc} Elo pct sum out of range: {pct_sum}"

            top = marts["top_players"][cc][tc]
            assert 1 <= len(top) <= 20
            for p in top:
                assert p["recent_games_url"].startswith("https://www.chess.com/games/archive/")
                assert p["profile_url"].startswith("https://www.chess.com/member/")
                assert 100 <= p["rating"] <= 3500


def test_no_secrets_in_docs_or_scripts() -> None:
    secret_patterns = [
        re.compile(r"dapi[a-f0-9]{20,}", re.IGNORECASE),
        re.compile(r"ghp_[A-Za-z0-9]{20,}"),
        re.compile(r"DATABRICKS_TOKEN\s*=\s*[^\s#]+"),
    ]
    for folder in (REPO_ROOT / "docs", REPO_ROOT / "scripts"):
        for path in folder.rglob("*"):
            if not path.is_file() or path.suffix.lower() in (".png", ".jpg", ".pdf", ".pyc", ".gz"):
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            for pat in secret_patterns:
                assert not pat.search(text), f"Potential secret detected in {path}"

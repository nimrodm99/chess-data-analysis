"""Daily Chess.com public API ingestion pipeline & idempotent Databricks Bronze loader.

Workflow:
1. Loads the 36 tracked countries from seeds/seed_countries.csv (single source of truth).
2. For each country:
   - Fetches /pub/country/{code}/players (Chess.com caps the list at the first 10,000 usernames).
   - Deterministically samples `sample_size` usernames (default 200) seeded by
     `f"{snapshot_date}:{country_code}"`.
   - Fetches /pub/player/{username}/stats concurrently (respecting rate limits & backoff).
   - For the first `games_sample_size` sampled players (default 40), fetches recent monthly game
     archives (/pub/player/{username}/games/{YYYY}/{MM}) covering a rolling 30-day lookback window
     and records ALL sampled players (including 0-game players!) so games/day is unbiased.
3. Saves compressed daily `.csv.gz` snapshots under `data/raw/{snapshot_date}/` and 100-row
   EXAMPLE_ONLY samples under `data/sample/`. Supports `--resume` using per-country JSON caches.
4. Unless `--skip-databricks` is set (or Databricks secrets are absent), bootstraps
   Unity Catalog Schema, Volume, and 4 immutable STRING-typed Delta Bronze tables, enforces
   SHA-256 content-addressed idempotency via `_file_sha256`, uploads `.csv.gz` to the UC Volume,
   and loads via `read_files(...)`.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import csv
import gzip
import hashlib
import json
import os
import random
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chess_api import ChessComClient  # noqa: E402
from countries_config import CountryInfo, load_countries  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

REPO_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = REPO_ROOT / "data" / "raw"
SAMPLE_DIR = REPO_ROOT / "data" / "sample"

LIST_COLUMNS = [
    "snapshot_date",
    "country_code",
    "api_listed_players",
    "is_capped_10k",
    "sample_size_requested",
    "sample_size_fetched",
    "api_status",
]

RATING_COLUMNS = [
    "snapshot_date",
    "country_code",
    "username",
    "rapid_rating",
    "rapid_best_rating",
    "rapid_best_game_url",
    "rapid_wins",
    "rapid_losses",
    "rapid_draws",
    "rapid_last_date_epoch",
    "blitz_rating",
    "blitz_best_rating",
    "blitz_best_game_url",
    "blitz_wins",
    "blitz_losses",
    "blitz_draws",
    "blitz_last_date_epoch",
    "bullet_rating",
    "bullet_best_rating",
    "bullet_best_game_url",
    "bullet_wins",
    "bullet_losses",
    "bullet_draws",
    "bullet_last_date_epoch",
]

ACTIVITY_COLUMNS = [
    "snapshot_date",
    "country_code",
    "username",
    "lookback_days",
    "games_30d_rapid",
    "games_30d_blitz",
    "games_30d_bullet",
    "games_30d_other",
    "games_30d_total",
    "api_fetch_ok",
]

RECENT_GAME_COLUMNS = [
    "snapshot_date",
    "country_code",
    "username",
    "game_url",
    "time_class",
    "rated",
    "end_time_epoch",
    "white_username",
    "white_rating",
    "black_username",
    "black_rating",
    "rules",
]

SAFE_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
LOOKBACK_DAYS = 30
MAX_RECENT_GAMES_PER_PLAYER = 5


def assert_safe_identifier(value: str, label: str) -> str:
    if not SAFE_IDENTIFIER_RE.match(value):
        raise ValueError(f"Unsafe SQL identifier for {label}: {value!r}")
    return value


def sample_usernames(players: list[str], sample_size: int, seed_key: str) -> list[str]:
    """Deterministically sample up to `sample_size` unique usernames."""
    deduped = list(dict.fromkeys(p.strip() for p in players if p.strip()))
    if len(deduped) <= sample_size:
        return deduped
    rng = random.Random(seed_key)
    return rng.sample(deduped, sample_size)


def _extract_tc_fields(stats: dict[str, Any] | None, api_key: str, prefix: str) -> dict[str, Any]:
    block = (stats or {}).get(api_key) if isinstance(stats, dict) else None
    if not isinstance(block, dict):
        return {
            f"{prefix}_rating": "",
            f"{prefix}_best_rating": "",
            f"{prefix}_best_game_url": "",
            f"{prefix}_wins": "",
            f"{prefix}_losses": "",
            f"{prefix}_draws": "",
            f"{prefix}_last_date_epoch": "",
        }
    last = block.get("last") or {}
    best = block.get("best") or {}
    rec = block.get("record") or {}
    return {
        f"{prefix}_rating": last.get("rating", "") if last.get("rating") is not None else "",
        f"{prefix}_best_rating": best.get("rating", "") if best.get("rating") is not None else "",
        f"{prefix}_best_game_url": best.get("game", "") or "",
        f"{prefix}_wins": rec.get("win", "") if rec.get("win") is not None else "",
        f"{prefix}_losses": rec.get("loss", "") if rec.get("loss") is not None else "",
        f"{prefix}_draws": rec.get("draw", "") if rec.get("draw") is not None else "",
        f"{prefix}_last_date_epoch": last.get("date", "") if last.get("date") is not None else "",
    }


def parse_stats_row(snapshot_date: str, country_code: str, username: str, stats: dict[str, Any] | None) -> dict[str, Any]:
    row: dict[str, Any] = {
        "snapshot_date": snapshot_date,
        "country_code": country_code.upper(),
        "username": username.strip().lower(),
    }
    row.update(_extract_tc_fields(stats, "chess_rapid", "rapid"))
    row.update(_extract_tc_fields(stats, "chess_blitz", "blitz"))
    row.update(_extract_tc_fields(stats, "chess_bullet", "bullet"))
    return row


def compute_rolling_30d_activity(
    games: list[dict[str, Any]],
    snapshot_end_epoch: int,
    lookback_days: int = LOOKBACK_DAYS,
) -> dict[str, Any]:
    """Counts games within [snapshot_end_epoch - lookback_days*86400, snapshot_end_epoch]."""
    cutoff = snapshot_end_epoch - (lookback_days * 86400)
    counts = {"rapid": 0, "blitz": 0, "bullet": 0, "other": 0}
    seen_urls: set[str] = set()
    recent_in_window: list[dict[str, Any]] = []

    for g in games:
        url = str(g.get("url") or "").strip()
        if not url or url in seen_urls:
            continue
        seen_urls.add(url)
        end_time = g.get("end_time")
        if end_time is None:
            continue
        try:
            end_epoch = int(end_time)
        except (TypeError, ValueError):
            continue
        if cutoff <= end_epoch <= snapshot_end_epoch:
            tc = str(g.get("time_class") or "").strip().lower()
            if tc in ("rapid", "blitz", "bullet"):
                counts[tc] += 1
            else:
                counts["other"] += 1
            recent_in_window.append(g)

    recent_in_window.sort(key=lambda item: int(item.get("end_time") or 0), reverse=True)
    return {
        "games_30d_rapid": counts["rapid"],
        "games_30d_blitz": counts["blitz"],
        "games_30d_bullet": counts["bullet"],
        "games_30d_other": counts["other"],
        "games_30d_total": counts["rapid"] + counts["blitz"] + counts["bullet"] + counts["other"],
        "recent_games": recent_in_window[:MAX_RECENT_GAMES_PER_PLAYER],
    }


def _target_archive_months(snapshot_date_str: str) -> list[tuple[int, int]]:
    snap_dt = datetime.strptime(snapshot_date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    months = [(snap_dt.year, snap_dt.month)]
    prev_dt = snap_dt - timedelta(days=LOOKBACK_DAYS)
    prev_pair = (prev_dt.year, prev_dt.month)
    if prev_pair != months[0]:
        months.append(prev_pair)
    return months


def _fetch_country_snapshot(
    client: ChessComClient,
    country: CountryInfo,
    snapshot_date: str,
    sample_size: int,
    games_sample_size: int,
    concurrency: int,
    cache_path: Path,
    resume: bool,
) -> dict[str, Any]:
    if resume and cache_path.exists():
        cached = json.loads(cache_path.read_text(encoding="utf-8"))
        print(
            f"  [cache] {country.country_code} ({country.country_name_en}): "
            f"{cached['list_row']['sample_size_fetched']} ratings, "
            f"{len(cached['activity_rows'])} activity rows",
            flush=True,
        )
        return cached

    t0 = time.monotonic()
    cc = country.country_code
    players, api_status, http_status = client.get_country_players_with_status(cc)
    api_listed = len(players)
    is_capped = api_listed >= 10000
    sampled = sample_usernames(players, sample_size, f"{snapshot_date}:{cc}") if players else []
    games_subset = set(sampled[: min(games_sample_size, len(sampled))])

    snap_dt = datetime.strptime(snapshot_date, "%Y-%m-%d").replace(
        hour=23, minute=59, second=59, tzinfo=timezone.utc
    )
    snap_end_epoch = int(snap_dt.timestamp())
    months = _target_archive_months(snapshot_date)

    rating_rows: list[dict[str, Any]] = []
    activity_rows: list[dict[str, Any]] = []
    recent_game_rows: list[dict[str, Any]] = []

    def fetch_one(username: str) -> tuple[dict[str, Any], dict[str, Any] | None, list[dict[str, Any]]]:
        stats = client.get_player_stats(username)
        r_row = parse_stats_row(snapshot_date, cc, username, stats)

        a_row: dict[str, Any] | None = None
        g_rows: list[dict[str, Any]] = []
        if username in games_subset:
            all_games: list[dict[str, Any]] = []
            fetch_ok = True
            for yr, mo in months:
                month_games = client.get_player_games_month(username, yr, mo)
                if not isinstance(month_games, list):
                    fetch_ok = False
                else:
                    all_games.extend(month_games)
            agg = compute_rolling_30d_activity(all_games, snap_end_epoch, LOOKBACK_DAYS)
            a_row = {
                "snapshot_date": snapshot_date,
                "country_code": cc,
                "username": username.strip().lower(),
                "lookback_days": LOOKBACK_DAYS,
                "games_30d_rapid": agg["games_30d_rapid"],
                "games_30d_blitz": agg["games_30d_blitz"],
                "games_30d_bullet": agg["games_30d_bullet"],
                "games_30d_other": agg["games_30d_other"],
                "games_30d_total": agg["games_30d_total"],
                "api_fetch_ok": "true" if fetch_ok else "false",
            }
            for g in agg["recent_games"]:
                white = g.get("white") or {}
                black = g.get("black") or {}
                g_rows.append(
                    {
                        "snapshot_date": snapshot_date,
                        "country_code": cc,
                        "username": username.strip().lower(),
                        "game_url": str(g.get("url") or "").strip(),
                        "time_class": str(g.get("time_class") or "").strip().lower(),
                        "rated": "true" if g.get("rated") else "false",
                        "end_time_epoch": int(g.get("end_time") or 0),
                        "white_username": str(white.get("username") or "").strip().lower(),
                        "white_rating": white.get("rating", "") if white.get("rating") is not None else "",
                        "black_username": str(black.get("username") or "").strip().lower(),
                        "black_rating": black.get("rating", "") if black.get("rating") is not None else "",
                        "rules": str(g.get("rules") or "chess").strip(),
                    }
                )
        return r_row, a_row, g_rows

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, concurrency)) as ex:
        for r_row, a_row, g_rows in ex.map(fetch_one, sampled):
            rating_rows.append(r_row)
            if a_row is not None:
                activity_rows.append(a_row)
            recent_game_rows.extend(g_rows)

    list_row = {
        "snapshot_date": snapshot_date,
        "country_code": cc,
        "api_listed_players": api_listed,
        "is_capped_10k": "true" if is_capped else "false",
        "sample_size_requested": sample_size,
        "sample_size_fetched": len(rating_rows),
        "api_status": api_status,
    }

    payload = {
        "list_row": list_row,
        "rating_rows": rating_rows,
        "activity_rows": activity_rows,
        "recent_game_rows": recent_game_rows,
    }
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cache_path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    tmp_path.replace(cache_path)

    elapsed = time.monotonic() - t0
    cap_tag = " [10k CAP]" if is_capped else ""
    status_tag = f" [status={api_status}]" if api_status != "ok" else ""
    if api_status != "ok" and http_status is not None:
        status_tag = f" [status={api_status}, http={http_status}]"
    print(
        f"  [{'ok' if api_status == 'ok' else 'warn'}] {cc} ({country.country_name_en}){cap_tag}{status_tag}: listed={api_listed}, "
        f"sampled={len(rating_rows)}, activity={len(activity_rows)}, games={len(recent_game_rows)} "
        f"({elapsed:.1f}s)",
        flush=True,
    )
    return payload


def write_csv_gz(path: Path, columns: list[str], rows: list[dict[str, Any]]) -> str:
    """Writes a deterministic UTF-8 gzipped CSV and returns the SHA-256 hex digest of its CSV content."""
    path.parent.mkdir(parents=True, exist_ok=True)
    hasher = hashlib.sha256()
    with gzip.open(path, "wt", encoding="utf-8", newline="") as gz:
        writer = csv.DictWriter(gz, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            writer.writerow(row)
    with gzip.open(path, "rb") as gz_in:
        for chunk in iter(lambda: gz_in.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def write_sample_csv(path: Path, columns: list[str], rows: list[dict[str, Any]], max_rows: int = 100) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for row in rows[:max_rows]:
            writer.writerow(row)


def _create_bronze_table_sql(fq_table: str, columns: list[str], comment: str) -> str:
    cols_ddl = ",\n    ".join(f"`{col}` STRING" for col in columns)
    safe_comment = comment.replace("'", "''")
    return (
        f"CREATE TABLE IF NOT EXISTS {fq_table} (\n"
        f"    {cols_ddl},\n"
        f"    `_ingested_at` TIMESTAMP,\n"
        f"    `_file_sha256` STRING\n"
        f") USING DELTA\n"
        f"COMMENT '{safe_comment}'"
    )


def load_into_databricks(artifacts: dict[str, tuple[Path, list[str], str, str]]) -> None:
    """Idempotently stages compressed CSVs into a UC Volume and loads Bronze Delta tables."""
    from databricks import sql as dbsql
    from databricks.sdk import WorkspaceClient

    host = os.getenv("DATABRICKS_HOST", "").strip()
    http_path = os.getenv("DATABRICKS_HTTP_PATH", "").strip()
    token = os.getenv("DATABRICKS_TOKEN", "").strip()
    catalog = assert_safe_identifier(os.getenv("DATABRICKS_CATALOG", "workspace").strip(), "catalog")
    schema = assert_safe_identifier(os.getenv("DATABRICKS_SCHEMA", "chess_com_dev").strip(), "schema")
    volume = assert_safe_identifier(os.getenv("DATABRICKS_VOLUME_NAME", "raw_landing").strip(), "volume")

    if not (host and http_path and token):
        print("[databricks] Secrets not configured; skipping Databricks Bronze load.", flush=True)
        return

    server_host = host.replace("https://", "").replace("http://", "").rstrip("/")
    w = WorkspaceClient(host=f"https://{server_host}", token=token)
    volume_base = f"/Volumes/{catalog}/{schema}/{volume}"

    print(f"[databricks] Connecting to {catalog}.{schema} (Volume: {volume_base}) ...", flush=True)
    with dbsql.connect(server_hostname=server_host, http_path=http_path, access_token=token) as conn:
        with conn.cursor() as cur:
            cur.execute(f"CREATE SCHEMA IF NOT EXISTS {catalog}.{schema}")
            cur.execute(f"CREATE VOLUME IF NOT EXISTS {catalog}.{schema}.{volume}")

            for table_name, (gz_path, columns, file_sha, comment) in artifacts.items():
                assert_safe_identifier(table_name, "table_name")
                fq_table = f"{catalog}.{schema}.{table_name}"
                cur.execute(_create_bronze_table_sql(fq_table, columns, comment))

                cur.execute(
                    f"SELECT COUNT(*) FROM {fq_table} WHERE _file_sha256 = '{file_sha}'"
                )
                already_loaded = int(cur.fetchone()[0]) > 0
                if already_loaded:
                    print(f"  [skip] {fq_table}: sha256={file_sha[:12]} already loaded.", flush=True)
                    continue

                remote_path = f"{volume_base}/{gz_path.parent.name}/{gz_path.name}"
                print(f"  [upload] {gz_path.name} -> {remote_path} ...", flush=True)
                with gz_path.open("rb") as fh:
                    w.files.upload(remote_path, fh, overwrite=True)

                select_cols = ", ".join(f"`{col}`" for col in columns)
                load_sql = (
                    f"INSERT INTO {fq_table}\n"
                    f"SELECT {select_cols}, current_timestamp() AS _ingested_at, '{file_sha}' AS _file_sha256\n"
                    f"FROM read_files('{remote_path}', format => 'csv', header => true, inferColumnTypes => false, mode => 'PERMISSIVE')\n"
                    f"WHERE NOT EXISTS (SELECT 1 FROM {fq_table} WHERE _file_sha256 = '{file_sha}')"
                )
                cur.execute(load_sql)
                print(f"  [loaded] {fq_table} (sha256={file_sha[:12]}).", flush=True)


def parse_args() -> argparse.Namespace:
    default_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    parser = argparse.ArgumentParser(description="Daily Chess.com API ingestion & Databricks Bronze loader")
    parser.add_argument("--snapshot-date", default=default_date, help="Snapshot date YYYY-MM-DD (UTC)")
    parser.add_argument("--sample-size", type=int, default=200, help="Players sampled per country for ratings")
    parser.add_argument("--games-sample-size", type=int, default=40, help="Players sampled per country for games/day")
    parser.add_argument("--concurrency", type=int, default=1, help="Concurrent worker threads per country (1 = serial keep-alive)")
    parser.add_argument("--countries", default="", help="Optional comma-separated ISO-2 country filter (e.g. IL,US)")
    parser.add_argument("--resume", action="store_true", help="Reuse cached per-country JSON for same snapshot date")
    parser.add_argument("--skip-databricks", action="store_true", help="Skip uploading/loading to Databricks")
    return parser.parse_args()


def main() -> int:
    load_dotenv(REPO_ROOT / ".env", override=False)
    args = parse_args()

    countries = load_countries()
    if args.countries.strip():
        wanted = {c.strip().upper() for c in args.countries.split(",") if c.strip()}
        countries = [c for c in countries if c.country_code in wanted]
        if not countries:
            raise ValueError(f"No matching countries for filter: {args.countries!r}")

    snap_dir = RAW_DIR / args.snapshot_date
    cache_dir = snap_dir / "countries"
    client = ChessComClient()

    print(
        f"[ingest] Starting snapshot_date={args.snapshot_date} | countries={len(countries)} | "
        f"sample_size={args.sample_size} | games_sample_size={args.games_sample_size} | "
        f"concurrency={args.concurrency}",
        flush=True,
    )

    all_list_rows: list[dict[str, Any]] = []
    all_rating_rows: list[dict[str, Any]] = []
    all_activity_rows: list[dict[str, Any]] = []
    all_recent_game_rows: list[dict[str, Any]] = []

    for idx, country in enumerate(countries, start=1):
        print(f"[{idx}/{len(countries)}] {country.country_code} — {country.country_name_en}", flush=True)
        cache_path = cache_dir / f"{country.country_code}.json"
        res = _fetch_country_snapshot(
            client=client,
            country=country,
            snapshot_date=args.snapshot_date,
            sample_size=args.sample_size,
            games_sample_size=args.games_sample_size,
            concurrency=args.concurrency,
            cache_path=cache_path,
            resume=args.resume,
        )
        all_list_rows.append(res["list_row"])
        all_rating_rows.extend(res["rating_rows"])
        all_activity_rows.extend(res["activity_rows"])
        all_recent_game_rows.extend(res["recent_game_rows"])

    # Only overwrite combined snapshot CSVs & samples when running full country set
    is_partial = bool(args.countries.strip())
    list_gz = snap_dir / ("country_player_lists_partial.csv.gz" if is_partial else "country_player_lists.csv.gz")
    rating_gz = snap_dir / ("player_ratings_partial.csv.gz" if is_partial else "player_ratings.csv.gz")
    act_gz = snap_dir / ("player_games_activity_partial.csv.gz" if is_partial else "player_games_activity.csv.gz")
    games_gz = snap_dir / ("player_recent_games_partial.csv.gz" if is_partial else "player_recent_games.csv.gz")

    sha_list = write_csv_gz(list_gz, LIST_COLUMNS, all_list_rows)
    sha_rating = write_csv_gz(rating_gz, RATING_COLUMNS, all_rating_rows)
    sha_act = write_csv_gz(act_gz, ACTIVITY_COLUMNS, all_activity_rows)
    sha_games = write_csv_gz(games_gz, RECENT_GAME_COLUMNS, all_recent_game_rows)

    if not is_partial:
        write_sample_csv(SAMPLE_DIR / "sample_country_lists_EXAMPLE_ONLY.csv", LIST_COLUMNS, all_list_rows)
        write_sample_csv(SAMPLE_DIR / "sample_player_ratings_100_EXAMPLE_ONLY.csv", RATING_COLUMNS, all_rating_rows)
        write_sample_csv(SAMPLE_DIR / "sample_player_games_activity_100_EXAMPLE_ONLY.csv", ACTIVITY_COLUMNS, all_activity_rows)
        write_sample_csv(SAMPLE_DIR / "sample_player_recent_games_100_EXAMPLE_ONLY.csv", RECENT_GAME_COLUMNS, all_recent_game_rows)

    print(
        f"[ingest] Completed snapshot_date={args.snapshot_date}: "
        f"{len(all_list_rows)} countries, {len(all_rating_rows)} ratings, "
        f"{len(all_activity_rows)} activity rows, {len(all_recent_game_rows)} recent game rows.",
        flush=True,
    )

    if not args.skip_databricks and not is_partial:
        artifacts = {
            "bronze_country_player_lists": (
                list_gz,
                LIST_COLUMNS,
                sha_list,
                "Immutable Bronze table of daily Chess.com country player list counts (capped at 10,000).",
            ),
            "bronze_player_ratings": (
                rating_gz,
                RATING_COLUMNS,
                sha_rating,
                "Immutable Bronze table of daily sampled Chess.com player Rapid/Blitz/Bullet ratings.",
            ),
            "bronze_player_games_activity": (
                act_gz,
                ACTIVITY_COLUMNS,
                sha_act,
                "Immutable Bronze table of unbiased 30-day rolling game counts per sampled Chess.com player.",
            ),
            "bronze_player_recent_games": (
                games_gz,
                RECENT_GAME_COLUMNS,
                sha_games,
                "Immutable Bronze table of recent Chess.com games sampled from monthly archives.",
            ),
        }
        load_into_databricks(artifacts)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Exports Gold Analytics Marts to the static bilingual web dashboard and builds the
portable Databricks AI/BI (Lakeview) dashboard specification.

Supports two identical-schema data sources:
- `--source local`: Reads compressed daily snapshot CSVs from `data/raw/{YYYY-MM-DD}/`
  and applies the exact same Silver/Gold aggregation rules as our dbt models.
- `--source databricks`: Reads directly from `workspace.chess_com_dev.mart_*` in Databricks
  and publishes `sql/chess_com_dashboard.lvdash.json` into the workspace.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import math
import os
import statistics
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from countries_config import (  # noqa: E402
    CountryInfo,
    assign_elo_bucket,
    load_countries,
    load_countries_map,
    load_elo_buckets,
)

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

REPO_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = REPO_ROOT / "data" / "raw"
WEB_DATA_DIR = REPO_ROOT / "docs" / "dashboard" / "data"
OUT_JS = WEB_DATA_DIR / "chess_marts.js"
OUT_JSON = WEB_DATA_DIR / "chess_marts.json"
LVDASH_PATH = REPO_ROOT / "sql" / "chess_com_dashboard.lvdash.json"
TIME_CONTROLS = ("rapid", "blitz", "bullet")
DASHBOARD_TITLE = "Chess.com Global Country Analytics (dbt + Unity Catalog)"


def _percentile(sorted_vals: list[int], q: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return float(sorted_vals[0])
    pos = (len(sorted_vals) - 1) * q
    low = math.floor(pos)
    high = math.ceil(pos)
    if low == high:
        return float(sorted_vals[low])
    return sorted_vals[low] + (sorted_vals[high] - sorted_vals[low]) * (pos - low)


def _to_int(val: Any) -> int | None:
    if val is None or str(val).strip() == "":
        return None
    try:
        return int(float(str(val).strip()))
    except ValueError:
        return None


def _is_valid_elo(rating: int | None) -> bool:
    return rating is not None and 100 <= rating <= 3500


def _read_gz_csv(path: Path) -> list[dict[str, str]]:
    with gzip.open(path, "rt", encoding="utf-8", newline="") as fh:
        return list(csv.DictReader(fh))


def _load_existing_trends() -> dict[str, dict[str, Any]]:
    if not OUT_JSON.exists():
        return {}
    try:
        data = json.loads(OUT_JSON.read_text(encoding="utf-8"))
        out: dict[str, dict[str, Any]] = {}
        for row in data.get("daily_trends", []):
            sd = row.get("snapshot_date")
            if sd:
                out[sd] = row
        return out
    except (ValueError, OSError):
        return {}


def build_from_local(snapshot_date: str | None = None) -> dict[str, Any]:
    if not RAW_DIR.exists():
        raise FileNotFoundError(f"No raw snapshot directory found at {RAW_DIR}")

    candidates = sorted(
        d.name
        for d in RAW_DIR.iterdir()
        if d.is_dir() and (d / "player_ratings.csv.gz").exists()
    )
    if not candidates:
        raise FileNotFoundError(f"No complete snapshot found under {RAW_DIR}")

    countries_list = load_countries()
    countries_map = load_countries_map()
    buckets = load_elo_buckets()
    bucket_keys = [b.elo_bucket for b in buckets]

    target_date = snapshot_date or candidates[-1]
    snap_dir = RAW_DIR / target_date
    if not (snap_dir / "player_ratings.csv.gz").exists():
        raise FileNotFoundError(f"Snapshot {target_date} missing player_ratings.csv.gz")

    list_rows = _read_gz_csv(snap_dir / "country_player_lists.csv.gz")
    rating_rows = _read_gz_csv(snap_dir / "player_ratings.csv.gz")
    activity_rows = _read_gz_csv(snap_dir / "player_games_activity.csv.gz")

    lists_by_cc = {r["country_code"].strip().upper(): r for r in list_rows}

    # Unbiased rolling 30-day games/day (including 0-game players in denominator)
    activity_by_cc_tc: dict[tuple[str, str], list[int]] = defaultdict(list)
    for row in activity_rows:
        if str(row.get("api_fetch_ok", "true")).lower() != "true":
            continue
        cc = row["country_code"].strip().upper()
        for tc in TIME_CONTROLS:
            cnt = max(_to_int(row.get(f"games_30d_{tc}")) or 0, 0)
            activity_by_cc_tc[(cc, tc)].append(cnt)
        tot = max(_to_int(row.get("games_30d_total")) or 0, 0)
        activity_by_cc_tc[(cc, "all")].append(tot)

    # Group valid ratings per (country_code, time_control)
    players_by_cc_tc: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    global_ratings_by_tc: dict[str, list[int]] = defaultdict(list)
    seen_player_keys: set[tuple[str, str]] = set()
    sample_sizes_seen: list[int] = []

    snap_end_epoch = int(
        datetime.strptime(target_date, "%Y-%m-%d")
        .replace(hour=23, minute=59, second=59, tzinfo=timezone.utc)
        .timestamp()
    )

    for row in rating_rows:
        cc = row["country_code"].strip().upper()
        user = row["username"].strip().lower()
        if (cc, user) in seen_player_keys:
            continue
        seen_player_keys.add((cc, user))

        for tc in TIME_CONTROLS:
            r_val = _to_int(row.get(f"{tc}_rating"))
            if not _is_valid_elo(r_val):
                continue
            assert r_val is not None
            wins = _to_int(row.get(f"{tc}_wins")) or 0
            losses = _to_int(row.get(f"{tc}_losses")) or 0
            draws = _to_int(row.get(f"{tc}_draws")) or 0
            tot_games = wins + losses + draws
            win_rate = round(100.0 * wins / tot_games, 1) if tot_games > 0 else None
            best_r = _to_int(row.get(f"{tc}_best_rating"))
            best_game_url = (row.get(f"{tc}_best_game_url") or "").strip() or None
            last_epoch = _to_int(row.get(f"{tc}_last_date_epoch"))
            is_active_90d = bool(last_epoch and last_epoch >= snap_end_epoch - 90 * 86400)

            players_by_cc_tc[(cc, tc)].append(
                {
                    "username": user,
                    "rating": r_val,
                    "best_rating": best_r,
                    "total_games": tot_games,
                    "win_rate_pct": win_rate,
                    "is_active_90d": is_active_90d,
                    "profile_url": f"https://www.chess.com/member/{user}",
                    "recent_games_url": f"https://www.chess.com/games/archive/{user}",
                    "best_game_url": best_game_url,
                }
            )
            global_ratings_by_tc[tc].append(r_val)

    # Assemble country summaries, distributions, and top-20 lists
    countries_out: list[dict[str, Any]] = []
    distributions: dict[str, dict[str, list[dict[str, Any]]]] = {}
    top_players: dict[str, dict[str, list[dict[str, Any]]]] = {}

    for c in countries_list:
        cc = c.country_code
        l_row = lists_by_cc.get(cc, {})
        api_listed = _to_int(l_row.get("api_listed_players")) or 0
        api_status = (l_row.get("api_status") or ("ok" if api_listed > 0 else "upstream_error_unknown")).strip().lower()
        is_capped = str(l_row.get("is_capped_10k", "false")).lower() == "true" or api_listed >= 10000
        sampled_total = _to_int(l_row.get("sample_size_fetched")) or 0
        if api_status == "ok" and sampled_total > 0:
            sample_sizes_seen.append(sampled_total)
        pct_pop = round(api_listed * 100.0 / c.population_2024, 6) if c.population_2024 > 0 else 0.0
        per_100k = round(api_listed * 100000.0 / c.population_2024, 2) if c.population_2024 > 0 else 0.0

        all_act = activity_by_cc_tc.get((cc, "all"), [])
        all_gpd = round(sum(all_act) / (len(all_act) * 30.0), 4) if all_act else 0.0

        metrics: dict[str, Any] = {}
        distributions[cc] = {}
        top_players[cc] = {}

        for tc in TIME_CONTROLS:
            plist = players_by_cc_tc.get((cc, tc), [])
            rvals = sorted(p["rating"] for p in plist)
            n = len(rvals)
            tc_act = activity_by_cc_tc.get((cc, tc), [])
            gpd = round(sum(tc_act) / (len(tc_act) * 30.0), 4) if tc_act else 0.0

            if n > 0:
                mean_r = round(sum(rvals) / n, 1)
                median_r = round(_percentile(rvals, 0.5), 1)
                p25_r = round(_percentile(rvals, 0.25), 1)
                p75_r = round(_percentile(rvals, 0.75), 1)
                stddev_r = round(statistics.stdev(rvals), 1) if n > 1 else 0.0
                max_r = max(rvals)
                active_90d = sum(1 for p in plist if p["is_active_90d"])
            else:
                mean_r = median_r = p25_r = p75_r = stddev_r = 0.0
                max_r = 0
                active_90d = 0

            metrics[tc] = {
                "rated_players": n,
                "active_90d_players": active_90d,
                "mean_rating": mean_r,
                "median_rating": median_r,
                "p25_rating": p25_r,
                "p75_rating": p75_r,
                "stddev_rating": stddev_r,
                "max_rating": max_r,
                "games_per_player_per_day": gpd,
                "estimated_listed_games_per_day": round(gpd * api_listed, 1),
            }

            b_counts: dict[str, int] = {bk: 0 for bk in bucket_keys}
            for r in rvals:
                _, bk = assign_elo_bucket(r)
                b_counts[bk] += 1
            distributions[cc][tc] = [
                {
                    "bucket": b.elo_bucket,
                    "order": b.bucket_order,
                    "count": b_counts[b.elo_bucket],
                    "pct": round(100.0 * b_counts[b.elo_bucket] / n, 2) if n > 0 else 0.0,
                }
                for b in buckets
            ]

            sorted_players = sorted(plist, key=lambda p: (-p["rating"], -p["total_games"], p["username"]))[:20]
            top_players[cc][tc] = [
                {
                    "rank": idx,
                    "username": p["username"],
                    "rating": p["rating"],
                    "best_rating": p["best_rating"],
                    "total_games": p["total_games"],
                    "win_rate_pct": p["win_rate_pct"],
                    "profile_url": p["profile_url"],
                    "recent_games_url": p["recent_games_url"],
                    "best_game_url": p["best_game_url"],
                }
                for idx, p in enumerate(sorted_players, start=1)
            ]

        countries_out.append(
            {
                "country_code": cc,
                "iso3_code": c.iso3_code,
                "country_name_en": c.country_name_en,
                "country_name_he": c.country_name_he,
                "region_en": c.region_en,
                "region_he": c.region_he,
                "population_2024": c.population_2024,
                "population_source": c.population_source,
                "flag_emoji": c.flag_emoji,
                "is_israel": cc == "IL",
                "api_status": api_status,
                "api_listed_players": api_listed,
                "is_capped_10k": is_capped,
                "listed_players_pct_population": pct_pop,
                "listed_players_per_100k_pop": per_100k,
                "sampled_players": sampled_total,
                "activity_sampled_players": len(all_act),
                "total_games_per_player_per_day": all_gpd,
                "metrics": metrics,
            }
        )

    # Global benchmark distribution across all live sampled players
    live_countries = [c for c in countries_out if c["api_status"] == "ok" and c["sampled_players"] > 0]
    global_distributions: dict[str, list[dict[str, Any]]] = {}
    global_summary: dict[str, dict[str, Any]] = {}
    for tc in TIME_CONTROLS:
        gvals = sorted(global_ratings_by_tc.get(tc, []))
        gn = len(gvals)
        gb_counts = {bk: 0 for bk in bucket_keys}
        for r in gvals:
            _, bk = assign_elo_bucket(r)
            gb_counts[bk] += 1
        global_distributions[tc] = [
            {
                "bucket": b.elo_bucket,
                "order": b.bucket_order,
                "count": gb_counts[b.elo_bucket],
                "pct": round(100.0 * gb_counts[b.elo_bucket] / gn, 2) if gn > 0 else 0.0,
            }
            for b in buckets
        ]
        all_tc_gpd = [c["metrics"][tc]["games_per_player_per_day"] for c in live_countries]
        global_summary[tc] = {
            "rated_players": gn,
            "mean_rating": round(sum(gvals) / gn, 1) if gn else 0.0,
            "median_rating": round(_percentile(gvals, 0.5), 1) if gn else 0.0,
            "avg_games_per_player_per_day": round(sum(all_tc_gpd) / len(all_tc_gpd), 4) if all_tc_gpd else 0.0,
        }

    # Update daily trends history (preserving earlier snapshots if present)
    trends_map = _load_existing_trends()
    trends_map[target_date] = {
        "snapshot_date": target_date,
        "countries": len(live_countries),
        "total_sampled_players": sum(c["sampled_players"] for c in live_countries),
        "rapid_mean": global_summary["rapid"]["mean_rating"],
        "rapid_median": global_summary["rapid"]["median_rating"],
        "rapid_gpd": global_summary["rapid"]["avg_games_per_player_per_day"],
        "blitz_mean": global_summary["blitz"]["mean_rating"],
        "blitz_median": global_summary["blitz"]["median_rating"],
        "blitz_gpd": global_summary["blitz"]["avg_games_per_player_per_day"],
        "bullet_mean": global_summary["bullet"]["mean_rating"],
        "bullet_median": global_summary["bullet"]["median_rating"],
        "bullet_gpd": global_summary["bullet"]["avg_games_per_player_per_day"],
    }
    daily_trends = [trends_map[k] for k in sorted(trends_map)]

    return {
        "metadata": {
            "snapshot_date": target_date,
            "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "source_mode": "local_chess_com_api_snapshot",
            "api_base_url": "https://api.chess.com/pub/",
            "population_source": "World Bank SP.POP.TOTL / UN WPP 2024",
            "country_count": len(countries_out),
            "live_country_count": len(live_countries),
            "total_sampled_players": sum(c["sampled_players"] for c in live_countries),
            "avg_sample_size_per_country": round(sum(sample_sizes_seen) / len(sample_sizes_seen), 1) if sample_sizes_seen else 0.0,
            "games_sample_size_avg": round(
                sum(c["activity_sampled_players"] for c in live_countries) / len(live_countries), 1
            )
            if live_countries
            else 0.0,
            "api_player_list_cap": 10000,
        },
        "elo_buckets": [
            {
                "bucket": b.elo_bucket,
                "order": b.bucket_order,
                "label_en": b.label_en,
                "label_he": b.label_he,
            }
            for b in buckets
        ],
        "global_summary": global_summary,
        "global_distributions": global_distributions,
        "countries": countries_out,
        "distributions": distributions,
        "top_players": top_players,
        "daily_trends": daily_trends,
    }


def build_from_databricks() -> dict[str, Any]:
    """Reads directly from Databricks Gold Marts (workspace.chess_com_dev.mart_*)."""
    from databricks import sql as dbsql

    host = os.getenv("DATABRICKS_HOST", "").strip().replace("https://", "").replace("http://", "").rstrip("/")
    http_path = os.getenv("DATABRICKS_HTTP_PATH", "").strip()
    token = os.getenv("DATABRICKS_TOKEN", "").strip()
    catalog = os.getenv("DATABRICKS_CATALOG", "workspace").strip()
    schema = os.getenv("DATABRICKS_SCHEMA", "chess_com_dev").strip()

    if not (host and http_path and token):
        raise RuntimeError("Databricks credentials missing; use --source local or configure .env / Secrets.")

    countries_map = load_countries_map()
    buckets = load_elo_buckets()

    with dbsql.connect(server_hostname=host, http_path=http_path, access_token=token) as conn:
        with conn.cursor() as cur:
            cur.execute(f"SELECT MAX(snapshot_date) FROM {catalog}.{schema}.mart_country_summary")
            max_date_val = cur.fetchone()[0]
            if not max_date_val:
                raise RuntimeError("mart_country_summary is empty.")
            target_date = str(max_date_val)

            cur.execute(
                f"""
                SELECT country_code, api_status
                FROM (
                    SELECT
                        country_code,
                        api_status,
                        ROW_NUMBER() OVER (PARTITION BY country_code ORDER BY ingested_at DESC) AS rn
                    FROM {catalog}.{schema}.stg_chess__country_player_lists
                    WHERE snapshot_date = '{target_date}'
                ) AS l
                WHERE l.rn = 1
                """
            )
            status_by_cc = {str(r[0]).upper(): str(r[1] or "ok").lower() for r in cur.fetchall()}

            cur.execute(
                f"""
                SELECT country_code, time_control, api_listed_players, is_country_list_capped,
                       sampled_players_total, rated_players_count, active_90d_count,
                       listed_players_pct_population, listed_players_per_100k_pop,
                       mean_rating, median_rating, p25_rating, p75_rating, stddev_rating,
                       max_sampled_rating, sampled_activity_players,
                       sampled_games_per_player_per_day, estimated_listed_games_per_day
                FROM {catalog}.{schema}.mart_country_summary
                WHERE snapshot_date = '{target_date}'
                """
            )
            summary_rows = cur.fetchall()

            cur.execute(
                f"""
                SELECT country_code, time_control, elo_bucket, bucket_order, player_count, player_pct
                FROM {catalog}.{schema}.mart_country_elo_distribution
                WHERE snapshot_date = '{target_date}'
                ORDER BY country_code, time_control, bucket_order
                """
            )
            dist_rows = cur.fetchall()

            cur.execute(
                f"""
                SELECT country_code, time_control, rank_in_country, username, rating, best_rating,
                       total_games, win_rate_pct, profile_url, recent_games_url, best_game_url
                FROM {catalog}.{schema}.mart_country_top_players
                WHERE snapshot_date = '{target_date}'
                ORDER BY country_code, time_control, rank_in_country
                """
            )
            top_rows = cur.fetchall()

            cur.execute(
                f"""
                SELECT snapshot_date, time_control, countries_reported, total_rated_players,
                       weighted_global_mean_rating, avg_country_median_rating, avg_games_per_player_per_day
                FROM {catalog}.{schema}.mart_daily_trends
                ORDER BY snapshot_date ASC, time_control ASC
                """
            )
            trend_rows = cur.fetchall()

    by_cc: dict[str, dict[str, Any]] = {}
    for r in summary_rows:
        cc = r[0]
        tc = r[1]
        c_info: CountryInfo = countries_map[cc]
        if cc not in by_cc:
            by_cc[cc] = {
                "country_code": cc,
                "iso3_code": c_info.iso3_code,
                "country_name_en": c_info.country_name_en,
                "country_name_he": c_info.country_name_he,
                "region_en": c_info.region_en,
                "region_he": c_info.region_he,
                "population_2024": c_info.population_2024,
                "population_source": c_info.population_source,
                "flag_emoji": c_info.flag_emoji,
                "is_israel": cc == "IL",
                "api_status": status_by_cc.get(cc, "ok"),
                "api_listed_players": int(r[2]),
                "is_capped_10k": bool(r[3]),
                "sampled_players": int(r[4]),
                "listed_players_pct_population": float(r[7] or 0.0),
                "listed_players_per_100k_pop": float(r[8] or 0.0),
                "activity_sampled_players": int(r[15] or 0),
                "total_games_per_player_per_day": 0.0,
                "metrics": {},
            }
        gpd = float(r[16] or 0.0)
        by_cc[cc]["total_games_per_player_per_day"] = round(by_cc[cc]["total_games_per_player_per_day"] + gpd, 4)
        by_cc[cc]["metrics"][tc] = {
            "rated_players": int(r[5]),
            "active_90d_players": int(r[6] or 0),
            "mean_rating": float(r[9] or 0.0),
            "median_rating": float(r[10] or 0.0),
            "p25_rating": float(r[11] or 0.0),
            "p75_rating": float(r[12] or 0.0),
            "stddev_rating": float(r[13] or 0.0),
            "max_rating": int(r[14] or 0),
            "games_per_player_per_day": gpd,
            "estimated_listed_games_per_day": float(r[17] or 0.0),
        }

    distributions: dict[str, dict[str, list[dict[str, Any]]]] = defaultdict(lambda: defaultdict(list))
    global_counts: dict[str, dict[str, int]] = {tc: {b.elo_bucket: 0 for b in buckets} for tc in TIME_CONTROLS}
    for cc, tc, bkt, b_ord, cnt, pct in dist_rows:
        distributions[cc][tc].append({"bucket": bkt, "order": int(b_ord), "count": int(cnt), "pct": float(pct)})
        if tc in global_counts and bkt in global_counts[tc]:
            global_counts[tc][bkt] += int(cnt)

    global_distributions: dict[str, list[dict[str, Any]]] = {}
    for tc in TIME_CONTROLS:
        tot = sum(global_counts[tc].values())
        global_distributions[tc] = [
            {
                "bucket": b.elo_bucket,
                "order": b.bucket_order,
                "count": global_counts[tc][b.elo_bucket],
                "pct": round(100.0 * global_counts[tc][b.elo_bucket] / tot, 2) if tot > 0 else 0.0,
            }
            for b in buckets
        ]

    top_players: dict[str, dict[str, list[dict[str, Any]]]] = defaultdict(lambda: defaultdict(list))
    for cc, tc, rank, user, r_val, best_r, tot_g, wr, p_url, rg_url, bg_url in top_rows:
        top_players[cc][tc].append(
            {
                "rank": int(rank),
                "username": user,
                "rating": int(r_val),
                "best_rating": int(best_r) if best_r is not None else None,
                "total_games": int(tot_g or 0),
                "win_rate_pct": float(wr) if wr is not None else None,
                "profile_url": p_url,
                "recent_games_url": rg_url,
                "best_game_url": bg_url,
            }
        )

    trends_by_date: dict[str, dict[str, Any]] = {}
    for sd, tc, c_cnt, tot_r, w_mean, avg_med, avg_gpd in trend_rows:
        sd_str = str(sd)
        entry = trends_by_date.setdefault(
            sd_str, {"snapshot_date": sd_str, "countries": int(c_cnt), "total_sampled_players": 0}
        )
        entry[f"{tc}_mean"] = float(w_mean or 0.0)
        entry[f"{tc}_median"] = float(avg_med or 0.0)
        entry[f"{tc}_gpd"] = float(avg_gpd or 0.0)

    zero_tc_metric = {
        "rated_players": 0,
        "active_90d_players": 0,
        "mean_rating": 0.0,
        "median_rating": 0.0,
        "p25_rating": 0.0,
        "p75_rating": 0.0,
        "stddev_rating": 0.0,
        "max_rating": 0,
        "games_per_player_per_day": 0.0,
        "estimated_listed_games_per_day": 0.0,
    }
    countries_out: list[dict[str, Any]] = []
    for c in load_countries():
        cc = c.country_code
        if cc in by_cc:
            countries_out.append(by_cc[cc])
        else:
            api_st = status_by_cc.get(cc, "upstream_error_unknown")
            if api_st == "ok":
                api_st = "upstream_error_unknown"
            countries_out.append(
                {
                    "country_code": cc,
                    "iso3_code": c.iso3_code,
                    "country_name_en": c.country_name_en,
                    "country_name_he": c.country_name_he,
                    "region_en": c.region_en,
                    "region_he": c.region_he,
                    "population_2024": c.population_2024,
                    "population_source": c.population_source,
                    "flag_emoji": c.flag_emoji,
                    "is_israel": cc == "IL",
                    "api_status": api_st,
                    "api_listed_players": 0,
                    "is_capped_10k": False,
                    "sampled_players": 0,
                    "listed_players_pct_population": 0.0,
                    "listed_players_per_100k_pop": 0.0,
                    "activity_sampled_players": 0,
                    "total_games_per_player_per_day": 0.0,
                    "metrics": {tc: dict(zero_tc_metric) for tc in TIME_CONTROLS},
                }
            )
            for tc in TIME_CONTROLS:
                distributions[cc].setdefault(tc, [])
                top_players[cc].setdefault(tc, [])

    live_countries = [c for c in countries_out if c["api_status"] == "ok" and c["sampled_players"] > 0]
    global_summary = {}
    for tc in TIME_CONTROLS:
        latest_t = trends_by_date.get(target_date, {})
        global_summary[tc] = {
            "rated_players": sum(c["metrics"].get(tc, {}).get("rated_players", 0) for c in live_countries),
            "mean_rating": latest_t.get(f"{tc}_mean", 0.0),
            "median_rating": latest_t.get(f"{tc}_median", 0.0),
            "avg_games_per_player_per_day": latest_t.get(f"{tc}_gpd", 0.0),
        }

    return {
        "metadata": {
            "snapshot_date": target_date,
            "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "source_mode": "databricks_gold_marts",
            "api_base_url": "https://api.chess.com/pub/",
            "population_source": "World Bank SP.POP.TOTL / UN WPP 2024",
            "country_count": len(countries_out),
            "live_country_count": len(live_countries),
            "total_sampled_players": sum(c["sampled_players"] for c in live_countries),
            "avg_sample_size_per_country": round(
                sum(c["sampled_players"] for c in live_countries) / len(live_countries), 1
            )
            if live_countries
            else 0.0,
            "games_sample_size_avg": round(
                sum(c["activity_sampled_players"] for c in live_countries) / len(live_countries), 1
            )
            if live_countries
            else 0.0,
            "api_player_list_cap": 10000,
        },
        "elo_buckets": [
            {"bucket": b.elo_bucket, "order": b.bucket_order, "label_en": b.label_en, "label_he": b.label_he}
            for b in buckets
        ],
        "global_summary": global_summary,
        "global_distributions": global_distributions,
        "countries": countries_out,
        "distributions": {k: dict(v) for k, v in distributions.items()},
        "top_players": {k: dict(v) for k, v in top_players.items()},
        "daily_trends": [trends_by_date[k] for k in sorted(trends_by_date)],
    }


def build_lakeview_spec(catalog: str = "workspace", schema: str = "chess_com_dev") -> dict[str, Any]:
    """Builds a portable Databricks AI/BI (Lakeview) dashboard specification."""
    return {
        "datasets": [
            {
                "name": "country_leaderboard",
                "displayName": "Country Leaderboard",
                "query": (
                    f"SELECT snapshot_date, country_code, country_name_en, time_control, "
                    f"api_listed_players, is_country_list_capped, listed_players_pct_population, "
                    f"sampled_players_total, rated_players_count, mean_rating, median_rating, "
                    f"p25_rating, p75_rating, sampled_games_per_player_per_day "
                    f"FROM {catalog}.{schema}.mart_country_summary "
                    f"WHERE snapshot_date = (SELECT MAX(snapshot_date) FROM {catalog}.{schema}.mart_country_summary) "
                    f"ORDER BY time_control, mean_rating DESC"
                ),
            },
            {
                "name": "elo_distribution",
                "displayName": "Elo Distribution",
                "query": (
                    f"SELECT country_code, time_control, bucket_order, elo_bucket, player_count, player_pct "
                    f"FROM {catalog}.{schema}.mart_country_elo_distribution "
                    f"WHERE snapshot_date = (SELECT MAX(snapshot_date) FROM {catalog}.{schema}.mart_country_elo_distribution) "
                    f"ORDER BY country_code, time_control, bucket_order"
                ),
            },
            {
                "name": "top_players",
                "displayName": "Top 20 Sampled Players",
                "query": (
                    f"SELECT country_code, time_control, rank_in_country, username, rating, "
                    f"best_rating, total_games, win_rate_pct, recent_games_url "
                    f"FROM {catalog}.{schema}.mart_country_top_players "
                    f"WHERE snapshot_date = (SELECT MAX(snapshot_date) FROM {catalog}.{schema}.mart_country_top_players) "
                    f"ORDER BY country_code, time_control, rank_in_country"
                ),
            },
        ],
        "pages": [
            {
                "name": "global_overview",
                "displayName": "Chess.com Country Overview",
                "layout": [],
            }
        ],
    }


def main() -> int:
    load_dotenv(REPO_ROOT / ".env", override=False)
    parser = argparse.ArgumentParser(description="Build static dashboard marts & Lakeview spec")
    parser.add_argument("--source", choices=["local", "databricks"], default="local")
    parser.add_argument("--snapshot-date", default=None, help="Optional YYYY-MM-DD (local mode only)")
    args = parser.parse_args()

    if args.source == "databricks":
        payload = build_from_databricks()
    else:
        payload = build_from_local(snapshot_date=args.snapshot_date)

    WEB_DATA_DIR.mkdir(parents=True, exist_ok=True)
    json_text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    OUT_JS.write_text(f"window.CHESS_MARTS = {json_text};\n", encoding="utf-8")

    catalog = os.getenv("DATABRICKS_CATALOG", "workspace").strip()
    schema = os.getenv("DATABRICKS_SCHEMA", "chess_com_dev").strip()
    LVDASH_PATH.parent.mkdir(parents=True, exist_ok=True)
    LVDASH_PATH.write_text(json.dumps(build_lakeview_spec(catalog, schema), indent=2), encoding="utf-8")

    print(
        f"[build_dashboards] Wrote {OUT_JS} ({OUT_JS.stat().st_size / 1024:.1f} KB), "
        f"{OUT_JSON.name}, and {LVDASH_PATH.name} "
        f"(snapshot={payload['metadata']['snapshot_date']}, countries={payload['metadata']['country_count']}, "
        f"sampled={payload['metadata']['total_sampled_players']}).",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

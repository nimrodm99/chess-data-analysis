"""Single source of truth for tracked countries, loaded directly from seeds/seed_countries.csv."""

from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SEED_COUNTRIES_PATH = REPO_ROOT / "seeds" / "seed_countries.csv"
SEED_ELO_BUCKETS_PATH = REPO_ROOT / "seeds" / "seed_elo_buckets.csv"


@dataclass(frozen=True)
class CountryInfo:
    country_code: str
    iso3_code: str
    iso_numeric: str
    country_name_en: str
    country_name_he: str
    region_en: str
    region_he: str
    population_2024: int
    population_source: str
    flag_emoji: str


@dataclass(frozen=True)
class EloBucket:
    bucket_order: int
    elo_bucket: str
    min_elo: int
    max_elo: int
    label_en: str
    label_he: str


def load_countries(csv_path: Path = SEED_COUNTRIES_PATH) -> list[CountryInfo]:
    countries: list[CountryInfo] = []
    with csv_path.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            countries.append(
                CountryInfo(
                    country_code=row["country_code"].strip().upper(),
                    iso3_code=row["iso3_code"].strip().upper(),
                    iso_numeric=row["iso_numeric"].strip().zfill(3),
                    country_name_en=row["country_name_en"].strip(),
                    country_name_he=row["country_name_he"].strip(),
                    region_en=row["region_en"].strip(),
                    region_he=row["region_he"].strip(),
                    population_2024=int(row["population_2024"]),
                    population_source=row["population_source"].strip(),
                    flag_emoji=row["flag_emoji"].strip(),
                )
            )
    return countries


def load_countries_map(csv_path: Path = SEED_COUNTRIES_PATH) -> dict[str, CountryInfo]:
    return {c.country_code: c for c in load_countries(csv_path)}


def load_elo_buckets(csv_path: Path = SEED_ELO_BUCKETS_PATH) -> list[EloBucket]:
    buckets: list[EloBucket] = []
    with csv_path.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            buckets.append(
                EloBucket(
                    bucket_order=int(row["bucket_order"]),
                    elo_bucket=row["elo_bucket"].strip(),
                    min_elo=int(row["min_elo"]),
                    max_elo=int(row["max_elo"]),
                    label_en=row["label_en"].strip(),
                    label_he=row["label_he"].strip(),
                )
            )
    buckets.sort(key=lambda b: b.bucket_order)
    return buckets


def assign_elo_bucket(rating: int) -> tuple[int, str]:
    if rating < 800:
        return (1, "<800")
    if rating < 1000:
        return (2, "800-999")
    if rating < 1200:
        return (3, "1000-1199")
    if rating < 1400:
        return (4, "1200-1399")
    if rating < 1600:
        return (5, "1400-1599")
    if rating < 1800:
        return (6, "1600-1799")
    if rating < 2000:
        return (7, "1800-1999")
    if rating < 2200:
        return (8, "2000-2199")
    return (9, "2200+")

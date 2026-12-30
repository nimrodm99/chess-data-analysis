"""Detailed statistical methodology, data provenance, and known limitations."""

# Methodology & Known Limitations — Chess.com Data Analysis

## 1. Data Sources & Attribution
- **Chess Data:** Free public [Chess.com Published Data API](https://www.chess.com/news/view/published-data-api) (`https://api.chess.com/pub/`).
  - Country player lists: `GET /pub/country/{code}/players`
  - Player rating & record stats: `GET /pub/player/{username}/stats`
  - Monthly game archives: `GET /pub/player/{username}/games/{YYYY}/{MM}`
  - All requests include a descriptive `User-Agent`, HTTP keep-alive session pooling, adaptive rate limiting, and exponential backoff with jitter on `429` (`Retry-After`) and `5xx` responses.
- **Population Data:** 2024 national population figures from open-data **World Bank (`SP.POP.TOTL`) / UN World Population Prospects 2024**, stored in [`seeds/seed_countries.csv`](../seeds/seed_countries.csv).
- **World Map Geometry:** Public-domain Natural Earth 1:110m boundaries (`world-atlas@2/countries-110m.json`), converted offline into `docs/dashboard/data/world_geo.js`.

## 2. Tracked Scope
- **36 countries** across all inhabited regions: 35 major chess/population nations plus **Israel (`IL`)**.
  - Middle East (2): `IL`, `TR`
  - Americas (7): `US`, `CA`, `MX`, `BR`, `AR`, `CO`, `PE`
  - Europe (14): `GB`, `DE`, `FR`, `ES`, `IT`, `PL`, `UA`, `RU`, `NL`, `NO`, `SE`, `AM`, `AZ`, `HU`
  - Asia & Oceania (10): `IN`, `CN`, `ID`, `PH`, `VN`, `JP`, `KR`, `UZ`, `KZ`, `AU`
  - Africa (3): `EG`, `ZA`, `NG`
- **Time Controls:** Rapid, Blitz, and Bullet.

## 3. Known Limitations (Must Be Disclosed With Every Chart)

### 3.1 The 10,000-Player Country List Cap (Sample, Not Census)
Chess.com's `/pub/country/{code}/players` endpoint returns at most the **first 10,000 usernames** per country. Large chess nations (e.g., US, India, Russia, Germany, Brazil, UK, Israel) exceed 10,000 accounts.
- **Implication 1:** Every rating metric (mean, median, IQR, Elo distribution, games/day) is a **statistical sample**, not a full national census.
- **Implication 2:** `"Players % of Population"` (`api_listed_players / population_2024 * 100`) is strictly a **lower bound (`≥`)** for any country marked **`10K CAP`**. Small nations whose player list is below 10,000 reflect all API-listed accounts under that country flag.

### 3.2 User-Chosen Country Flag (Not Verified Residence)
The country flag on a Chess.com profile is **self-selected by the user** and is not verified physical residence, citizenship, or IP geolocation. Diaspora communities, travelers, and heritage choices affect national attribution.

### 3.3 No Official Country Leaderboard API (Sampled Top 20)
The public Chess.com API does **not** provide a per-country leaderboard endpoint. The **Top 20** table for each country and time control is computed solely by sorting the **daily sampled players** by current rating (`rating DESC, total_games DESC, username ASC`). Well-known Grandmasters or titled players only appear on days when they are randomly selected into the sample.

### 3.4 Upstream API Error `code: 3024` on Mega-Countries (`US`, `IN`)
During live ingestion testing on December 30, 2026, Chess.com's `/pub/country/{code}/players` endpoint returned **`HTTP 404 {"code": 3024, "message": "An internal error has occurred..."}`** for the United States (`US`) and India (`IN`), while all other **34 tracked countries (including Israel)** returned `200 OK` (`10,000` players each). The corresponding `/pub/country/{code}/clubs` endpoints also returned `404`/`500` upstream.
- Rather than fabricating or substituting unverified data, the pipeline records `api_status = "upstream_error_3024"` in Bronze/Silver and excludes non-live nations from map color scales and global averages.
- Both countries remain in the 36-country configuration and are automatically retried daily in GitHub Actions so they seamlessly rejoin the live dashboard whenever Chess.com restores the endpoint.

## 4. Sampling & Calculation Methodology
1. **Deterministic Daily Sampling:** For each `(snapshot_date, country_code)`, the pipeline samples usernames using Python's `random.Random(f"{snapshot_date}:{country_code}")`. Re-running the same date produces the exact same sample for reproducibility and idempotency.
2. **Default Daily Production Sample:** `200` players/country for `/stats` (`7,200` total players/day) and `40` players/country for `/games/{YYYY}/{MM}` (`1,440` players/day).
3. **Elo Validity & Cleansing (Silver Layer):** Ratings outside `[100, 3500]` are tagged `implausible_rating` and excluded from Gold facts and aggregations; missing ratings in a specific time control are tagged `unrated_in_time_control`.
4. **Unbiased Games/Day Calculation:** For each sampled player in the games subsample, the pipeline counts deduplicated games ending within the rolling **30-day window** ending on `snapshot_date 23:59:59 UTC` (fetching the prior month's archive whenever the window spans two calendar months). Crucially, **zero-game players remain in the denominator**, so:
   ```text
   sampled_games_per_player_per_day = sum(games_last_30d) / (sampled_activity_players * 30)
   ```
5. **Elo Distribution Buckets:** 9 ordered buckets (`<800`, `800-999`, `1000-1199`, `1200-1399`, `1400-1599`, `1600-1799`, `1800-1999`, `2000-2199`, `2200+`) enforced by `dbt` test `assert_elo_distribution_sums_to_100_pct.sql` (`99.5%–100.5%`).
6. **Recent Games Links:** Every Top-20 player row links directly to `https://www.chess.com/games/archive/{username}` (public games archive) and `https://www.chess.com/member/{username}` (public profile).

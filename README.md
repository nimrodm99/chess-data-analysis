# Chess.com Global Data Analysis (`Databricks` + `dbt` + Bilingual Dashboard)

An end-to-end **daily batch Data Engineering project** analyzing player ratings, Elo distributions, population penetration, activity rates, and top sampled players across **36 countries (35 major chess/population nations + Israel)** using the free public **Chess.com API**, **Databricks Free Edition** (Unity Catalog + Delta Lake), **dbt Core** (`dbt-databricks`), and a zero-login bilingual (**English / עברית**) chess-themed web dashboard.

[![CI](https://github.com/nimrodm99/chess-data-analysis/actions/workflows/ci.yml/badge.svg)](https://github.com/nimrodm99/chess-data-analysis/actions/workflows/ci.yml)

---

## Key Highlights at a Glance

- **Automated Daily Ingestion & Idempotent Bronze Lakehouse:** Polls the public Chess.com API (`https://api.chess.com/pub/`) with a descriptive `User-Agent`, HTTP keep-alive pooling, adaptive rate limiting, and `SHA-256` content-addressed Delta loading into `workspace.chess_com_dev`.
- **Full Medallion + Kimball `dbt` Warehouse:** Transforms 4 immutable Bronze tables through typed Staging & Silver cleansing models (`[100, 3500]` Elo validity, unbiased 30-day rolling games/day keeping 0-game players in the denominator) into a Star Schema (`dim_country`, `dim_date`, `dim_time_control`, SCD Type 2 `snap_countries`, incremental Delta `MERGE` facts) and 4 analytical Gold marts.
- **Initial Live Snapshot (`2026-12-30`, Bootstrap Sample `60` ratings / `15` activity per country):**
  - **34 / 36 live countries** (`2,040` sampled players, `1,892` Rapid-rated, `1,308` Blitz-rated, `1,101` Bullet-rated, `510` unbiased 30-day activity rows).
  - **Global Sample Mean / Median Elo:** Rapid **`582.6` / `470.0`** · Blitz **`527.4` / `417.5`** · Bullet **`464.6` / `373.0`** · Avg Rapid activity: **`1.35` games/player/day**.
  - **Israel (`IL`) Snapshot:** Rank **`#26 / 34`** live nations by Rapid mean (`523.6` mean, `480.0` median, `2.29` Rapid games/player/day, Blitz peak sampled player `2443`, listed population share `≥0.1003%`).
  - **Daily Production Default:** GitHub Actions (`daily-ingest.yml`) defaults to **`200` players/country** for ratings (`7,200`/day) and **`40` players/country** for rolling 30-day games/day (`1,440`/day).
- **Chess-Themed Bilingual Public Dashboard (`EN / עברית`):** Obsidian & ivory dark theme by default (+ light marble theme toggle), Tournament Gold (`#d4af37`) accent, inline Staunton SVG piece icons, repeating chessboard ribbon motifs, offline Natural Earth world map (`world_geo.js`), interactive country drilldown, 9-bucket Elo histogram vs global average, Top-20 sampled players with direct Chess.com archive links, mobile & orientation-change responsive.
- **Transparent Upstream Quality Handling:** Cleanly tracks `api_status` in Bronze/Silver/UI so mega-countries returning Chess.com upstream error `3024` (`US`, `IN` as of `2026-12-30`) never distort map color ramps or global averages and automatically rejoin when Chess.com restores the endpoint.
- **Automated CI & Mandatory Dashboard Regression Checks:** Every change and daily refresh runs `pytest` (unit + dashboard regression suite), offline `dbt parse --target ci --show-all-deprecations`, and `sqlfluff lint` without requiring cloud secrets.

---

## Architecture & Pipeline Lineage

```mermaid
flowchart LR
    subgraph Source["Public Open APIs"]
        CHESS["Chess.com Public API<br/>(api.chess.com/pub/)"]
        POP["World Bank SP.POP.TOTL /<br/>UN WPP 2024 (seed_countries.csv)"]
    end

    subgraph Actions["GitHub Actions (Daily 04:00 UTC + CI)"]
        ING["scripts/ingest_daily.py<br/>(Serial Keep-Alive + Backoff + SHA-256)"]
        CI["Offline CI & Regression Gate<br/>(Pytest + dbt parse + SQLFluff)"]
    end

    subgraph Databricks["Databricks Free Edition (workspace.chess_com_dev)"]
        VOL["UC Volume: raw_landing"]
        BRZ["Bronze (4 Immutable Delta Tables)<br/>country_player_lists · player_ratings<br/>player_games_activity · player_recent_games"]
        SLV["Silver (dbt Staging & Intermediate)<br/>api_status · Elo bounds [100,3500]<br/>unbiased 30d games/day"]
        GLD["Gold Core (Star Schema + SCD2)<br/>dim_country · dim_date · dim_time_control<br/>snap_countries · incremental MERGE facts"]
        MRT["Gold Analytics Marts<br/>mart_country_summary · mart_country_elo_distribution<br/>mart_country_top_players · mart_daily_trends"]
    end

    subgraph Web["Public Static Serving ($0, No Login)"]
        PAGES["Interactive Bilingual Dashboard<br/>docs/dashboard/index.html<br/>(GitHub Pages / Cloudflare Pages)"]
        PDF["Technical Documentation PDF<br/>docs/technical-documentation.pdf"]
    end

    CHESS --> ING
    POP --> SLV
    ING --> VOL
    VOL --> BRZ
    BRZ --> SLV
    SLV --> GLD
    GLD --> MRT
    MRT --> PAGES
    ING --> CI
    CI --> PAGES
    MRT --> PDF
```

---

## Dashboard Preview

### 1. Dark Mode (Default) — English (`LTR`)
![Dashboard Dark English](docs/images/dashboard_dark_en.png)

### 2. Light Mode — Hebrew (`RTL`)
![Dashboard Light Hebrew](docs/images/dashboard_light_he.png)

### 3. Mobile Responsive Portrait (`390×844`)
![Dashboard Mobile](docs/images/dashboard_mobile.png)

---

## Known Limitations (Prominently Documented on the Dashboard)

1. **10,000-Player API Cap (Sample, Not Census):** `/pub/country/{code}/players` returns at most the first **10,000 usernames** per country. Every rating, Elo distribution, and activity rate is a **statistical sample** — not a full national census. For capped nations (`10K CAP`), `"Players % of Population"` is strictly a **lower bound (`≥`)**. *(Note: empirical sampling shows these first 10,000 accounts skew toward casual/beginner ratings compared with tournament chess pools.)*
2. **Self-Selected Country Flag:** The profile flag is chosen voluntarily by each user and is not verified residence or citizenship.
3. **Sampled Top-20 Ranking (No Official Leaderboard):** The public API has no per-country leaderboard endpoint. The Top-20 list sorts only the players sampled on that day by current rating, with direct links to each player's public game archive (`https://www.chess.com/games/archive/{username}`).
4. **Upstream Chess.com API Error `3024` (`US`, `IN`):** On `2026-12-30`, Chess.com's `/pub/country/US/players` and `/pub/country/IN/players` returned `HTTP 404 {"code": 3024, "message": "An internal error has occurred..."}`. The pipeline records `api_status = "upstream_error_3024"`, excludes them from color ramps/averages, flags them clearly in the table and tooltip, and retries them automatically every day.

Full details: [`docs/methodology-and-limitations.md`](docs/methodology-and-limitations.md).

---

## Repository Structure

```text
chess-com-data-analysis/
├── .github/workflows/
│   ├── ci.yml                 # Offline CI: pytest, regression, dbt parse, SQLFluff
│   ├── daily-ingest.yml       # Daily 04:00 UTC ingestion (200 ratings / 40 activity default)
│   └── pages.yml              # GitHub Pages deployment from docs/
├── data/sample/               # 100-row EXAMPLE_ONLY CSV samples (raw data gitignored)
├── docs/
│   ├── dashboard/             # Bilingual EN/HE interactive dashboard + offline world_geo.js & chess_marts.js
│   ├── images/                # Verified desktop dark EN, light HE, mobile & landscape screenshots
│   ├── methodology-and-limitations.md
│   ├── development-notes.md   # Hebrew development log & engineering trade-offs
│   └── technical-documentation.pdf  # Print-ready Hebrew RTL technical documentation PDF
├── macros/                    # assign_elo_bucket, is_plausible_elo, safe_win_rate_pct
├── models/
│   ├── staging/               # _sources.yml + 4 typed staging views
│   ├── intermediate/          # int_player_ratings_cleansed, int_country_games_activity
│   └── marts/
│       ├── core/              # dim_country, dim_date, dim_time_control, 2 incremental MERGE facts
│       └── analytics/         # mart_country_summary, mart_country_elo_distribution, mart_country_top_players, mart_daily_trends
├── scripts/
│   ├── chess_api.py           # Polite Chess.com API client (User-Agent, keep-alive, backoff, api_status)
│   ├── countries_config.py    # Single source of truth reader for seeds/seed_countries.csv
│   ├── ingest_daily.py        # Deterministic sampler + SHA-256 Databricks Bronze loader
│   ├── build_world_geo.py     # Natural Earth TopoJSON -> offline GeoJSON bundle
│   ├── build_dashboards.py    # Gold marts exporter (local or databricks) + Lakeview spec
│   ├── capture_dashboard_assets.py
│   ├── generate_pdf.py        # Print-ready Hebrew RTL PDF generator
│   ├── run_dbt.py             # .env loader + dbt CLI wrapper
│   └── tests/                 # Unit tests + mandatory dashboard regression checks
├── seeds/                     # seed_countries.csv (36 nations + 2024 pop), seed_elo_buckets.csv (9 tiers)
├── snapshots/                 # snap_countries.sql (SCD Type 2)
├── sql/                       # 4 saved Databricks SQL queries + chess_com_dashboard.lvdash.json
├── tests/                     # 5 singular SQL business-invariant tests + unit test YAML
├── .env.example               # Template env vars (no secrets)
├── .sqlfluff                  # SQLFluff linter config (Databricks dialect + Jinja dbt mock)
├── dbt_project.yml
├── packages.yml
└── profiles.example.yml       # Template dbt profile (`dev` via env_var + offline `ci` target)
```

---

## Chess Blunder Puzzles (`Train by your mistakes` Tab)

The same GitHub Pages site now ships **two clearly separated top-level tabs**:
1. **`Train by your mistakes`** ([`docs/dashboard/train/index.html`](docs/dashboard/train/index.html)) — personal interactive puzzle trainer built from each player's own public Chess.com blunders & mistakes.
2. **`Chess analysis`** ([`docs/dashboard/index.html`](docs/dashboard/index.html)) — the existing 36-country global analysis dashboard (unchanged).

### Trainer Architecture
```text
Chess.com Published-Data API (read-only, nickname only, serial + cached)
  -> Browser Stockfish WASM Web Worker (vendored stockfish.wasm.js + JS fallback)
  -> Puzzle Generator & Quality Filter (blunder >= 200 cp, mistake >= 100 cp, unique best move >= 120 cp gap)
  -> Interactive Board (chess.js + original SVG Staunton glyphs, Slate/Sandstone palette)
  -> Guest Mode (localStorage)  |  Optional Registered Mode (Supabase Postgres + Google Auth + RLS)
  -> Spaced Repetition (wrong -> re-queue, 2x correct -> retire), Daily Goal, 8 Badges & Dual Elo+Puzzles Graph
```

- **Why Supabase instead of Databricks?** Databricks Free Edition stays strictly for the batch analytics warehouse (`Chess analysis` tab). Optional registered user sync is OLTP state, so it uses **Supabase** (Postgres + Auth + strict `auth.uid() = user_id` Row-Level Security in [`supabase/schema.sql`](supabase/schema.sql)).
- **Not affiliated with Chess.com:** Uses public game archives only (never asks for a Chess.com password or login), custom board colors and piece SVGs, and graceful `404` / `429` handling.

### Quick Demo Flow (`chessrelax42`)
1. Open the **`Train by your mistakes`** tab (`https://nimrodm99.github.io/chess-data-analysis/dashboard/train/`).
2. Click **`Try Demo: chessrelax42`** (or type any public Chess.com nickname and choose `1–3` recent months).
3. Watch the serial archive fetch and live Stockfish WASM progress bar generate blunder/mistake puzzles from real games.
4. Play moves on the board (**Hint**, **Show My Mistake**, **Show Solution**, **Next Puzzle**), earn badges, and track both **Chess.com Elo (left axis)** and **Cumulative Puzzles Solved (right axis)** on the toggleable Dual Progress Graph *(correlation does not imply causation)*.

![Chess Blunder Puzzles Trainer](docs/images/trainer_desktop.png)

---

## Setup & Deployment (Zero Cost)

### 1. Local Setup
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt

Copy-Item .env.example .env
Copy-Item profiles.example.yml profiles.yml
# Fill in DATABRICKS_HOST, DATABRICKS_HTTP_PATH, DATABRICKS_TOKEN in .env (never commit .env!)
```

### 2. Databricks Free Edition & GitHub Secrets
1. Create a free workspace at [Databricks Free Edition](https://www.databricks.com/learn/free-edition).
2. Add these **Repository Secrets** in GitHub (`Settings → Secrets and variables → Actions`):
   - `DATABRICKS_HOST` (e.g., `dbc-xxxxxxxx.cloud.databricks.com`)
   - `DATABRICKS_HTTP_PATH` (e.g., `/sql/1.0/warehouses/...`)
   - `DATABRICKS_TOKEN` (Personal Access Token)
3. Once added, `.github/workflows/daily-ingest.yml` automatically loads Bronze Delta tables into `workspace.chess_com_dev`, runs `dbt source freshness` and `dbt build`, exports Gold Marts, runs mandatory regression tests, and commits updated dashboard data. *(Without secrets, the workflow still updates the static dashboard directly from the daily Chess.com API snapshot.)*

### 3. Public Hosting Without Your Personal Name in the URL
- **Option A — Cloudflare Pages (recommended for clean URL):** Connect the repo with build output directory `docs` → published at `https://chess-com-data-analysis.pages.dev/` (no personal username in the address).
- **Option B — GitHub Pages:** Enable Pages with source **GitHub Actions** (`.github/workflows/pages.yml` is already included). Using a GitHub Organization name (e.g., `chess-data-lab`) avoids putting your personal name in the URL.

---

## CI & Regression Checks

Run the exact same validation pipeline locally before any dashboard or SQL change:

```powershell
# 1. Unit tests + mandatory dashboard regression checks
.\.venv\Scripts\python.exe -m pytest scripts/tests/ -v

# 2. Offline dbt DAG & YAML validation (zero warnings, no warehouse secrets required)
Copy-Item profiles.example.yml profiles.yml
.\.venv\Scripts\dbt.exe deps
.\.venv\Scripts\dbt.exe parse --target ci --profiles-dir . --no-partial-parse --show-all-deprecations
Remove-Item profiles.yml

# 3. SQL lint check (Databricks dialect)
.\.venv\Scripts\sqlfluff.exe lint models/ tests/*.sql sql/*.sql

# 4. Regenerate dashboard data, screenshots & technical PDF
.\.venv\Scripts\python.exe scripts/build_dashboards.py --source local
.\.venv\Scripts\python.exe scripts/capture_dashboard_assets.py
.\.venv\Scripts\python.exe scripts/generate_pdf.py
```

---

## Privacy & Security
- Zero tokens, passwords, or `.env`/`profiles.yml` files are committed to git (blocked in `.gitignore`).
- No personal name is hardcoded in the dashboard URLs, source code, or documentation.
- All Chess.com links point strictly to public member profiles and game archives.

# Chess Data Analysis & Blunder Puzzles (`Databricks` + `dbt` + `Stockfish WASM` + `Supabase` + `Vercel`)

An end-to-end **Data Engineering & Interactive Tactical Training Platform** shipped as a unified bilingual (**English / עברית**), installable **PWA** on **Vercel**:

- **Live Site (Vercel — Default Trainer Tab):** [https://chess-data-analysis.vercel.app/](https://chess-data-analysis.vercel.app/) ([`/dashboard/train/`](https://chess-data-analysis.vercel.app/dashboard/train/))
- **Global 36-Country Analytics Dashboard Tab:** [https://chess-data-analysis.vercel.app/dashboard/](https://chess-data-analysis.vercel.app/dashboard/)
- **Technical Documentation & Interview Guide (Hebrew RTL PDF):** [https://chess-data-analysis.vercel.app/technical-documentation.pdf](https://chess-data-analysis.vercel.app/technical-documentation.pdf) ([`docs/technical-documentation.pdf`](docs/technical-documentation.pdf))
- **Bilingual Privacy Policy:** [https://chess-data-analysis.vercel.app/privacy.html](https://chess-data-analysis.vercel.app/privacy.html) ([`docs/privacy.html`](docs/privacy.html))
- **GitHub Repository:** [https://github.com/nimrodm99/chess-data-analysis](https://github.com/nimrodm99/chess-data-analysis)

[![CI](https://github.com/nimrodm99/chess-data-analysis/actions/workflows/ci.yml/badge.svg)](https://github.com/nimrodm99/chess-data-analysis/actions/workflows/ci.yml)

---

## System Overview — One Site, Two Integrated Tabs

### Tab 1 (Default): Personal Blunder Puzzles (`Train by your mistakes`)
- **Zero-Password Public Game Fetch:** Pulls recent monthly archives from the public Chess.com API (`https://api.chess.com/pub/`) by nickname alone using serial cached requests and graceful `404` / `429` handling.
- **Client-Side Stockfish WASM Engine:** Runs vendored `stockfish.wasm` inside a browser **Web Worker** (`$0` backend compute, zero server latency, no `COOP`/`COEP` header lock-in so OAuth redirects work seamlessly).
- **Strict Puzzle Quality Filter (`MultiPV 2`):** Evaluates player turns after opening plies (`ply >= 8`) within playable bounds (`[-350, +600] cp`), requiring a **single uniquely winning move** (`bestEval - secondEval >= 120 cp` or forced mate) and classifying **Blunders (`≥ 200 cp`)** and **Mistakes (`≥ 100 cp`)**.
- **Interactive Staunton Board & Directional Coaching Arrows:** Built with `chess.js` and vendored open-source Staunton SVG pieces, resetting to the pre-move FEN (`fenBefore`) when inspecting mistakes and rendering directional SVG arrows:
  - **Red Arrow:** The mistake/blunder played in the game.
  - **Orange Arrow:** The opponent's immediate punishing threat (`mistakePvUci[0]`).
  - **Green Arrow:** The optimal engine solution.
- **Spoiler-Free Bilingual Explanations, FNV-1a Dedup & Spaced Repetition:** Generates EN/HE tactical explanations (`explainMistake` never leaks `bestSan`), fingerprints positions canonically via 32-bit **FNV-1a** (`fen4|playedUci|bestUci`), re-queues missed puzzles, retires puzzles after `2` consecutive solves, awards `8` badges, tracks daily goals/streaks, and plots a **Dual Progress Graph** (Chess.com Elo vs. cumulative puzzles solved).
- **Guest Mode (`localStorage`) + Optional Registered Sync (`Supabase` + `Google OAuth`):** Works 100% locally out of the box; signing in with Google syncs progress across devices into 4 **Supabase Postgres** tables protected by strict `auth.uid() = user_id` **Row-Level Security (RLS)**, deterministically merging Guest progress into the cloud (`mergeStates()`) with zero data loss.

![Chess Blunder Puzzles Trainer](docs/images/trainer_desktop.png)

---

### Tab 2: Global 36-Country Chess Data Warehouse (`Chess analysis`)
- **Automated Daily Ingestion & Idempotent Bronze Lakehouse:** Polls **36 countries (35 major chess/population nations + Israel `IL`)** via `scripts/ingest_daily.py` using serial HTTP keep-alive (`concurrency=1`), exponential backoff + jitter, `.csv.gz` compression, and `SHA-256` content-addressed Delta loading into **Databricks Free Edition** (`workspace.chess_com_dev`).
- **Full Medallion + Kimball `dbt` Warehouse (`101` Automated Quality Checks):**
  - **Bronze:** 4 immutable `STRING` Delta tables (`country_player_lists`, `player_ratings`, `player_games_activity`, `player_recent_games`) staged via Unity Catalog Volume `raw_landing`.
  - **Silver:** Databricks Serverless ANSI-safe `try_cast` Staging & Intermediate cleansing (`[100, 3500]` Elo validity, unbiased 30-day rolling games/day keeping 0-game sampled players in the denominator).
  - **Gold Core & Analytics Marts:** Kimball Star Schema (`dim_country`, `dim_date`, `dim_time_control`, SCD Type 2 `snap_countries`, incremental Delta `MERGE` facts `fct_player_rating_snapshots` & `fct_country_game_activity`) feeding 4 analytical marts (`mart_country_summary`, `mart_country_elo_distribution`, `mart_country_top_players`, `mart_daily_trends`), validated by **101 passing `dbt` schema, singular SQL, unit, and source-freshness checks**.
- **Initial Live Snapshot (`2026-12-30`) & Daily Production Schedule:**
  - **34 / 36 live countries** (`2,040` bootstrap sampled players; daily GitHub Actions workflow `daily-ingest.yml` runs at `04:00 UTC` with `200` ratings + `40` activity players/country).
  - **Global Sample Mean / Median Elo:** Rapid **`582.6` / `470.0`** · Blitz **`527.4` / `417.5`** · Bullet **`464.6` / `373.0`** · Avg Rapid activity: **`1.35` games/player/day**.
  - **Israel (`IL`) Snapshot:** Rank **`#26 / 34`** live nations by Rapid mean (`523.6` mean, `480.0` median, `2.29` Rapid games/player/day, Blitz peak sampled player `2443`, listed population share `≥0.1003%`).
- **Transparent Upstream Quality Handling:** Explicitly models Chess.com's `10,000`-player API cap (`≥` population lower bounds) and isolates mega-countries returning upstream HTTP 404 `code: 3024` (`US`, `IN`) via `api_status = "upstream_error_3024"` so map color ramps and global averages never distort.

---

## Architecture & OLAP vs. OLTP Separation

- **Databricks Free Edition (`OLAP` Only):** Dedicated exclusively to batch analytical warehousing, `dbt` transformations, and static Gold Mart exports (`chess_marts.json` / `chess_marts.js`) for the 36-country dashboard (`$0` runtime serving cost).
- **Supabase Postgres (`OLTP` Only):** Dedicated exclusively to optional user authentication (**Google OAuth**) and low-latency per-user puzzle state synchronization under strict Postgres **RLS**.

```mermaid
flowchart LR
    subgraph Source["Public Open APIs"]
        CHESS["Chess.com Public API<br/>(api.chess.com/pub/)"]
        POP["World Bank / UN WPP 2024<br/>(seed_countries.csv)"]
    end

    subgraph Actions["GitHub Actions (Daily 04:00 UTC + Offline CI)"]
        ING["scripts/ingest_daily.py<br/>(Serial Keep-Alive + Backoff + SHA-256)"]
        CI["Quality Gate<br/>(Pytest + 101 dbt Checks + SQLFluff)"]
    end

    subgraph Databricks["Databricks Free Edition — OLAP Warehouse"]
        VOL["UC Volume: raw_landing"]
        BRZ["Bronze (4 Immutable Delta Tables)"]
        SLV["Silver (ANSI try_cast + api_status + Unbiased 30d)"]
        GLD["Gold Star Schema + SCD2 + Incremental MERGE"]
        MRT["4 Gold Analytics Marts"]
    end

    subgraph Client["Vercel Static PWA (chess-data-analysis.vercel.app)"]
        TRN["Tab 1 (Default): Blunder Puzzles<br/>Stockfish WASM Worker + chess.js + Threat Arrows"]
        DSH["Tab 2: 36-Country Analytics<br/>Bilingual ECharts + Offline world_geo.js"]
    end

    subgraph OLTP["Optional User Sync — OLTP"]
        SUPA["Supabase Postgres + Google OAuth<br/>4 Tables + Strict auth.uid() = user_id RLS"]
    end

    CHESS --> ING
    POP --> SLV
    ING --> VOL --> BRZ --> SLV --> GLD --> MRT
    ING --> CI --> DSH
    MRT --> DSH
    CHESS --> TRN
    TRN <--> SUPA
```

---

## Dashboard Previews

### 1. Global Analysis — Dark Mode (Default, English `LTR`)
![Dashboard Dark English](docs/images/dashboard_dark_en.png)

### 2. Global Analysis — Light Mode (Hebrew `RTL`)
![Dashboard Light Hebrew](docs/images/dashboard_light_he.png)

### 3. Mobile Responsive Portrait (`390×844`)
![Dashboard Mobile](docs/images/dashboard_mobile.png)

---

## Known Statistical & Upstream Limitations

1. **10,000-Player API Cap (Sample, Not Census):** `/pub/country/{code}/players` returns at most `10,000` usernames per country. Metrics represent a statistical sample, and for `10K CAP` nations `"Players % of Population"` is strictly a **lower bound (`≥`)**.
2. **Self-Selected Country Flag:** Chosen voluntarily by each player on Chess.com (not verified residence or citizenship).
3. **Sampled Top-20 Ranking:** Computed by sorting the daily country sample (`rating DESC, total_games DESC, username ASC`) with direct archive links (`https://www.chess.com/games/archive/{username}`).
4. **Upstream Chess.com Error `3024` (`US`, `IN`):** Tracked via `api_status = "upstream_error_3024"`, excluded from color ramps and global averages, and automatically retried daily.

Full details: [`docs/methodology-and-limitations.md`](docs/methodology-and-limitations.md).

---

## Repository Structure

```text
chess-data-analysis/
├── .github/workflows/
│   ├── ci.yml                 # Offline CI: pytest + UI/trainer regression, dbt parse, SQLFluff
│   ├── daily-ingest.yml       # Daily 04:00 UTC ingestion (200 ratings / 40 activity default)
│   └── pages.yml              # GitHub Pages mirror deployment from docs/
├── data/sample/               # 100-row EXAMPLE_ONLY CSV samples (raw data gitignored)
├── docs/                      # Vercel static outputDirectory (vercel.json trailingSlash: true)
│   ├── index.html             # Root redirect -> dashboard/train/ (default Trainer tab)
│   ├── privacy.html           # Bilingual EN/HE Privacy Policy
│   ├── technical-documentation.pdf  # Comprehensive Hebrew RTL architecture & interview guide PDF
│   ├── dashboard/
│   │   ├── index.html         # Tab 2: 36-country bilingual ECharts analytics dashboard
│   │   ├── manifest.webmanifest, sw.js, pwa-install.js, icons/  # Installable PWA shell
│   │   ├── data/              # Exported chess_marts.js, chess_marts.json & offline world_geo.js
│   │   └── train/             # Tab 1 (Default): Stockfish WASM Blunder Puzzles + Supabase sync
│   ├── images/                # Verified desktop/mobile screenshots for both tabs
│   ├── methodology-and-limitations.md
│   └── development-notes.md
├── macros/                    # assign_elo_bucket, is_plausible_elo, safe_win_rate_pct
├── models/                    # staging/ (4), intermediate/ (2), marts/core/ (5), marts/analytics/ (4)
├── scripts/                   # chess_api.py, ingest_daily.py, build_dashboards.py, generate_pdf.py, run_dbt.py, tests/
├── seeds/                     # seed_countries.csv (36 nations + 2024 pop), seed_elo_buckets.csv (9 tiers)
├── snapshots/                 # snap_countries.sql (SCD Type 2)
├── sql/                       # 4 saved Databricks SQL queries + chess_com_dashboard.lvdash.json
├── supabase/
│   └── schema.sql             # 4 OLTP tables + strict auth.uid() = user_id RLS policies
├── tests/                     # 5 singular SQL business-invariant tests + dbt unit tests
├── .env.example, profiles.example.yml, .sqlfluff, dbt_project.yml, packages.yml
└── vercel.json                # Static Vercel config (outputDirectory: "docs", trailingSlash: true)
```

---

## Setup, Testing & Deployment (`$0` Cost)

### 1. Local Python & `dbt` Environment
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt

Copy-Item .env.example .env
Copy-Item profiles.example.yml profiles.yml
# Fill in DATABRICKS_HOST, DATABRICKS_HTTP_PATH, DATABRICKS_TOKEN in .env (never commit .env!)
```

### 2. Optional Supabase Cloud Sync (`supabase/schema.sql`)
Guest Mode works immediately with zero configuration. To enable cross-device Google OAuth sync:
1. Execute [`supabase/schema.sql`](supabase/schema.sql) in the Supabase SQL Editor (creates `trainer_profiles`, `trainer_puzzles`, `trainer_daily_snapshots`, `trainer_badges` + RLS policies).
2. Enable the **Google** Auth provider in Supabase and configure redirect URLs (`https://chess-data-analysis.vercel.app/dashboard/train/`).
3. Place only the project URL and public publishable/anon key in `docs/dashboard/train/config.js` (**never** commit `service_role` or OAuth client secrets).

### 3. Validation, CI & PDF Generation
```powershell
# 1. Unit tests + mandatory dashboard & trainer regression checks
.\.venv\Scripts\python.exe -m pytest scripts/tests/ -q

# 2. Offline dbt DAG & YAML validation (zero cloud secrets required)
Copy-Item profiles.example.yml profiles.yml
.\.venv\Scripts\dbt.exe deps
.\.venv\Scripts\dbt.exe parse --target ci --profiles-dir . --no-partial-parse --show-all-deprecations
Remove-Item profiles.yml

# 3. SQLFluff lint (Databricks dialect)
.\.venv\Scripts\sqlfluff.exe lint models/ tests/*.sql sql/*.sql

# 4. Regenerate Hebrew RTL technical documentation PDF
.\.venv\Scripts\python.exe scripts/generate_pdf.py
```

---

## Privacy & Security
- `.env`, `profiles.yml`, `.user.yml`, `google_json_secret/`, and `client_secret_*.json` are strictly gitignored and verified by automated secret-scanning tests in `scripts/tests/`.
- Client-side Trainer uses only public Chess.com archives (never asks for Chess.com credentials) and enforces strict Supabase Postgres RLS (`auth.uid() = user_id`) across all user tables.

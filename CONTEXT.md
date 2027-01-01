# CONTEXT.md — chess-com-data-analysis

## 1. מטרת הפרויקט
פרויקט פורטפוליו מלא של Data Engineering בסגנון `israel-housing-dbt-databricks`: צינור נתונים יומי אוטומטי מבוסס **Chess.com Public API** (`https://api.chess.com/pub/`), טעינה אידמפוטנטית ל-**Databricks Free Edition** (Unity Catalog + Delta Lake), מידול **Medallion + Kimball** ב-**dbt Core** (`dbt-databricks`), דשבורד ציבורי דו-לשוני (אנגלית/עברית) בעיצוב שחמט (`docs/dashboard/index.html`), CI ירוק ובדיקות רגרסיה.

## 2. ארכיטקטורה ומבנה קבצים
- **היקף נתונים**: 36 מדינות (35 מדינות שחמט/אוכלוסייה מרכזיות + ישראל `IL`), קצבי Rapid / Blitz / Bullet, נתוני אוכלוסייה פתוחים (World Bank / UN WPP 2024).
- **Bronze** (`scripts/ingest_daily.py` + `scripts/chess_api.py`): דגימה יומית דטרמיניסטית (`200` שחקנים למדינה לדירוג, `40` שחקנים לפעילות 30 יום כולל שחקני 0 משחקים), כיווץ `.csv.gz`, טעינה אידמפוטנטית לפי `SHA-256` ל-4 טבלאות Delta (`bronze_country_player_lists`, `bronze_player_ratings`, `bronze_player_games_activity`, `bronze_player_recent_games`).
- **Silver** (`models/staging/`, `models/intermediate/`, `macros/`, `seeds/`): `seed_countries.csv`, `seed_elo_buckets.csv`, נרמול וסינון Elo חוקי (`[100, 3500]`), ואיגום משחקים/יום ללא הטיית פעילות.
- **Gold Core & Marts** (`models/marts/core/`, `models/marts/analytics/`, `snapshots/`): `dim_country`, `dim_date`, `dim_time_control`, `snap_countries` (`SCD Type 2`), עובדות `incremental merge` (`fct_player_rating_snapshots`, `fct_country_game_activity`), ו-4 מרטים אנליטיים (`mart_country_summary`, `mart_country_elo_distribution`, `mart_country_top_players`, `mart_daily_trends`).
- **דשבורד דו-לשוני וויזואלי** (`docs/dashboard/index.html`): מפת עולם אינטראקטיבית (ECharts + `world_geo.js` אופליין), טבלת מדינות, היסטוגרמת התפלגות Elo מול ממוצע עולמי, טופ-20 עם קישורים ל-`games/archive/{username}`, מצב כהה כברירת מחדל + מצב בהיר, זהב טורניר (`#d4af37`), ומתג `EN / עברית`.
- **מאמן חידות אישי — `Train by your mistakes`** (`docs/dashboard/train/` + `supabase/schema.sql`): טאב נפרד באותו אתר (לצד `Chess analysis`) המושך משחקים פומביים בלבד מ-Chess.com API (ללא סיסמה, בקשות טוריות + cache), מריץ **Stockfish WASM** בדפדפן, מייצר חידות מבלאנדרים (`>=200cp`) וטעויות (`>=100cp`) עם סינון מהלך יחיד מנצח, חזרה מרווחת (2 פתירות -> פרישה), 8 תגים, יעד יומי, גרף כפול (Elo מול חידות מצטברות), מצב אורח (`localStorage`) + סנכרון אופציונלי ב-**Supabase** עם RLS (לא Databricks).
- **CI ובדיקות רגרסיה** (`.github/workflows/ci.yml`, `daily-ingest.yml`, `pages.yml`, `scripts/tests/`): בדיקות יחידה, בדיקות רגרסיה חובה לפני כל עדכון דשבורד, `dbt parse --target ci`, ו-`sqlfluff lint`.

## 3. הרצה ובדיקות
- בדיקות יחידה ורגרסיה: `.\.venv\Scripts\python.exe -m pytest scripts/tests/ -v`
- בדיקת `dbt` אופליין: `python scripts/run_dbt.py parse --target ci` (עם `profiles.example.yml`)
- Lint SQL: `.\.venv\Scripts\sqlfluff.exe lint models/ tests/*.sql sql/*.sql`
- איסוף נתונים מקומי: `.\.venv\Scripts\python.exe scripts/ingest_daily.py --skip-databricks --resume`
- בניית נתוני הדשבורד: `.\.venv\Scripts\python.exe scripts/build_dashboards.py --source local`
- צילומי מסך לדשבורד: `.\.venv\Scripts\python.exe scripts/capture_dashboard_assets.py`

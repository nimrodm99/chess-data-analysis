# CONTEXT.md — Chess Data Analysis & Blunder Puzzles (`chess-data-analysis`)

## 1. מטרת הפרויקט וקישורים חיים
פרויקט דגל משולב של **Data Engineering (Lakehouse OLAP)** ו-**Interactive Client-Side Tactical Trainer (WASM + OLTP Sync)** הפרוס כ-**PWA** דו-לשוני (עברית / אנגלית) ב-**Vercel**:
- **GitHub Repository:** `https://github.com/nimrodm99/chess-data-analysis`
- **Live Site (Vercel — ראשי):** `https://chess-data-analysis.vercel.app/` (מפנה דרך `docs/index.html` לטאב ברירת המחדל `/dashboard/train/`)
- **טאב 1 (ברירת מחדל — פאזלי שחמט מהטעויות שלך):** `https://chess-data-analysis.vercel.app/dashboard/train/`
- **טאב 2 (דשבורד ניתוח 36 מדינות):** `https://chess-data-analysis.vercel.app/dashboard/`
- **מדיניות פרטיות דו-לשונית:** `https://chess-data-analysis.vercel.app/privacy.html`
- **תיעוד טכני ומדריך ראיונות מלא (PDF בעברית RTL):** `https://chess-data-analysis.vercel.app/technical-documentation.pdf` (`docs/technical-documentation.pdf`)

---

## 2. ארכיטקטורה כוללת והפרדת OLAP מול OLTP
המערכת מפרידה באופן ארכיטקטוני חד בין שני עולמות נתונים:
1. **OLAP Analytics Warehouse (`Databricks Free Edition` + `dbt Core`):** משמש **אך ורק** לצינור הנתונים האנליטי היומי של 36 מדינות (35 מדינות מובילות + ישראל `IL`). הנתונים מעובדים ב-Unity Catalog / Delta Lake דרך שכבות Bronze → Silver → Gold ומיוצאים לקובצי JSON/JS סטטיים (`docs/dashboard/data/chess_marts.json` ו-`chess_marts.js`) להצגה ב-ECharts בעלות שרת `$0`.
2. **Client-Side Compute + OLTP User Sync (`Stockfish WASM` + `localStorage` + `Supabase Postgres`):** משמש לטאב האימון האישי. שליפת המשחקים וחישוב ה-Stockfish רצים ב-100% בדפדפן המשתמש (Web Worker), מצב אורח נשמר ב-`localStorage`, ומצב רשום אופציונלי מסתנכרן מול **Supabase Postgres** עם **Google OAuth** ומדיניות **Row-Level Security (RLS)** קשיחה (`auth.uid() = user_id`).

---

## 3. פירוט שכבות המערכת ומבנה הקבצים

### א. צינור הנתונים העולמי (`Chess analysis` — Python + Databricks + dbt)
- **Ingestion (`scripts/chess_api.py`, `scripts/ingest_daily.py`):**
  - בקשות טוריות (`concurrency=1`) עם `requests.Session` (HTTP Keep-Alive) ו-`User-Agent` תיאורי למניעת חסימות `429`, כולל Exponential Backoff + Jitter ל-`429`/`5xx`.
  - דגימה יומית דטרמיניסטית (`200` שחקנים למדינה לדירוג = `7,200`/יום; `40` שחקנים למדינה לפעילות 30 יום = `1,440`/יום, תוך שמירת שחקני 0 משחקים במכנה למניעת הטיה כלפי מעלה).
  - כיווץ `.csv.gz` וטעינה אידמפוטנטית מבוססת חתימת תוכן `SHA-256` ל-Unity Catalog Volume (`raw_landing`) ול-4 טבלאות Bronze בלתי-משתנות (`STRING`): `bronze_country_player_lists`, `bronze_player_ratings`, `bronze_player_games_activity`, `bronze_player_recent_games`.
  - תיעוד וטיפול שקוף ב-`api_status`: תקרת `10,000` שחקנים למדינה מסומנת כמדגם וחסם תחתון (`≥`), ושגיאת Upstream `HTTP 404 (code: 3024)` במדינות ענק (`US`, `IN`) מבודדת כדי לא לעוות ממוצעים וסקאלת צבעים במפה.
- **Silver & Gold (`models/`, `macros/`, `seeds/`, `snapshots/`, `tests/`):**
  - שימוש ב-`try_cast` ב-Staging לתאימות מלאה ל-ANSI Mode ב-Databricks Serverless SQL Warehouse.
  - סינון טווח Elo חוקי (`[100, 3500]`), מידול **Kimball Star Schema** (`dim_country`, `dim_date`, `dim_time_control`, `snap_countries` מסוג `SCD Type 2`, וטבלאות Fact ב-`incremental` עם `merge`), ו-4 מרטים אנליטיים (`mart_country_summary`, `mart_country_elo_distribution`, `mart_country_top_players`, `mart_daily_trends`).
  - **101 בדיקות איכות עוברות ב-`dbt`** (בדיקות סכימה, קשרי גומלין, 5 בדיקות SQL סינגולריות, בדיקות יחידה ב-`tests/unit/`, ו-`source freshness`).

### ב. מאמן הפאזלים האישי (`Train by your mistakes` — `docs/dashboard/train/`)
- **שליפה וניתוח (`chesscom-api.js`, `stockfish-engine.js`, `puzzle-generator.js`):**
  - שליפת ארכיונים חודשיים פומביים לפי כינוי בלבד (ללא שדה סיסמה — נאכף בטסט רגרסיה), ריצת **Stockfish WASM** ב-Web Worker ללא צורך בכותרות `COOP/COEP`.
  - סינון חידות קפדני: דילוג על פתיחה (`ply < 8`) ועמדות חד-צדדיות קיצוניות (`[-350, +600] cp`), ריצת `MultiPV 2` ודרישת מהלך מנצח יחיד (`gap >= 120 cp` מול המהלך השני), וסיווג **Blunder (`>= 200 cp`)** ו-**Mistake (`>= 100 cp`)**.
- **ממשק לוח, חצים והסברים (`board-ui.js`, `explainer.js`, `app.js`, `i18n.js`):**
  - לוח `chess.js` עם כלי Staunton תקניים ב-SVG (`vendor/pieces/`).
  - איפוס הלוח לעמדת המוצא (`fenBefore`) בעת הצגת הטעות וציור חצי SVG כיווניים: **חץ אדום** למהלך השגוי ששוחק, **חץ כתום** לאיום הענישה המיידי של היריב (`mistakePvUci[0]`), ו**חץ ירוק** למהלך הפתרון.
  - הסברים טקטיים דו-לשוניים (עברית/אנגלית) ללא ספוילרים (`explainMistake` לעולם אינו חושף את `bestSan`).
- **דה-דופליקציה, חזרה מרווחת וסנכרון (`storage.js`, `supabase-sync.js`, `progress-chart.js`, `supabase/schema.sql`):**
  - מפתח ייחודי קנוני מבוסס 32-bit **FNV-1a** (`computePuzzleKey(fen4, playedUci, bestUci)`), חזרה מרווחת קלה (`2` פתירות רצופות ← פרישת חידה), `8` תגים, יעד יומי ורצפים, וגרף התקדמות דו-צירי (Elo מול חידות מצטברות).
  - סנכרון אופציונלי ב-**Supabase Postgres** (4 טבלאות: `trainer_profiles`, `trainer_puzzles`, `trainer_daily_snapshots`, `trainer_badges`) עם Google OAuth, מדיניות RLS (`auth.uid() = user_id`), מפתח פומבי בלבד (`sb_publishable` ב-`config.js`), ומיזוג דטרמיניסטי ממצב אורח לענן (`mergeStates()`).

### ג. תשתית פריסה, PWA ו-CI/CD (`vercel.json`, `docs/dashboard/sw.js`, `.github/workflows/`)
- **Vercel (`vercel.json`):** מגיש סטטית את `outputDirectory: "docs"` עם `trailingSlash: true` כדי שכל הנתיבים היחסיים בין `/dashboard/` ל-`/dashboard/train/` יעבדו באופן זהה ב-Vercel וב-GitHub Pages.
- **PWA (`manifest.webmanifest`, `sw.js`, `pwa-install.js`):** Service Worker היברידי — `cache-first` לנכסים בלתי-משתנים כבדים (`/icons/`, `/train/vendor/` כולל `stockfish.wasm`) ו-`network-first` לקובצי HTML/JS/CSS ונתוני הדשבורד כדי שעדכונים יופיעו מיד.
- **GitHub Actions:** `ci.yml` (אופליין ללא סודות ענן: `pytest`, `dbt parse --target ci`, `sqlfluff lint`), `daily-ingest.yml` (ריצה יומית ב-04:00 UTC), ו-`pages.yml`.

---

## 4. כללי אבטחה ופקודות בדיקה
- **אבטחה קשיחה:** קובצי `.env`, `profiles.yml`, `.user.yml`, `google_json_secret/` ו-`client_secret_*.json` חסומים ב-`.gitignore` ונאכפים ע"י טסטי סריקת סודות ונתיבים מקומיים ב-`scripts/tests/`. לעולם אין לחשוף `service_role` או סודות OAuth בקוד.
- **הרצת בדיקות ורגרסיה:** `.\.venv\Scripts\python.exe -m pytest scripts/tests/ -q`
- **הפקת PDF תיעוד טכני ומדריך ראיונות:** `.\.venv\Scripts\python.exe scripts/generate_pdf.py` (מייצר את `docs/technical-documentation.pdf` דרך `hebrew-rtl-pdf`).

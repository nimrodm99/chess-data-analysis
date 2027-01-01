"""Generates the comprehensive print-ready Hebrew RTL technical documentation & interview prep PDF
(`docs/technical-documentation.pdf`) from live exported Gold Mart metrics (`docs/dashboard/data/chess_marts.json`).
"""

from __future__ import annotations

import html
import json
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
MARTS_JSON = REPO_ROOT / "docs" / "dashboard" / "data" / "chess_marts.json"
TEMP_HTML = REPO_ROOT / "docs" / "_technical_documentation.tmp.html"
OUT_PDF = REPO_ROOT / "docs" / "technical-documentation.pdf"
RENDER_SCRIPT = Path.home() / ".gemini" / "config" / "skills" / "hebrew-rtl-pdf" / "scripts" / "render_pdf.py"


INTERVIEW_QA: list[tuple[str, str]] = [
    (
        "1. למה הפרדת בין Databricks לבין Supabase במקום לנהל את כל הדאטה של המערכת בפלטפורמה אחת?",
        "מדובר בשני פרופילי עומס שונים מהותית — OLAP מול OLTP. Databricks Free Edition (Unity Catalog + Delta Lake) בנוי לסריקות עמודתיות אצוותיות, טרנספורמציות dbt כבדות ואגרגציות על פני 36 מדינות, אך אינו מתאים לבקשות כתיבה/קריאה קטנות בתדירות גבוהה מהדפדפן (שיבזבזו Compute וייצרו שיהוי Cold-Start של Serverless Warehouse). מנגד, סנכרון התקדמות משתמשים, תגים ורצפים הוא עומס OLTP קלאסי הדורש תגובה במילישניות, אימות Google OAuth מובנה ואכיפת הרשאות ברמת שורה (Postgres RLS) — ולכן Supabase Postgres מתאים לו בדיוק.",
    ),
    (
        "2. למה שכבת ה-Ingestion ב-Python עובדת עם concurrency=1 ולא עם ThreadPool / asyncio מהיר?",
        "בדיקות אמפיריות מול Chess.com Public API הראו שבקשות מקביליות מאותו IP (במיוחד מתוך GitHub Actions Runners משותפים) מפעילות מיד הגנת Rate-Limit (HTTP 429) ואף חסימות זמניות שגורמות לזמן ריצה כולל ארוך יותר עקב Retries. שימוש ב-requests.Session יחיד עם HTTP Keep-Alive (מיחזור חיבור TCP/TLS פתוח), User-Agent תיאורי ו-Exponential Backoff עם Jitter נותן תפוקה יציבה, אמינה ומנומסת באפס כשלי ריצה.",
    ),
    (
        "3. איך מובטחת אידמפוטנטיות (Idempotency) בצינור היומי אם הריצה נופלת באמצע או רצה פעמיים באותו יום?",
        " בשתי שכבות: ראשית, ב-Bronze כל קובץ יומי נדחס ל-.csv.gz ומחושבת לו חתימת תוכן SHA-256 (_file_sha256); טעינת הטבלה בודקת אם החתימה לתאריך הצילום כבר קיימת ומונעת כפילויות. שנית, בשכבת ה-Gold טבלאות העובדות מוגדרות כ-incremental עם אסטרטגיית Delta MERGE לפי מפתח עסקי מורכב (snapshot_date, country_code, username, time_control), כך שהרצה חוזרת מעדכנת במקום (Upsert) ולא מכפילה שורות.",
    ),
    (
        "4. למה השתמשת ב-try_cast בשכבת ה-Staging של dbt במקום cast רגיל ב-SQL?",
        "ב-Databricks Serverless SQL Warehouse מופעל כברירת מחדל מצב ANSI SQL קשיח, שבו cast רגיל על מחרוזת לא תקינה (למשל שדה ריק או ערך לא צפוי מה-API בשכבת ה-STRING של Bronze) מפיל את כל השאילתה בשגיאת זמן-ריצה. שימוש ב-try_cast ממיר ערכים פגומים ל-NULL באופן בטוח, כך שהם מסוננים בצורה מבוקרת ונבדקים ע״י 101 בדיקות ה-dbt מבלי לרסק את ה-Pipeline היומי.",
    ),
    (
        "5. איך התמודדת עם תקרת 10,000 השחקנים של Chess.com ועם שגיאת ה-API 3024 בארה״ב ובהודו?",
        "במקום להסתיר מגבלות מקור, הפכתי אותן לחלק ממודל הנתונים: מדינות שמחזירות בדיוק 10,000 שחקנים מסומנות ב-is_capped_10k = true, כל המדדים שלהן מוצגים כמדגם סטטיסטי (ולא מפקד אוכלוסין), ואחוז השחקנים מהאוכלוסייה מסומן כחסם תחתון (≥). עבור מדינות ענק כמו US ו-IN שהחזירו HTTP 404 עם קוד פנימי 3024, העמודה api_status מתעדת upstream_error_3024 — הן מוחרגות מחישוב הממוצע העולמי ומסקאלת הצבעים במפה כדי לא לעוות נתונים, אך נדגמות מחדש אוטומטית בכל ריצה יומית לשחזור שקוף.",
    ),
    (
        "6. איך מנעת הטיית שרידות (Survivorship Bias) בחישוב ממוצע המשחקים לשחקן ליום?",
        "טעות נפוצה היא לשמור ב-Bronze רק שחקנים שהחזירו משחקים בחודש האחרון — מה שמנפח מלאכותית את הממוצע כי שחקנים לא פעילים נעלמים מהמכנה. בפרויקט, כל שחקן שנדגם לפעילות ובקשת ה-API שלו הצליחה (api_fetch_ok = true) נשמר בטבלת הפעילות גם אם שיחק 0 משחקים ב-30 הימים האחרונים, כך שהמכנה (sampled_players * 30) מייצג נאמנה את כלל אוכלוסיית המדגם.",
    ),
    (
        "7. למה להריץ את מנוע השחמט Stockfish בתוך הדפדפן (WASM) ולא בשרת Python בענן?",
        "ניתוח Stockfish הוא משימה עתירת CPU. הרצתו בשרת הייתה מחייבת תשתית Compute יקרה, תורים וניהול Rate-Limits ככל שמספר המשתמשים גדל. הרצת Stockfish WebAssembly בתוך Web Worker בדפדפן המשתמש מעבירה את העלות החישובית לקצה (עלות שרת $0 בכל סקייל), שומרת על UI חלק ב-60fps ללא חסימת ה-Main Thread, ובגרסת ה-Single-Thread WASM אינה דורשת כותרות COOP/COEP שהיו חוסמות חלונות ורידיירקטים של Google OAuth.",
    ),
    (
        "8. מה הופך טעות במשחק לפאזל אימון איכותי והוגן, ואיך סיננת פאזלים גרועים?",
        "לא כל איבוד סנטי-רגלים הוא חידה טובה — בעמדה אבודה לחלוטין או בעמדה שבה 3 מהלכים שונים זוכים באותה מידה, השחקן יתוסכל אם ישחק מהלך מצוין אחר וייפסל. לכן בניתי מסנן רב-שלבי: דילוג על הפתיחה (ply < 8) ועל עמדות קיצון (מחוץ ל-[-350, +600] cp אלא אם יש מט), הרצת MultiPV 2 שמחייבת פער של לפחות 120cp בין המהלך הראשון לשני (מהלך מנצח יחיד), ודרישת צניחת הערכה של ≥200cp לבלאנדר או ≥100cp לטעות.",
    ),
    (
        "9. איך עובדים חצי ההכוונה וההסברים הטקטיים בלי לחשוף ספוילר לפתרון?",
        "כשמשתמש מבקש לראות את הטעות שלו, הלוח מתאפס לעמדת המקור לפני המהלך (fenBefore) ומצייר שני חצי SVG: חץ אדום למהלך השגוי ששוחק בפועל, וחץ כתום למהלך הענישה המיידי של היריב מתוך ה-Principal Variation של Stockfish (mistakePvUci[0]). החץ הירוק וההסבר לפתרון (explainBest) מופקים רק לאחר שהמשתמש פתר או ביקש פתרון, וטסט רגרסיה ב-Pytest מוודא שבפונקציה explainMistake לעולם לא מופיע המשתנה bestSan.",
    ),
    (
        "10. האם חשיפת מפתח הלקוח של Supabase (sb_publishable / anon) בקובץ config.js בטוחה?",
        "כן, לחלוטין — בתנאי שמוגדר Row-Level Security קשיח. מפתח ה-anon/publishable אינו מעניק הרשאות אדמין אלא רק מזהה את הפרויקט מול ה-API של Supabase. על כל 4 הטבלאות (trainer_profiles, trainer_puzzles, trainer_daily_snapshots, trainer_badges) מופעל RLS עם התנאי auth.uid() = user_id גם לקריאה (USING) וגם לכתיבה (WITH CHECK), המבוסס על ה-JWT החתום של Google OAuth. מפתח ה-service_role שעוקף RLS לעולם אינו נשמר בקוד ונחסם בבדיקות CI.",
    ),
    (
        "11. איך עובד המיזוג בין מצב אורח (localStorage) לחשבון ענן בעת התחברות ראשונה, ואיך מונעים כפילויות?",
        "כל חידה מזוהה ע״י מפתח קנוני דטרמיניסטי 32-bit FNV-1a המחושב מ-(4 שדות ה-FEN הראשונים | המהלך ששוחק | המהלך המיטבי). בעת התחברות ל-Google, הפונקציה mergeStates() מבצעת איחוד קבוצות (Set Union) של כתובות המשחקים שנסרקו, מפתחות החידות שנפתרו והתגים, ועבור כל puzzleKey שמופיע גם ב-localStorage וגם בענן שומרת את הרשומה בעלת ההתקדמות הגבוהה ביותר (retired > correctStreak > attempts).",
    ),
    (
        "12. למה בחרת באסטרטגיית קאש מעורבת ב-Service Worker של ה-PWA ואיך ה-CI רץ ללא סודות ענן?",
        "ב-Service Worker (sw.js), קבצים כבדים ובלתי-משתנים כמו מנוע ה-WASM של Stockfish וכלי ה-SVG מוגשים ב-cache-first לטעינה מיידית, בעוד קובצי HTML/JS וחבילת הנתונים היומית (chess_marts.js) מוגשים ב-network-first עם גיבוי קאש כדי שעדכוני דאטה וקוד יופיעו מיד ללא קאש ישן. בצד ה-CI, יצרתי יעד ci ייעודי ב-profiles.example.yml ו-Mock מקומי ל-SQLFluff כך ש-dbt parse, sqlfluff lint ו-pytest רצים ב-100% אופליין על כל Pull Request בלי לחשוף טוקנים של Databricks.",
    ),
]


def build_html(marts: dict) -> str:
    meta = marts["metadata"]
    live_countries = sorted(
        [c for c in marts["countries"] if c.get("api_status") == "ok" and c["sampled_players"] > 0],
        key=lambda c: c["metrics"]["rapid"]["mean_rating"],
        reverse=True,
    )
    offline_countries = [
        c for c in marts["countries"] if not (c.get("api_status") == "ok" and c["sampled_players"] > 0)
    ]
    capped_cnt = sum(1 for c in live_countries if c["is_capped_10k"])
    gs_rapid = marts["global_summary"]["rapid"]
    gs_blitz = marts["global_summary"]["blitz"]
    gs_bullet = marts["global_summary"]["bullet"]

    il = next((c for c in live_countries if c["country_code"] == "IL"), None)
    il_rank = next((i + 1 for i, c in enumerate(live_countries) if c["country_code"] == "IL"), None)

    rows_html = []
    for idx, c in enumerate(live_countries, start=1):
        mr = c["metrics"]["rapid"]
        mb = c["metrics"]["blitz"]
        cap_badge = " <span class='cap'>10K</span>" if c["is_capped_10k"] else ""
        tr_cls = " class='il-row'" if c["country_code"] == "IL" else ""
        pct_prefix = "≥" if c["is_capped_10k"] else ""
        rows_html.append(
            f"<tr{tr_cls}>"
            f"<td class='num'>{idx}</td>"
            f"<td>{html.escape(c['flag_emoji'])} {html.escape(c['country_name_he'])} "
            f"<span dir='ltr' class='muted'>({html.escape(c['country_code'])})</span></td>"
            f"<td class='num'><span dir='ltr'>{c['api_listed_players']:,}</span>{cap_badge}</td>"
            f"<td class='num'>{c['sampled_players']}</td>"
            f"<td class='num'><strong>{mr['mean_rating']:.1f}</strong></td>"
            f"<td class='num'>{mr['median_rating']:.1f}</td>"
            f"<td class='num'>{mb['mean_rating']:.1f}</td>"
            f"<td class='num'><span dir='ltr'>{pct_prefix}{c['listed_players_pct_population']:.4f}%</span></td>"
            f"<td class='num'>{mr['games_per_player_per_day']:.2f}</td>"
            f"</tr>"
        )
    for c in offline_countries:
        err_tag = html.escape(c.get("api_status", "api_error").replace("upstream_error_", "API "))
        rows_html.append(
            f"<tr class='offline-row'>"
            f"<td class='num'>—</td>"
            f"<td>{html.escape(c['flag_emoji'])} {html.escape(c['country_name_he'])} "
            f"<span dir='ltr' class='muted'>({html.escape(c['country_code'])})</span> "
            f"<span class='cap'>{err_tag}</span></td>"
            f"<td class='num'>—</td>"
            f"<td class='num'>0</td>"
            f"<td class='num'>—</td>"
            f"<td class='num'>—</td>"
            f"<td class='num'>—</td>"
            f"<td class='num'>—</td>"
            f"<td class='num'>—</td>"
            f"</tr>"
        )

    il_block = ""
    if il and il_rank:
        il_r = il["metrics"]["rapid"]
        il_b = il["metrics"]["blitz"]
        il_u = il["metrics"]["bullet"]
        il_block = f"""
        <div class="summary-box">
          <strong>🇮🇱 ישראל (IL) בתמונת המצב החיה (<span dir="ltr">{html.escape(meta['snapshot_date'])}</span>)</strong><br/>
          דירוג <strong>#{il_rank}</strong> מתוך {len(live_countries)} מדינות פעילות בממוצע Rapid ({il_r['mean_rating']:.1f}, חציון {il_r['median_rating']:.1f}) ·
          Blitz ממוצע: {il_b['mean_rating']:.1f} · Bullet ממוצע: {il_u['mean_rating']:.1f} ·
          שחקנים רשומים ב-API: <span dir="ltr">{il['api_listed_players']:,}</span> ({'תקרת 10,000' if il['is_capped_10k'] else 'ללא תקרה'}) ·
          שיעור מהאוכלוסייה: <span dir="ltr">{'≥' if il['is_capped_10k'] else ''}{il['listed_players_pct_population']:.4f}%</span>.
        </div>
        """

    qa_html = "\n".join(
        f"""
        <div class="qa-card">
          <div class="qa-q">{html.escape(q)}</div>
          <div class="qa-a">{html.escape(a)}</div>
        </div>
        """
        for q, a in INTERVIEW_QA
    )

    offline_codes = ", ".join(c["country_code"] for c in offline_countries) or "—"

    return f"""<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>תיעוד טכני ומדריך הכנה לראיונות — Chess Data Analysis &amp; Blunder Puzzles</title>
  <style>
    @page {{
      size: A4 portrait;
      margin: 13mm;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      font-family: 'Segoe UI', 'Arial', 'Tahoma', sans-serif;
      color: #16181f;
      line-height: 1.52;
      font-size: 9.5pt;
      margin: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }}
    .hero {{
      background: #0b0c0f;
      color: #f5f2ea;
      padding: 18px 22px;
      border-radius: 10px;
      border-bottom: 4px solid #d4af37;
      margin-bottom: 12px;
      break-inside: avoid;
    }}
    .hero h1 {{
      margin: 0 0 6px 0;
      font-size: 16.5pt;
      color: #d4af37;
    }}
    .hero p {{
      margin: 0 0 8px 0;
      font-size: 9.5pt;
      color: #dfd8c8;
    }}
    .hero-links {{
      font-size: 8.2pt;
      color: #c8c0ae;
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }}
    .hero-links span {{
      background: #171a22;
      border: 1px solid #2d3242;
      padding: 2px 8px;
      border-radius: 5px;
    }}
    .ribbon {{
      height: 6px;
      background-image:
        linear-gradient(45deg, #1e2028 25%, transparent 25%),
        linear-gradient(-45deg, #1e2028 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #1e2028 75%),
        linear-gradient(-45deg, transparent 75%, #1e2028 75%);
      background-size: 12px 12px;
      background-color: #e6dfd0;
      border-radius: 3px;
      margin: 12px 0;
    }}
    .page-break {{
      page-break-before: always;
      break-before: page;
    }}
    h2 {{
      font-size: 12.2pt;
      color: #14161c;
      border-right: 4px solid #d4af37;
      padding-right: 9px;
      margin: 15px 0 7px;
      break-after: avoid;
      page-break-after: avoid;
    }}
    h3 {{
      font-size: 10pt;
      color: #6e530b;
      margin: 9px 0 4px;
      break-after: avoid;
      page-break-after: avoid;
    }}
    p {{ margin: 0 0 6px; }}
    .kpi-grid {{
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 10px;
    }}
    .kpi-card {{
      background: #f6f3ec;
      border: 1px solid #d8ceb8;
      border-radius: 8px;
      padding: 8px 10px;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .kpi-card .lbl {{ font-size: 7.8pt; color: #5b5e68; }}
    .kpi-card .val {{ font-size: 12.5pt; font-weight: 700; color: #0b0c0f; margin-top: 2px; }}
    .kpi-card .sub {{ font-size: 7.4pt; color: #7a5f11; margin-top: 1px; }}
    .summary-box {{
      background: #fbf6e6;
      border: 1px solid #d4af37;
      border-radius: 8px;
      padding: 9px 12px;
      margin: 9px 0;
      font-size: 8.9pt;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .arch-grid {{
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin: 8px 0 10px;
    }}
    .flow-box {{
      background: #f8f6f0;
      border: 1px solid #d6ccb6;
      border-top: 3px solid #14161c;
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 8.6pt;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .flow-box.gold-top {{
      border-top-color: #d4af37;
    }}
    .flow-title {{
      font-weight: 700;
      font-size: 9.4pt;
      color: #0b0c0f;
      margin-bottom: 5px;
    }}
    .flow-steps {{
      background: #ffffff;
      border: 1px solid #e3dccb;
      border-radius: 6px;
      padding: 6px 8px;
      font-size: 8.1pt;
      margin-bottom: 6px;
      line-height: 1.45;
    }}
    .cards-2 {{
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      margin: 6px 0 8px;
    }}
    .cards-3 {{
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      margin: 6px 0 8px;
    }}
    .card {{
      background: #f8f6f0;
      border: 1px solid #ded6c4;
      border-radius: 8px;
      padding: 8px 10px;
      font-size: 8.4pt;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .card strong {{ color: #7a5f11; display: block; margin-bottom: 3px; font-size: 8.8pt; }}
    ul {{ margin: 4px 0 8px; padding-right: 18px; }}
    li {{ margin-bottom: 3.5px; }}
    table {{
      width: 100%;
      border-collapse: collapse;
      font-size: 7.7pt;
      margin-top: 6px;
    }}
    thead {{ display: table-header-group; }}
    th {{
      background: #14161c;
      color: #f5f2ea;
      padding: 5px 5px;
      text-align: right;
      border: 1px solid #2b303d;
    }}
    th.num, td.num {{ text-align: left; direction: ltr; font-variant-numeric: tabular-nums; }}
    td {{
      padding: 3.8px 5px;
      border-bottom: 1px solid #e2dccf;
    }}
    tr {{ break-inside: avoid; page-break-inside: avoid; }}
    tbody tr:nth-child(even) {{ background: #faf8f3; }}
    tr.il-row {{ background: #fbf4dc !important; font-weight: 600; }}
    tr.offline-row {{ opacity: 0.68; background: #f2efe8 !important; }}
    .cap {{
      display: inline-block;
      font-size: 6.5pt;
      background: #f5e6b3;
      color: #705408;
      border: 1px solid #d4af37;
      border-radius: 3px;
      padding: 0 3px;
      margin-right: 2px;
    }}
    .muted {{ color: #6c707a; font-size: 7.2pt; }}
    code {{
      font-family: Consolas, 'Courier New', monospace;
      background: #efeae0;
      color: #1f2430;
      padding: 0 4px;
      border-radius: 3px;
      font-size: 8.2pt;
      direction: ltr;
      unicode-bidi: embed;
    }}
    .qa-card {{
      background: #faf9f5;
      border: 1px solid #ded6c4;
      border-right: 3px solid #d4af37;
      border-radius: 7px;
      padding: 8px 11px;
      margin-bottom: 8px;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .qa-q {{
      font-weight: 700;
      color: #101218;
      font-size: 9.2pt;
      margin-bottom: 3px;
    }}
    .qa-a {{
      color: #282c37;
      font-size: 8.7pt;
      line-height: 1.5;
    }}
    .footer {{
      margin-top: 14px;
      padding-top: 8px;
      border-top: 1px solid #d8ceb8;
      font-size: 7.8pt;
      color: #5b5e68;
      display: flex;
      justify-content: space-between;
    }}
  </style>
</head>
<body>
  <div class="hero">
    <h1>♔ תיעוד טכני ומדריך ראיונות — <span dir="ltr">Chess Data Analysis &amp; Blunder Puzzles</span></h1>
    <p>פלטפורמת Data Engineering ואימון שחמט אינטראקטיבי מאוחדת: מחסן נתונים אנליטי ל-36 מדינות (<span dir="ltr">Databricks + dbt</span>) ומאמן פאזלים אישי בדפדפן (<span dir="ltr">Stockfish WASM + Supabase RLS + Vercel PWA</span>).</p>
    <div class="hero-links">
      <span>אתר חי: <b dir="ltr">https://chess-data-analysis.vercel.app/</b></span>
      <span>טאב אימון (ברירת מחדל): <b dir="ltr">/dashboard/train/</b></span>
      <span>טאב ניתוח מדינות: <b dir="ltr">/dashboard/</b></span>
      <span>קוד מקור: <b dir="ltr">github.com/nimrodm99/chess-data-analysis</b></span>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi-card">
      <div class="lbl">מדינות מנוטרות במחסן</div>
      <div class="val">{len(live_countries)} / {meta['country_count']}</div>
      <div class="sub">{capped_cnt} בתקרת <span dir="ltr">10K</span> · {len(offline_countries)} בשגיאת <span dir="ltr">3024</span></div>
    </div>
    <div class="kpi-card">
      <div class="lbl">איכות נתונים ובדיקות</div>
      <div class="val"><span dir="ltr">101 dbt</span></div>
      <div class="sub">100% עוברות + <span dir="ltr">Pytest &amp; SQLFluff</span></div>
    </div>
    <div class="kpi-card">
      <div class="lbl">ממוצע עולמי Rapid / Blitz</div>
      <div class="val">{gs_rapid['mean_rating']:.1f}</div>
      <div class="sub">חציון {gs_rapid['median_rating']:.1f} · Blitz {gs_blitz['mean_rating']:.1f}</div>
    </div>
    <div class="kpi-card">
      <div class="lbl">מנוע פאזלים + סנכרון</div>
      <div class="val"><span dir="ltr">$0 Compute</span></div>
      <div class="sub"><span dir="ltr">Stockfish WASM + Supabase RLS</span></div>
    </div>
  </div>

  {il_block}

  <h2>1. סקירת מערכת וארכיטקטורה כוללת — הפרדת <span dir="ltr">OLAP</span> מול <span dir="ltr">OLTP</span></h2>
  <p>המערכת בנויה כאפליקציית ווב מאוחדת (אתר אחד ב-Vercel עם תמיכת PWA מלאה) בעלת שני טאבים משלימים החולקים שפה עיצובית דו-לשונית (עברית/אנגלית), אך נשענים על <strong>הפרדת אחריות ארכיטקטונית קשיחה בין עיבוד אנליטי (OLAP) לבין ניהול מצב משתמשים (OLTP)</strong>:</p>

  <div class="arch-grid">
    <div class="flow-box gold-top">
      <div class="flow-title">מסלול 1 (טאב ברירת המחדל): פאזלי שחמט מהטעויות שלך (<span dir="ltr">Client WASM + OLTP</span>)</div>
      <div class="flow-steps">
        <span dir="ltr">Chess.com Public Archives (Nickname Only)</span> ←
        <span dir="ltr">Browser Stockfish WASM (Web Worker)</span> ←
        <span dir="ltr">MultiPV 2 Filter &amp; FNV-1a Key</span> ←
        <span dir="ltr">Staunton Board + SVG Threat Arrows</span> ←
        <span dir="ltr">Guest localStorage</span> ⇄ <span dir="ltr">Supabase Postgres (Google OAuth + RLS)</span>
      </div>
      <div><strong>למה Supabase ולא Databricks?</strong> שמירת פרופיל מתאמן, ניסיונות פתרון, רצפים ותגים היא עומס <code>OLTP</code> פר-שורה הדורש קריאה/כתיבה במילישניות מהדפדפן, אימות Google OAuth מובנה ואכיפת הרשאות <code>auth.uid() = user_id</code>.</div>
    </div>
    <div class="flow-box">
      <div class="flow-title">מסלול 2 (טאב אנליטיקה): מחסן נתונים ל-36 מדינות (<span dir="ltr">Batch Lakehouse OLAP</span>)</div>
      <div class="flow-steps">
        <span dir="ltr">Chess.com Country/Stats API + World Bank Seeds</span> ←
        <span dir="ltr">GitHub Actions Python Ingest (SHA-256 Gzip)</span> ←
        <span dir="ltr">Databricks Unity Catalog &amp; Delta (Bronze/Silver/Gold)</span> ←
        <span dir="ltr">dbt Star Schema + 101 Tests</span> ←
        <span dir="ltr">Static Marts JSON/JS + ECharts World Map</span>
      </div>
      <div><strong>למה Databricks אך ורק ל-OLAP?</strong> מנוע עמודתי (Delta Lake) אידיאלי לאגרגציות היסטוריות, מידול Kimball ב-<code>dbt</code> ובקרת איכות אצוותית. ייצוא ה-Gold Marts לקובץ סטטי מונע חיבור חי של גולשים ל-SQL Warehouse ושומר על עלות הגשה של <code>$0</code>.</div>
    </div>
  </div>

  <h2>2. שכבת ה-Ingestion (<span dir="ltr">Python + Chess.com Public API</span>)</h2>
  <ul>
    <li><strong>בקשות טוריות עם Keep-Alive (<span dir="ltr">concurrency=1</span>):</strong> הקליינט <code>scripts/chess_api.py</code> משתמש ב-<code>requests.Session</code> יחיד עם חיבור TCP/TLS מתמיד ו-<code>User-Agent</code> תיאורי. בניסויים מול ה-API של Chess.com נמצא שריצה מקבילית מתוך Runners בענן מפעילה חסימות <code>HTTP 429</code>, בעוד ריצה טורית עם Keep-Alive מספקת קצב יציב ללא שגיאות.</li>
    <li><strong>Retry / Backoff ואידמפוטנטיות מבוססת <span dir="ltr">SHA-256</span>:</strong> שגיאות רשת זמניות, <code>429</code> ו-<code>5xx</code> מטופלות ב-Exponential Backoff + Jitter (כולל כיבוד הכותרת <code>Retry-After</code>). הקבצים היומיים נדחסים ל-<code>.csv.gz</code>, מחושבת להם חתימת תוכן <code>SHA-256</code>, והטעינה ל-Unity Catalog Volume (<code>raw_landing</code>) ולטבלאות ה-Bronze מדלגת אוטומטית על קבצים זהים שכבר נטענו.</li>
    <li><strong>דגימה יומית ללא הטיית פעילות:</strong> ה-Workflow היומי (<code>daily-ingest.yml</code> ב-<code>04:00 UTC</code>) דוגם דטרמיניסטית <code>200</code> שחקנים למדינה לדירוגים (<code>7,200</code> ביום) ו-<code>40</code> שחקנים למדינה לפעילות משחקים ב-30 הימים האחרונים (<code>1,440</code> ביום). שחקנים עם <code>0</code> משחקים נשמרים בטבלת הפעילות עם <code>api_fetch_ok = true</code> כך שהמכנה אינו מוטה כלפי שחקנים פעילים בלבד.</li>
    <li><strong>טיפול שקוף בתקרת 10,000 ובשגיאת <span dir="ltr">HTTP 404 (code: 3024)</span>:</strong> נקודת הקצה <code>/pub/country/{{code}}/players</code> מוגבלת ל-10,000 שמות משתמש לכל היותר — מדינות אלו מתויגות כ-<code>is_capped_10k = true</code> ושיעורן באוכלוסייה מוצג כחסם תחתון (<code>≥</code>). עבור מדינות ענק (<span dir="ltr">{html.escape(offline_codes)}</span>) שבהן שרת Chess.com מחזיר שגיאה פנימית <code>3024</code>, הסטטוס נשמר ב-<code>api_status = 'upstream_error_3024'</code> כדי לבודדן מממוצעים עולמיים ומסקאלת הצבעים במפה עד לשחזור אוטומטי.</li>
  </ul>

  <h2>3. מחסן הנתונים ב-Databricks + Delta Lake + <span dir="ltr">dbt</span> (<span dir="ltr">Medallion &amp; Kimball</span>)</h2>
  <div class="cards-3">
    <div class="card">
      <strong>Bronze — נחיתה בלתי-משתנה</strong>
      4 טבלאות Delta בפורמט <code>STRING</code> בתוך <code>workspace.chess_com_dev</code> (<code>country_player_lists</code>, <code>player_ratings</code>, <code>player_games_activity</code>, <code>player_recent_games</code>) עם עמודות מטא-נתונים <code>_ingested_at</code> ו-<code>_file_sha256</code>.
    </div>
    <div class="card">
      <strong>Silver — ניקוי ו-<span dir="ltr">ANSI try_cast</span></strong>
      מודלי Staging משתמשים ב-<code>try_cast</code> (תאימות מלאה ל-ANSI Mode ב-Serverless Warehouse ללא קריסה על קלט חריג). מודלי Intermediate אוכפים טווח Elo חוקי <code>[100, 3500]</code> ומחשבים קצב משחקים יומי בלתי-מוטה.
    </div>
    <div class="card">
      <strong>Gold — <span dir="ltr">Kimball Star + SCD2</span></strong>
      3 טבלאות ממד (<code>dim_country</code>, <code>dim_date</code>, <code>dim_time_control</code>), סנאפשוט היסטורי <code>snap_countries</code> (<code>SCD Type 2</code>), 2 טבלאות Fact ב-<code>incremental MERGE</code>, ו-4 מרטים אנליטיים ל-BI.
    </div>
  </div>
  <ul>
    <li><strong>101 בדיקות איכות אוטומטיות ב-<code>dbt</code>:</strong> כוללות בדיקות <code>not_null</code>, <code>unique</code>, <code>relationships</code>, <code>accepted_values</code>, בדיקת <code>dbt source freshness</code> על <code>_ingested_at</code>, בדיקות יחידה (<code>tests/unit/test_silver_elo_logic.yml</code>) ו-5 בדיקות SQL סינגולריות (סכום אחוזי התפלגות Elo שווה ל-100%, חציון בתוך טווח ה-IQR <code>[P25, P75]</code>, קצב משחקים אי-שלילי, גבולות דירוג, ותקרת 20 שחקנים לטופ-20).</li>
    <li><strong>ייצוא Marts לדשבורד סטטי:</strong> הסקריפט <code>scripts/build_dashboards.py</code> מייצא את 4 המרטים לקובצי <code>chess_marts.json</code> ו-<code>chess_marts.js</code> יחד עם מפת עולם אופליינית (<code>world_geo.js</code> מ-Natural Earth) ומפרט דשבורד מובנה של Databricks Lakeview (<code>sql/chess_com_dashboard.lvdash.json</code>).</li>
  </ul>

  <h2>4. מנוע הפאזלים בצד הלקוח (<span dir="ltr">Stockfish WASM + chess.js</span>)</h2>
  <ul>
    <li><strong>למה Stockfish בדפדפן (<span dir="ltr">WebAssembly + Web Worker</span>)?</strong> הרצת <code>stockfish.wasm</code> ב-Worker נפרד מעניקה עלות שרת של <code>$0</code> ללא תלות במספר המשתמשים, פרטיות מלאה (אין הזנת סיסמת Chess.com ואין שליחת משחקים לשרת חיצוני), וממשק רספונסיבי שאינו חוסם את ה-UI. הבחירה בבילד WASM חד-תהליכי מייתרת את הצורך בכותרות <code>COOP/COEP</code> שהיו שוברות זרימת OAuth מול Google.</li>
    <li><strong>סינון איכות חידות (<span dir="ltr">MultiPV 2</span> ומהלך מנצח יחיד):</strong> המנוע בודק רק תורות של המשתמש החל ממהלך <code>ply &gt;= 8</code>, מדלג על עמדות עם מהלך חוקי יחיד או עמדות מוכרעות לחלוטין (מחוץ ל-<code>[-350, +600] cp</code> אלא אם קיים מט כפוי), ומריץ <code>MultiPV 2</code> כדי לדרוש <strong>פתרון יחיד ברור</strong> (פער <code>bestEval - secondEval &gt;= 120 cp</code>). רק החמצות שגורמות לצניחת הערכה של <code>&gt;= 200 cp</code> (<strong>Blunder</strong>) או <code>&gt;= 100 cp</code> (<strong>Mistake</strong>) הופכות לחידות (עד 3 למשחק).</li>
    <li><strong>חצי כיוון ויזואליים ואיפוס ל-<span dir="ltr">fenBefore</span>:</strong> בעת הצגת הטעות מהמשחק, הלוח מתאפס לעמדה המקורית לפני המהלך השגוי ומצייר שכבת SVG כיוונית: <strong>חץ אדום</strong> (המהלך השגוי ששוחק), <strong>חץ כתום</strong> (איום הענישה המיידי של היריב מתוך <code>mistakePvUci[0]</code>), ו<strong>חץ ירוק</strong> (מהלך הפתרון המיטבי, נחשף רק בפתרון).</li>
    <li><strong>הסברים טקטיים ללא ספוילרים ומפתח <span dir="ltr">FNV-1a</span> קנוני:</strong> המודול <code>explainer.js</code> מפיק הסברים בעברית ובאנגלית (מזלג, כלי ללא הגנה, איום מט, קידום רגלי) תוך אכיפה בטסט אוטומטי ש-<code>explainMistake</code> לעולם לא מדליף את <code>bestSan</code>. כל עמדה מקבלת טביעת אצבע קנונית 32-bit <strong>FNV-1a</strong> (<code>computePuzzleKey(fen4, playedUci, bestUci)</code>) המונעת הופעה חוזרת של חידות זהות ומנהלת חזרה מרווחת (שגיאה ← החזרה לתור; 2 הצלחות רצופות ← פרישת החידה), לצד 8 תגים וגרף דו-צירי (Elo מול חידות מצטברות).</li>
  </ul>

  <h2>5. אבטחה, אימות וסנכרון ענן (<span dir="ltr">Supabase + Google OAuth + RLS</span>)</h2>
  <div class="cards-2">
    <div class="card">
      <strong>סכימת 4 טבלאות ה-OLTP (<span dir="ltr">supabase/schema.sql</span>)</strong>
      1. <code>trainer_profiles</code> — סטטיסטיקות מצטברות, רצפים, יעד יומי, רשימות משחקים שנסרקו ומפתחות חידות שנפתרו.<br/>
      2. <code>trainer_puzzles</code> — מצב כל חידה (<code>puzzle_id</code>, חומרה, רצף הצלחות, פרישה ו-<code>payload jsonb</code>).<br/>
      3. <code>trainer_daily_snapshots</code> — צילום יומי של דירוגי Rapid/Blitz/Bullet ומספר חידות מצטבר.<br/>
      4. <code>trainer_badges</code> — תגים שהושגו ותאריך זכייה.
    </div>
    <div class="card">
      <strong>אבטחת <span dir="ltr">Row-Level Security</span> ומפתח <span dir="ltr">Publishable</span></strong>
      על כל 4 הטבלאות מופעל RLS עם מדיניות קשיחה <code>using (auth.uid() = user_id) with check (auth.uid() = user_id)</code>. לכן המפתח הפומבי <code>sb_publishable</code> / <code>anon</code> שבצד הדפדפן בטוח לחלוטין (מוגבל הרמטית לשורות של המשתמש המחובר לפי ה-JWT של Google OAuth). מפתח <code>service_role</code> אסור לשימוש בצד לקוח ונחסם בבדיקת CI אוטומטית.
    </div>
  </div>
  <ul>
    <li><strong>מיזוג דטרמיניסטי Guest → Cloud (<span dir="ltr">mergeStates</span>):</strong> משתמש שמתחיל להתאמן כאורח ב-<code>localStorage</code> ומתחבר בהמשך עם Google אינו מאבד דבר — המערכת ממזגת אוטומטית קבוצות משחקים, חידות ותגים ושומרת לכל מפתח FNV-1a את מצב ההתקדמות הגבוה ביותר בין המכשיר המקומי לענן.</li>
  </ul>

  <h2>6. תשתית פריסה, <span dir="ltr">PWA</span> ו-DevOps (<span dir="ltr">Vercel + GitHub Actions</span>)</h2>
  <ul>
    <li><strong>פריסת Vercel (<span dir="ltr">vercel.json</span>):</strong> הגשה סטטית מהירה מתיקיית <code>docs</code> עם <code>trailingSlash: true</code> לשמירה על תאימות נתיבים יחסיים מלאה בין <code>/dashboard/</code>, <code>/dashboard/train/</code> ודף ה-Redirect הראשי <code>docs/index.html</code>, לצד דף מדיניות פרטיות דו-לשוני (<code>docs/privacy.html</code>).</li>
    <li><strong>אסטרטגיית Service Worker היברידית (<span dir="ltr">docs/dashboard/sw.js</span>):</strong> האפליקציה ניתנת להתקנה כ-PWA בדסקטופ ובמובייל. ה-Service Worker מפעיל <strong><code>cache-first</code></strong> על נכסים סטטיים כבדים ובלתי-משתנים (<code>/icons/</code> ו-<code>/train/vendor/</code> כולל <code>stockfish.wasm</code> וכלי השחמט), ו-<strong><code>network-first</code></strong> עם גיבוי קאש אופליין על קובצי HTML, JS, CSS וחבילות הדאטה היומיות כדי ששינויי קוד ונתונים יוצגו למשתמשים מיד.</li>
    <li><strong>שערי איכות ב-GitHub Actions:</strong> תהליך <code>ci.yml</code> מריץ אופליין לחלוטין (ללא צורך בסודות ענן) את סוויטת <code>pytest scripts/tests/</code> (בדיקות יחידה, תקינות דו-לשוניות, אי-חשיפת ספוילרים וסריקת סודות), <code>dbt parse --target ci --show-all-deprecations</code>, ו-<code>sqlfluff lint</code> בדיאלקט Databricks.</li>
  </ul>

  <div class="page-break"></div>

  <h2>נספח א׳ — טבלת מדדי 36 המדינות מתוך ה-Gold Marts (<span dir="ltr">{html.escape(meta['snapshot_date'])}</span>)</h2>
  <table>
    <thead>
      <tr>
        <th class="num">#</th>
        <th>מדינה</th>
        <th class="num">רשומים ב-API</th>
        <th class="num">מדגם</th>
        <th class="num">Rapid ממוצע</th>
        <th class="num">Rapid חציון</th>
        <th class="num">Blitz ממוצע</th>
        <th class="num">% מאוכלוסייה</th>
        <th class="num">משחקים/יום</th>
      </tr>
    </thead>
    <tbody>
      {''.join(rows_html)}
    </tbody>
  </table>

  <div class="page-break"></div>

  <h2>7. מדריך הכנה לראיונות עבודה — 12 שאלות ותשובות (<span dir="ltr">Data Engineering &amp; System Design</span>)</h2>
  <p>ריכוז שאלות עומק שמראיינים שואלים על ארכיטקטורת הפרויקט, הטרייד-אופים ההנדסיים, איכות הנתונים והאבטחה:</p>
  {qa_html}

  <div class="footer">
    <span>Chess Data Analysis &amp; Blunder Puzzles · Databricks + dbt + Stockfish WASM + Supabase + Vercel</span>
    <span dir="ltr">Snapshot: {html.escape(meta['snapshot_date'])}</span>
  </div>
</body>
</html>
"""


def main() -> int:
    if not MARTS_JSON.exists():
        print(f"ERROR: Missing {MARTS_JSON}. Run scripts/build_dashboards.py first.", file=sys.stderr)
        return 1
    if not RENDER_SCRIPT.exists():
        print(f"ERROR: Hebrew RTL PDF renderer not found at {RENDER_SCRIPT}", file=sys.stderr)
        return 1

    marts = json.loads(MARTS_JSON.read_text(encoding="utf-8"))
    TEMP_HTML.write_text(build_html(marts), encoding="utf-8")
    try:
        subprocess.run(
            [sys.executable, str(RENDER_SCRIPT), "--input", str(TEMP_HTML), "--output", str(OUT_PDF)],
            check=True,
        )
    finally:
        if TEMP_HTML.exists():
            TEMP_HTML.unlink()

    print(f"Generated Hebrew RTL PDF -> {OUT_PDF} ({OUT_PDF.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

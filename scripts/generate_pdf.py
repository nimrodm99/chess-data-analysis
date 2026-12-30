"""Generates the print-ready Hebrew RTL technical documentation PDF (docs/technical-documentation.pdf)
from live exported Gold Mart metrics (`docs/dashboard/data/chess_marts.json`).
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
          <strong>🇮🇱 ישראל (IL) במבט מהיר ({html.escape(meta['snapshot_date'])})</strong><br/>
          דירוג <strong>#{il_rank}</strong> מתוך {len(live_countries)} מדינות פעילות בממוצע Rapid ({il_r['mean_rating']:.1f}, חציון {il_r['median_rating']:.1f}) ·
          Blitz ממוצע: {il_b['mean_rating']:.1f} · Bullet ממוצע: {il_u['mean_rating']:.1f} ·
          שחקנים רשומים ב-API: <span dir="ltr">{il['api_listed_players']:,}</span> ({'תקרת 10,000' if il['is_capped_10k'] else 'ללא תקרה'}) ·
          שיעור מהאוכלוסייה: <span dir="ltr">{'≥' if il['is_capped_10k'] else ''}{il['listed_players_pct_population']:.4f}%</span>.
        </div>
        """

    return f"""<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>תיעוד טכני — chess-com-data-analysis</title>
  <style>
    @page {{
      size: A4 portrait;
      margin: 13mm;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      font-family: 'Segoe UI', 'Arial', 'Tahoma', sans-serif;
      color: #16181f;
      line-height: 1.48;
      font-size: 9.6pt;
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
      margin-bottom: 14px;
    }}
    .hero h1 {{
      margin: 0 0 6px 0;
      font-size: 18pt;
      color: #d4af37;
    }}
    .hero p {{
      margin: 0;
      font-size: 9.8pt;
      color: #dfd8c8;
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
      margin: 10px 0 14px;
    }}
    h2 {{
      font-size: 12.2pt;
      color: #14161c;
      border-right: 4px solid #d4af37;
      padding-right: 8px;
      margin: 14px 0 7px;
      break-after: avoid;
    }}
    .kpi-grid {{
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 12px;
    }}
    .kpi-card {{
      background: #f6f3ec;
      border: 1px solid #d8ceb8;
      border-radius: 8px;
      padding: 9px 10px;
      break-inside: avoid;
    }}
    .kpi-card .lbl {{ font-size: 7.8pt; color: #5b5e68; }}
    .kpi-card .val {{ font-size: 13pt; font-weight: 700; color: #0b0c0f; margin-top: 2px; }}
    .kpi-card .sub {{ font-size: 7.4pt; color: #7a5f11; margin-top: 1px; }}
    .summary-box {{
      background: #fbf6e6;
      border: 1px solid #d4af37;
      border-radius: 8px;
      padding: 9px 12px;
      margin: 10px 0;
      font-size: 9pt;
      break-inside: avoid;
    }}
    .cards-3 {{
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      margin-top: 6px;
    }}
    .card {{
      background: #f8f6f0;
      border: 1px solid #ded6c4;
      border-radius: 8px;
      padding: 9px 10px;
      font-size: 8.3pt;
      break-inside: avoid;
    }}
    .card strong {{ color: #7a5f11; display: block; margin-bottom: 3px; }}
    ul {{ margin: 4px 0 8px; padding-right: 18px; }}
    li {{ margin-bottom: 3px; }}
    table {{
      width: 100%;
      border-collapse: collapse;
      font-size: 7.8pt;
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
      padding: 4px 5px;
      border-bottom: 1px solid #e2dccf;
    }}
    tr {{ break-inside: avoid; page-break-inside: avoid; }}
    tbody tr:nth-child(even) {{ background: #faf8f3; }}
    tr.il-row {{ background: #fbf4dc !important; font-weight: 600; }}
    tr.offline-row {{ opacity: 0.65; background: #f2efe8 !important; }}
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
      font-family: Consolas, monospace;
      background: #efeae0;
      padding: 0 3px;
      border-radius: 3px;
      font-size: 8.3pt;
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
    <h1>♔ תיעוד טכני — <span dir="ltr">chess-com-data-analysis</span></h1>
    <p>מחסן נתונים אנליטי יומי מ-Chess.com Public API על גבי Databricks Free Edition, dbt Core ודשבורד ציבורי דו-לשוני (עברית / אנגלית).</p>
  </div>

  <div class="kpi-grid">
    <div class="kpi-card">
      <div class="lbl">מדינות במעקב</div>
      <div class="val">{len(live_countries)} / {meta['country_count']}</div>
      <div class="sub">{capped_cnt} עם תקרת 10,000</div>
    </div>
    <div class="kpi-card">
      <div class="lbl">שחקנים שנדגמו</div>
      <div class="val">{meta['total_sampled_players']:,}</div>
      <div class="sub">תאריך: <span dir="ltr">{html.escape(meta['snapshot_date'])}</span></div>
    </div>
    <div class="kpi-card">
      <div class="lbl">ממוצע עולמי Rapid</div>
      <div class="val">{gs_rapid['mean_rating']:.1f}</div>
      <div class="sub">חציון {gs_rapid['median_rating']:.1f} · Blitz {gs_blitz['mean_rating']:.1f}</div>
    </div>
    <div class="kpi-card">
      <div class="lbl">ממוצע Bullet / פעילות</div>
      <div class="val">{gs_bullet['mean_rating']:.1f}</div>
      <div class="sub">Rapid {gs_rapid['avg_games_per_player_per_day']:.2f} מש׳/שחקן/יום</div>
    </div>
  </div>

  {il_block}

  <h2>1. ארכיטקטורת הנתונים (Medallion + Kimball Star Schema)</h2>
  <ul>
    <li><strong>מקור הנתונים:</strong> <span dir="ltr"><code>https://api.chess.com/pub/</code></span> — רשימות שחקנים לפי מדינה, סטטיסטיקות Rapid/Blitz/Bullet, וארכיון משחקים חודשי, עם <span dir="ltr"><code>User-Agent</code></span> תיאורי, מנגנון Retry/Backoff עם Jitter, וחיבורים קבועים (HTTP Keep-Alive).</li>
    <li><strong>Bronze (Databricks Delta):</strong> 4 טבלאות בלתי-משתנות בפורמט <code>STRING</code> בתוך <span dir="ltr"><code>workspace.chess_com_dev</code></span> עם טעינה אידמפוטנטית מבוססת <span dir="ltr"><code>SHA-256</code></span> דרך Unity Catalog Volume (<span dir="ltr"><code>raw_landing</code></span>).</li>
    <li><strong>Silver (dbt Staging &amp; Intermediate):</strong> נרמול ואיחוד ל-grain של <span dir="ltr"><code>(snapshot_date, country_code, username, time_control)</code></span>, סינון טווח Elo חוקי (<span dir="ltr"><code>[100, 3500]</code></span>), ושמירת שחקני 0 משחקים במכנה של חישוב המשחקים/יום (חלון מתגלגל 30 יום).</li>
    <li><strong>Gold Core &amp; Marts:</strong> טבלאות ממד (<code>dim_country</code>, <code>dim_date</code>, <code>dim_time_control</code>), מעקב היסטורי <span dir="ltr"><code>SCD Type 2</code></span> (<code>snap_countries</code>), עובדות <code>incremental merge</code>, ו-4 מרטים אנליטיים ל-BI ולדשבורד.</li>
    <li><strong>בדיקות, CI ותזמון יומי:</strong> בדיקות יחידה ב-Pytest, בדיקות רגרסיה חובה לפני עדכון הדשבורד, <span dir="ltr"><code>dbt parse --target ci</code></span> ללא צורך בסודות, <span dir="ltr"><code>sqlfluff lint</code></span>, ו-workflow יומי ב-GitHub Actions (04:00 UTC) בדגימת ברירת מחדל של 200 שחקנים/מדינה ו-40 שחקנים לפעילות.</li>
  </ul>

  <h2>2. מגבלות ידועות ושקיפות סטטיסטית</h2>
  <div class="cards-3">
    <div class="card">
      <strong>1. תקרת 10,000 ושגיאת API 3024</strong>
      נקודת הקצה מחזירה לכל היותר 10,000 שחקנים למדינה (מדגם, לא מפקד; אחוז אוכלוסייה הוא חסם תחתון ≥). במדינות ענק ({", ".join(c["country_code"] for c in offline_countries) or "—"}), ה-API של Chess.com מחזיר כיום שגיאה פנימית <code>3024</code> והן מנוטרות יומית לשחזור אוטומטי.
    </div>
    <div class="card">
      <strong>2. דגל מדינה בבחירה עצמית</strong>
      דגל המדינה בפרופיל Chess.com נבחר ידנית על ידי המשתמש ואינו מאמת מגורים פיזיים או אזרחות.
    </div>
    <div class="card">
      <strong>3. טופ-20 מבוסס מדגם</strong>
      אין ל-API הציבורי טבלת דירוג רשמית למדינה. רשימת 20 החזקים מחושבת ע״י מיון המדגם היומי לפי דירוג נוכחי בלבד, כולל קישור ישיר לארכיון המשחקים של כל שחקן.
    </div>
  </div>

  <div class="ribbon"></div>

  <h2>3. תוצאות מדגם לפי מדינה (36 מדינות — ממוין לפי Rapid Elo)</h2>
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
        <th class="num">% מהאוכלוסייה</th>
        <th class="num">מש׳/שחקן/יום</th>
      </tr>
    </thead>
    <tbody>
      {"".join(rows_html)}
    </tbody>
  </table>

  <div class="footer">
    <span>מקור נתונים: Chess.com Public API · אוכלוסייה: World Bank SP.POP.TOTL / UN WPP 2024</span>
    <span dir="ltr">Generated from live snapshot {html.escape(meta['snapshot_date'])}</span>
  </div>
</body>
</html>
"""


def main() -> int:
    if not MARTS_JSON.exists():
        raise FileNotFoundError(f"Missing {MARTS_JSON}; run build_dashboards.py first.")
    marts = json.loads(MARTS_JSON.read_text(encoding="utf-8"))
    TEMP_HTML.write_text(build_html(marts), encoding="utf-8")
    try:
        res = subprocess.run(
            [sys.executable, str(RENDER_SCRIPT), "--input", str(TEMP_HTML), "--output", str(OUT_PDF)],
            check=False,
        )
        if res.returncode != 0 or not OUT_PDF.exists() or OUT_PDF.stat().st_size == 0:
            raise RuntimeError(f"PDF generation failed (rc={res.returncode})")
        print(f"[generate_pdf] Verified {OUT_PDF} ({OUT_PDF.stat().st_size / 1024:.1f} KB)", flush=True)
    finally:
        TEMP_HTML.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

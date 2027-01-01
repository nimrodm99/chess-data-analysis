/* Shared bilingual Bug Report / Feature Request modal.
 *
 * Privacy-first design:
 * - The site owner's email address is NEVER embedded in HTML, JS, or Git.
 * - Emails are forwarded via Web3Forms using an opaque public access key
 *   (TRAINER_CONFIG.FEEDBACK_WEB3FORMS_KEY).
 * - Submissions are also archived into Supabase `trainer_feedback` (insert-only RLS)
 *   when configured, so the owner never loses a report.
 */
(function (global) {
  "use strict";

  const COPY = {
    en: {
      title: "Report a Bug or Suggest an Idea",
      sub: "Sent privately to the site owner (no email address is exposed).",
      typeBug: "🐞 Bug Report",
      typeFeature: "💡 Feature Request",
      lblMessage: "Describe the bug or idea",
      phBug: "What happened? Which button or puzzle caused it?",
      phFeature: "What would make this site more useful for you?",
      lblContact: "Optional contact (Chess.com nickname or email for a reply)",
      phContact: "e.g. your nickname or email (optional)",
      btnCancel: "Cancel",
      btnSend: "Send Feedback",
      btnSending: "Sending...",
      errShort: "Please enter at least 5 characters.",
      errNotReady: "Could not send right now. Please try again in a moment.",
      okSent: "Thank you! Your message was sent privately.",
      contextNote: "Automatically includes: nickname, original game link, board FEN & moves (if in a puzzle), browser/device, and date/time."
    },
    he: {
      title: "דיווח על באג או בקשה לשיפור",
      sub: "נשלח באופן פרטי לבעל האתר (כתובת המייל אינה חשופה).",
      typeBug: "🐞 דיווח על באג",
      typeFeature: "💡 בקשה לשיפור",
      lblMessage: "תיאור הבאג או ההצעה",
      phBug: "מה קרה? באיזה כפתור או פאזל זה הופיע?",
      phFeature: "מה יעזור לך להפיק יותר מהאתר?",
      lblContact: "פרטי קשר אופציונליים (כינוי ב-Chess.com או מייל למענה)",
      phContact: "למשל כינוי או מייל (לא חובה)",
      btnCancel: "ביטול",
      btnSend: "שלח",
      btnSending: "שולח...",
      errShort: "אנא כתוב לפחות 5 תווים.",
      errNotReady: "לא ניתן היה לשלוח כרגע. נסה שוב בעוד רגע.",
      okSent: "תודה! ההודעה שלך נשלחה בהצלחה.",
      contextNote: "מצורף אוטומטית: כינוי, לינק למשחק, עמדת לוח (FEN) ומהלך מול פתרון (אם בפאזל), דפדפן/מכשיר ותאריך/שעה."
    }
  };

  function getLang() {
    const htmlLang = document.documentElement.getAttribute("lang");
    if (htmlLang === "he" || htmlLang === "en") return htmlLang;
    return localStorage.getItem("chess_dash_lang") === "he" ? "he" : "en";
  }

  function injectStyles() {
    if (document.getElementById("fbModalStyles")) return;
    const style = document.createElement("style");
    style.id = "fbModalStyles";
    style.textContent = `
      .fb-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(5, 7, 12, 0.72);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
        z-index: 9999;
        backdrop-filter: blur(3px);
      }
      .fb-backdrop.open { display: flex; }
      .fb-modal {
        width: 100%;
        max-width: 480px;
        background: var(--surface, #13151b);
        color: var(--text, #f5f2ea);
        border: 1px solid var(--border-strong, rgba(212, 175, 55, 0.42));
        border-radius: 14px;
        padding: 20px;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
        font-family: inherit;
      }
      .fb-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 12px;
      }
      .fb-header h3 {
        margin: 0 0 3px;
        font-size: 1.08rem;
        font-weight: 700;
        color: var(--text, #f5f2ea);
      }
      .fb-sub {
        margin: 0;
        font-size: 0.8rem;
        color: var(--muted, #989ca8);
      }
      .fb-close {
        background: transparent;
        border: 1px solid var(--border, #2b303d);
        color: var(--muted, #989ca8);
        border-radius: 8px;
        width: 30px;
        height: 30px;
        font-size: 1rem;
        cursor: pointer;
        flex-shrink: 0;
        line-height: 1;
      }
      .fb-close:hover {
        color: var(--text, #f5f2ea);
        border-color: var(--accent, #d4af37);
      }
      .fb-type-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
        margin-bottom: 12px;
      }
      .fb-type-btn {
        padding: 9px 10px;
        border-radius: 9px;
        border: 1px solid var(--border, #2b303d);
        background: var(--surface-alt, #1a1d25);
        color: var(--text, #f5f2ea);
        font-size: 0.84rem;
        font-weight: 600;
        font-family: inherit;
        cursor: pointer;
        transition: border-color 0.15s, background 0.15s, color 0.15s;
      }
      .fb-type-btn:hover { border-color: var(--accent, #d4af37); }
      .fb-type-btn.active {
        background: var(--accent, #d4af37);
        color: var(--accent-ink, #0b0c0f);
        border-color: var(--accent, #d4af37);
      }
      .fb-field { margin-bottom: 12px; }
      .fb-field label {
        display: block;
        font-size: 0.8rem;
        font-weight: 600;
        color: var(--text-soft, #d6d0c4);
        margin-bottom: 5px;
      }
      .fb-field textarea,
      .fb-field input[type="text"] {
        width: 100%;
        box-sizing: border-box;
        background: var(--surface-alt, #1a1d25);
        color: var(--text, #f5f2ea);
        border: 1px solid var(--border, #2b303d);
        border-radius: 9px;
        padding: 9px 11px;
        font-size: 0.88rem;
        font-family: inherit;
        outline: none;
      }
      .fb-field textarea {
        min-height: 110px;
        resize: vertical;
        line-height: 1.45;
      }
      .fb-field textarea:focus,
      .fb-field input[type="text"]:focus {
        border-color: var(--accent, #d4af37);
      }
      .fb-honeypot {
        position: absolute;
        left: -9999px;
        width: 1px;
        height: 1px;
        opacity: 0;
        pointer-events: none;
      }
      .fb-context-note {
        font-size: 0.74rem;
        color: var(--muted, #989ca8);
        margin-bottom: 10px;
      }
      .fb-status {
        display: none;
        font-size: 0.83rem;
        padding: 8px 11px;
        border-radius: 8px;
        margin-bottom: 10px;
        font-weight: 600;
      }
      .fb-status.visible { display: block; }
      .fb-status.ok {
        background: rgba(52, 211, 153, 0.14);
        border: 1px solid rgba(52, 211, 153, 0.42);
        color: var(--good, #34d399);
      }
      .fb-status.err {
        background: rgba(248, 113, 113, 0.14);
        border: 1px solid rgba(248, 113, 113, 0.42);
        color: var(--bad, #f87171);
      }
      .fb-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
      }
      .fb-btn {
        padding: 8px 14px;
        border-radius: 9px;
        border: 1px solid var(--border, #2b303d);
        background: var(--surface-alt, #1a1d25);
        color: var(--text, #f5f2ea);
        font-size: 0.84rem;
        font-weight: 600;
        font-family: inherit;
        cursor: pointer;
      }
      .fb-btn:hover:not(:disabled) { border-color: var(--accent, #d4af37); }
      .fb-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .fb-btn.primary {
        background: var(--accent, #d4af37);
        color: var(--accent-ink, #0b0c0f);
        border-color: var(--accent, #d4af37);
        font-weight: 700;
      }
      .fb-btn.primary:hover:not(:disabled) {
        background: var(--accent-hover, #e5c353);
        border-color: var(--accent-hover, #e5c353);
      }
    `;
    document.head.appendChild(style);
  }

  function buildModal() {
    if (document.getElementById("fbBackdrop")) return document.getElementById("fbBackdrop");
    injectStyles();

    const backdrop = document.createElement("div");
    backdrop.className = "fb-backdrop";
    backdrop.id = "fbBackdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.innerHTML = `
      <div class="fb-modal" id="fbModalBox">
        <div class="fb-header">
          <div>
            <h3 id="fbTitle"></h3>
            <p class="fb-sub" id="fbSub"></p>
          </div>
          <button class="fb-close" id="fbCloseX" type="button" aria-label="Close">×</button>
        </div>
        <form id="fbForm" novalidate>
          <div class="fb-type-row">
            <button type="button" class="fb-type-btn active" id="fbTypeBug" data-kind="bug"></button>
            <button type="button" class="fb-type-btn" id="fbTypeFeature" data-kind="feature"></button>
          </div>
          <div class="fb-field">
            <label for="fbMessage" id="fbLblMessage"></label>
            <textarea id="fbMessage" maxlength="2000" required></textarea>
          </div>
          <div class="fb-field">
            <label for="fbContact" id="fbLblContact"></label>
            <input type="text" id="fbContact" maxlength="200" autocomplete="off" />
          </div>
          <input type="text" id="fbBotcheck" class="fb-honeypot" tabindex="-1" autocomplete="off" aria-hidden="true" />
          <div class="fb-context-note" id="fbContextNote"></div>
          <div class="fb-status" id="fbStatus" aria-live="polite"></div>
          <div class="fb-actions">
            <button type="button" class="fb-btn" id="fbCancelBtn"></button>
            <button type="submit" class="fb-btn primary" id="fbSubmitBtn"></button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(backdrop);
    return backdrop;
  }

  function detectDeviceAndBrowser() {
    const ua = navigator.userAgent || "";
    const isIpad = /iPad/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isTablet = isIpad || /Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua);
    const isMobile = !isTablet && (/Mobi|Android|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) || window.innerWidth <= 640);
    const deviceType = isTablet ? "Tablet" : (isMobile ? "Mobile" : "Desktop");

    let browser = "Other";
    if (/Edg\//i.test(ua)) browser = "Edge";
    else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
    else if (navigator.brave && typeof navigator.brave.isBrave === "function") browser = "Brave";
    else if (/SamsungBrowser/i.test(ua)) browser = "Samsung Internet";
    else if (/Firefox\/|FxiOS/i.test(ua)) browser = "Firefox";
    else if (/Chrome\/|CriOS/i.test(ua)) browser = "Chrome";
    else if (/Safari/i.test(ua)) browser = "Safari";

    let os = "Other";
    if (/iPhone|iPad|iPod/i.test(ua) || isIpad) os = "iOS";
    else if (/Android/i.test(ua)) os = "Android";
    else if (/Windows/i.test(ua)) os = "Windows";
    else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
    else if (/Linux/i.test(ua)) os = "Linux";

    return {
      device_type: deviceType,
      browser,
      os,
      user_agent: ua
    };
  }

  function collectContext() {
    const trainerCtx = typeof global.getTrainerFeedbackContext === "function"
      ? global.getTrainerFeedbackContext()
      : null;

    const nickEl = document.getElementById("nicknameInput");
    const nick = (trainerCtx && trainerCtx.chess_username)
      || (nickEl && nickEl.value ? nickEl.value.trim() : "")
      || (localStorage.getItem("trainer_last_username") || "").trim()
      || null;

    const puz = trainerCtx && trainerCtx.puzzle ? trainerCtx.puzzle : null;
    const metaEl = document.getElementById("puzzleMeta");
    let puzzleKey = puz ? puz.puzzle_key : null;
    if (!puzzleKey && metaEl && metaEl.textContent) {
      const match = metaEl.textContent.match(/\bpz_[a-f0-9]{8}\b/i);
      if (match) puzzleKey = match[0];
    }

    const playedMove = puz && (puz.played_san || puz.played_uci)
      ? `${puz.played_san || "?"} (${puz.played_uci || "?"})`
      : null;
    const bestMove = puz && (puz.best_san || puz.best_uci)
      ? `${puz.best_san || "?"} (${puz.best_uci || "?"})`
      : null;

    const dev = detectDeviceAndBrowser();
    const now = new Date();
    let tz = "";
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch (_err) {
      tz = "";
    }
    const localTime = now.toLocaleString("en-GB", { hour12: false }) + (tz ? ` (${tz})` : "");

    return {
      chess_username: nick,
      game_url: puz ? puz.game_url : null,
      puzzle_key: puzzleKey,
      opponent: puz ? puz.opponent : null,
      move_number: puz ? puz.move_number : null,
      severity: puz ? puz.severity : null,
      player_color: puz ? puz.player_color : null,
      fen: puz ? puz.fen : null,
      played_move: playedMove,
      best_move: bestMove,
      device_type: dev.device_type,
      browser: dev.browser,
      os: dev.os,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      user_agent: dev.user_agent,
      reported_at_local: localTime,
      reported_at_iso: now.toISOString(),
      page_url: window.location.origin + window.location.pathname,
      lang: getLang()
    };
  }

  function initFeedback() {
    const triggerBtn = document.getElementById("feedbackBtn");
    if (!triggerBtn) return;

    const backdrop = buildModal();
    const modalBox = document.getElementById("fbModalBox");
    const titleEl = document.getElementById("fbTitle");
    const subEl = document.getElementById("fbSub");
    const closeX = document.getElementById("fbCloseX");
    const form = document.getElementById("fbForm");
    const typeBugBtn = document.getElementById("fbTypeBug");
    const typeFeatureBtn = document.getElementById("fbTypeFeature");
    const lblMessage = document.getElementById("fbLblMessage");
    const msgInput = document.getElementById("fbMessage");
    const lblContact = document.getElementById("fbLblContact");
    const contactInput = document.getElementById("fbContact");
    const botInput = document.getElementById("fbBotcheck");
    const contextNote = document.getElementById("fbContextNote");
    const statusEl = document.getElementById("fbStatus");
    const cancelBtn = document.getElementById("fbCancelBtn");
    const submitBtn = document.getElementById("fbSubmitBtn");

    let activeKind = "bug";

    function applyCopy() {
      const c = COPY[getLang()] || COPY.en;
      modalBox.setAttribute("dir", getLang() === "he" ? "rtl" : "ltr");
      titleEl.textContent = c.title;
      subEl.textContent = c.sub;
      typeBugBtn.textContent = c.typeBug;
      typeFeatureBtn.textContent = c.typeFeature;
      lblMessage.textContent = c.lblMessage;
      msgInput.placeholder = activeKind === "bug" ? c.phBug : c.phFeature;
      lblContact.textContent = c.lblContact;
      contactInput.placeholder = c.phContact;
      contextNote.textContent = c.contextNote;
      cancelBtn.textContent = c.btnCancel;
      submitBtn.textContent = c.btnSend;
    }

    function setStatus(text, kind) {
      if (!text) {
        statusEl.className = "fb-status";
        statusEl.textContent = "";
        return;
      }
      statusEl.className = `fb-status visible ${kind}`;
      statusEl.textContent = text;
    }

    function setKind(kind) {
      activeKind = kind === "feature" ? "feature" : "bug";
      typeBugBtn.classList.toggle("active", activeKind === "bug");
      typeFeatureBtn.classList.toggle("active", activeKind === "feature");
      const c = COPY[getLang()] || COPY.en;
      msgInput.placeholder = activeKind === "bug" ? c.phBug : c.phFeature;
    }

    function openModal() {
      applyCopy();
      setStatus("", "");
      backdrop.classList.add("open");
      setTimeout(() => msgInput.focus(), 40);
    }

    function closeModal() {
      backdrop.classList.remove("open");
    }

    triggerBtn.addEventListener("click", openModal);
    closeX.addEventListener("click", closeModal);
    cancelBtn.addEventListener("click", closeModal);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && backdrop.classList.contains("open")) closeModal();
    });
    typeBugBtn.addEventListener("click", () => setKind("bug"));
    typeFeatureBtn.addEventListener("click", () => setKind("feature"));

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const c = COPY[getLang()] || COPY.en;
      const message = String(msgInput.value || "").trim();
      const contact = String(contactInput.value || "").trim();

      // Honeypot check: silently fake success for bots
      if (botInput.value) {
        setStatus(c.okSent, "ok");
        form.reset();
        setKind("bug");
        return;
      }

      if (message.length < 5) {
        setStatus(c.errShort, "err");
        msgInput.focus();
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = c.btnSending;
      setStatus("", "");

      const ctx = collectContext();
      const cfg = global.TRAINER_CONFIG || {};
      const web3Key = String(cfg.FEEDBACK_WEB3FORMS_KEY || "").trim();
      const sbUrl = String(cfg.SUPABASE_URL || "").trim().replace(/\/$/, "");
      const sbKey = String(cfg.SUPABASE_ANON_KEY || "").trim();

      const tasks = [];

      // Channel 1: Private email forwarding via Web3Forms (never exposes owner email)
      if (web3Key) {
        const subject = activeKind === "bug"
          ? "[Chess Trainer] Bug Report"
          : "[Chess Trainer] Feature Request";
        const bodyLines = [
          message,
          "",
          `=== Automatic Diagnostic Details ===`,
          `Type: ${activeKind}`,
          `Contact: ${contact || "(none)"}`,
          `Date & Time: ${ctx.reported_at_local} [${ctx.reported_at_iso}]`,
          `Chess.com User: ${ctx.chess_username || "(none)"}`,
          `Original Game: ${ctx.game_url || "(none)"}`,
          ctx.puzzle_key ? `Puzzle: ${ctx.puzzle_key} (Move ${ctx.move_number || "?"}, ${ctx.severity || "?"}, Color: ${ctx.player_color || "?"}, vs ${ctx.opponent || "?"})` : `Puzzle: (none active)`,
          ctx.fen ? `FEN: ${ctx.fen}` : "",
          ctx.played_move || ctx.best_move ? `Played vs Best: ${ctx.played_move || "?"}  →  ${ctx.best_move || "?"}` : "",
          `Device / Browser: ${ctx.device_type} · ${ctx.os} · ${ctx.browser} (${ctx.viewport})`,
          `Page: ${ctx.page_url} | Lang: ${ctx.lang}`,
          `User-Agent: ${ctx.user_agent}`
        ].filter(Boolean).join("\n");

        const payload = {
          access_key: web3Key,
          subject,
          from_name: "Chess Blunder Trainer",
          message: bodyLines,
          botcheck: ""
        };
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
          payload.replyto = contact;
        }
        tasks.push(
          fetch("https://api.web3forms.com/submit", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(payload)
          }).then((r) => r.ok)
            .catch(() => false)
        );
      }

      // Channel 2: Insert-only backup row in Supabase `trainer_feedback`
      if (sbUrl && sbKey) {
        tasks.push(
          fetch(`${sbUrl}/rest/v1/trainer_feedback`, {
            method: "POST",
            headers: {
              apikey: sbKey,
              Authorization: `Bearer ${sbKey}`,
              "Content-Type": "application/json",
              Prefer: "return=minimal"
            },
            body: JSON.stringify({
              kind: activeKind,
              message,
              contact: contact || null,
              page_url: ctx.page_url,
              context: ctx
            })
          }).then((r) => r.ok)
            .catch(() => false)
        );
      }

      const results = tasks.length ? await Promise.all(tasks) : [];
      const sentAny = results.some(Boolean);

      submitBtn.disabled = false;
      submitBtn.textContent = c.btnSend;

      if (sentAny) {
        setStatus(c.okSent, "ok");
        msgInput.value = "";
        contactInput.value = "";
        setTimeout(() => closeModal(), 1500);
      } else {
        setStatus(c.errNotReady, "err");
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initFeedback);
  } else {
    initFeedback();
  }
})(window);

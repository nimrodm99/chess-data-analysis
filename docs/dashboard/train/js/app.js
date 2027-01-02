/* Main controller for the Chess Blunder Puzzles trainer tab (bilingual EN/HE). */
(function () {
  "use strict";

  const EVAL_TOLERANCE_CP = 35;

  const ui = {
    themeBtn: document.getElementById("themeToggleBtn"),
    langBtn: document.getElementById("langToggleBtn"),
    accountBtn: document.getElementById("accountBtn"),
    modeBadge: document.getElementById("modeBadge"),
    engineBadge: document.getElementById("engineBadge"),
    nicknameInput: document.getElementById("nicknameInput"),
    monthsSelect: document.getElementById("monthsSelect"),
    fetchBtn: document.getElementById("fetchBtn"),
    demoBtn: document.getElementById("demoBtn"),
    scanMoreBtn: document.getElementById("scanMoreBtn"),
    stopBtn: document.getElementById("stopBtn"),
    progressPanel: document.getElementById("progressPanel"),
    progressLabel: document.getElementById("progressLabel"),
    progressCount: document.getElementById("progressCount"),
    progressFill: document.getElementById("progressFill"),
    statusBanner: document.getElementById("statusBanner"),
    boardContainer: document.getElementById("boardContainer"),
    puzzleSolvedPill: document.getElementById("puzzleSolvedPill"),
    puzzleStepsPill: document.getElementById("puzzleStepsPill"),
    puzzleSeverityPill: document.getElementById("puzzleSeverityPill"),
    puzzlePrompt: document.getElementById("puzzlePrompt"),
    puzzleFeedback: document.getElementById("puzzleFeedback"),
    explainBox: document.getElementById("explainBox"),
    puzzleMeta: document.getElementById("puzzleMeta"),
    hintBtn: document.getElementById("hintBtn"),
    mistakeBtn: document.getElementById("mistakeBtn"),
    solutionBtn: document.getElementById("solutionBtn"),
    resetBtn: document.getElementById("resetBtn"),
    prevBtn: document.getElementById("prevBtn"),
    nextBtn: document.getElementById("nextBtn"),
    showRetiredCheck: document.getElementById("showRetiredCheck"),
    filterSeverity: document.getElementById("filterSeverity"),
    filterTimeClass: document.getElementById("filterTimeClass"),
    kpiSolved: document.getElementById("kpiSolved"),
    kpiAccuracy: document.getElementById("kpiAccuracy"),
    kpiStreak: document.getElementById("kpiStreak"),
    kpiLongest: document.getElementById("kpiLongest"),
    goalRingFg: document.getElementById("goalRingFg"),
    goalRingText: document.getElementById("goalRingText"),
    goalSub: document.getElementById("goalSub"),
    dailyGoalSelect: document.getElementById("dailyGoalSelect"),
    queueDuePill: document.getElementById("queueDuePill"),
    queueRetiredPill: document.getElementById("queueRetiredPill"),
    queueBlunderFreePill: document.getElementById("queueBlunderFreePill"),
    badgesGrid: document.getElementById("badgesGrid"),
    toggleRatingLine: document.getElementById("toggleRatingLine"),
    togglePuzzlesLine: document.getElementById("togglePuzzlesLine"),
    chartTcSelect: document.getElementById("chartTcSelect"),
    dualChartBox: document.getElementById("dualChartBox"),
    jumpToChartBtn: document.getElementById("jumpToChartBtn"),
    progressChartSection: document.getElementById("progressChartSection"),
    jumpToHistoryBtn: document.getElementById("jumpToHistoryBtn"),
    jumpToHistoryFromBoardBtn: document.getElementById("jumpToHistoryFromBoardBtn"),
    historySection: document.getElementById("historySection"),
    historyStatusFilter: document.getElementById("historyStatusFilter"),
    historyBody: document.getElementById("historyBody"),
    promoModal: document.getElementById("promoModal"),
    promoRow: document.getElementById("promoRow"),
    accountModal: document.getElementById("accountModal"),
    accountModalBody: document.getElementById("accountModalBody"),
    accountSignInBtn: document.getElementById("accountSignInBtn"),
    accountSignOutBtn: document.getElementById("accountSignOutBtn"),
    accountCloseBtn: document.getElementById("accountCloseBtn")
  };

  let theme = localStorage.getItem("chess_dash_theme") || "dark";
  let lang = localStorage.getItem("chess_dash_lang") || "en";
  let engineModeState = "ready"; // ready | loading | wasm | js-fallback
  let state = TrainerStorage.createEmptyState("");
  let fetchedGames = [];
  let stopRequested = false;
  let scanning = false;
  let currentPuzzle = null;
  let currentPuzzleResolved = false;
  let puzzleAttemptClean = true; // true only before any wrong move, Reset, or Show Solution
  let lastExplainMode = null; // null | "mistake" | "best"
  let hintLevel = 0;
  let sessionDoneKeys = new Set();
  let sessionAttemptedKeys = new Set();
  let puzzleNavHistory = [];
  let puzzleNavIndex = -1;
  let activePvUci = [];
  let currentPvIndex = 0;
  let currentBoardFen = "";
  let totalPlayerSteps = 1;
  let currentStepNum = 1;
  let puzzleRenderToken = 0;

  const engine = new StockfishEngine();
  const cloud = new SupabaseSync();
  const chart = new DualProgressChart(ui.dualChartBox);

  const board = new ChessBoardUI(ui.boardContainer, {
    onMove: handleUserMove,
    onPromoteRequest: openPromotionModal
  });

  function t(key, vars) {
    const dict = (window.TRAINER_I18N && window.TRAINER_I18N[lang]) || window.TRAINER_I18N.en;
    let str = (dict && dict[key] !== undefined) ? dict[key] : (window.TRAINER_I18N.en[key] || key);
    if (vars && typeof str === "string") {
      Object.entries(vars).forEach(([k, v]) => {
        str = str.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
      });
    }
    return str;
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function applyLocaleAndTheme() {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.setAttribute("lang", lang);
    document.documentElement.setAttribute("dir", lang === "he" ? "rtl" : "ltr");
    document.title = t("pageTitle");

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (key) el.textContent = t(key);
    });
    document.querySelectorAll("[data-i18n-html]").forEach((el) => {
      const key = el.getAttribute("data-i18n-html");
      if (key) el.innerHTML = t(key);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.getAttribute("data-i18n-placeholder");
      if (key) el.setAttribute("placeholder", t(key));
    });

    ui.themeBtn.textContent = theme === "dark" ? t("themeLight") : t("themeDark");
    ui.langBtn.textContent = t("langSwitch");
    if (ui.dailyGoalSelect) {
      Array.from(ui.dailyGoalSelect.options).forEach((opt) => {
        opt.textContent = t("goalOptionTpl", { n: opt.value });
      });
    }
    updateEngineBadge();
    updateAccountUi();
    updateScanMoreVisibility();
    renderStatsAndGamification();
    if (currentPuzzle) {
      renderPuzzleText();
      if (lastExplainMode) renderExplanation(lastExplainMode);
    } else {
      renderCurrentPuzzle();
    }
  }

  function updateEngineBadge() {
    if (engineModeState === "loading") {
      ui.engineBadge.textContent = t("engineLoading");
      ui.engineBadge.className = "pill";
    } else if (engineModeState === "wasm") {
      ui.engineBadge.textContent = t("engineWasm");
      ui.engineBadge.className = "pill good";
    } else if (engineModeState === "js-fallback") {
      ui.engineBadge.textContent = t("engineJs");
      ui.engineBadge.className = "pill good";
    } else {
      ui.engineBadge.textContent = t("engineReady");
      ui.engineBadge.className = "pill";
    }
  }

  function showStatus(msg, kind) {
    if (!msg) {
      ui.statusBanner.className = "status-banner";
      ui.statusBanner.textContent = "";
      return;
    }
    ui.statusBanner.className = `status-banner visible ${kind || "info"}`;
    ui.statusBanner.textContent = msg;
  }

  function setFeedback(msg, kind) {
    ui.puzzleFeedback.className = `puzzle-feedback ${kind || ""}`;
    ui.puzzleFeedback.textContent = msg;
  }

  function hideExplanation() {
    lastExplainMode = null;
    ui.explainBox.className = "explain-box";
    ui.explainBox.innerHTML = "";
  }

  function ensurePuzzleExplanations(puzzle) {
    if (!puzzle || !window.TrainerExplainer) return puzzle;
    if (
      puzzle.explainerVersion === 2 &&
      puzzle.mistakeReasonHe &&
      puzzle.bestReasonHe &&
      puzzle.mistakeReasonEn &&
      puzzle.bestReasonEn
    ) {
      return puzzle;
    }
    // Recompute explanations (also clears stale spoiler strings from older cached puzzles)
    try {
      const mExp = window.TrainerExplainer.explainMistake({
        fen: puzzle.fen,
        playedUci: puzzle.playedUci,
        bestUci: puzzle.bestUci,
        bestIsMate: Boolean(puzzle.bestIsMate),
        bestCp: Number(puzzle.bestEvalCp || 0),
        playedIsMate: Boolean(puzzle.playedIsMate),
        playedCp: Number(puzzle.playedEvalCp || 0),
        mistakePvUci: puzzle.mistakePvUci || []
      });
      const bExp = window.TrainerExplainer.explainBest({
        fen: puzzle.fen,
        bestUci: puzzle.bestUci,
        bestIsMate: Boolean(puzzle.bestIsMate),
        bestCp: Number(puzzle.bestEvalCp || 0),
        bestPvUci: puzzle.bestPvUci || []
      });
      puzzle.mistakeReasonHe = mExp.he;
      puzzle.mistakeReasonEn = mExp.en;
      puzzle.bestReasonHe = bExp.he;
      puzzle.bestReasonEn = bExp.en;
      puzzle.explainerVersion = 2;
    } catch (_err) {
      // Keep fallback safe
    }
    return puzzle;
  }

  function renderExplanation(mode) {
    if (!currentPuzzle) {
      hideExplanation();
      return;
    }
    lastExplainMode = mode;
    ensurePuzzleExplanations(currentPuzzle);

    const mistakeTxt = lang === "he" ? currentPuzzle.mistakeReasonHe : currentPuzzle.mistakeReasonEn;
    const bestTxt = lang === "he" ? currentPuzzle.bestReasonHe : currentPuzzle.bestReasonEn;
    const playedSan = `<span dir="ltr">${escapeHtml(currentPuzzle.playedSan)}</span>`;
    const bestSan = `<span dir="ltr">${escapeHtml(currentPuzzle.bestSan)}</span>`;

    if (mode === "mistake") {
      const lineHtml = currentPuzzle.mistakePvSan
        ? `<div class="explain-line">${t("explainLineLabel")} <code>${escapeHtml(currentPuzzle.mistakePvSan)}</code></div>`
        : "";
      ui.explainBox.className = "explain-box open mistake";
      ui.explainBox.innerHTML = `
        <div class="explain-section">
          <div class="explain-title bad">${t("explainMistakeTitle").replace("{played}", playedSan)}</div>
          <div>${escapeHtml(mistakeTxt || "")}</div>
          ${lineHtml}
        </div>`;
    } else if (mode === "best") {
      const bestLineHtml = currentPuzzle.bestPvSan
        ? `<div class="explain-line">${t("explainLineLabel")} <code>${escapeHtml(currentPuzzle.bestPvSan)}</code></div>`
        : "";
      const mistakeBlock = mistakeTxt
        ? `<div class="explain-section">
             <div class="explain-title bad">${t("explainMistakeTitle").replace("{played}", playedSan)}</div>
             <div>${escapeHtml(mistakeTxt)}</div>
           </div>`
        : "";
      ui.explainBox.className = "explain-box open best";
      ui.explainBox.innerHTML = `
        <div class="explain-section">
          <div class="explain-title good">${t("explainBestTitle").replace("{best}", bestSan)}</div>
          <div>${escapeHtml(bestTxt || "")}</div>
          ${bestLineHtml}
        </div>
        ${mistakeBlock}`;
    }
  }

  function openPromotionModal(color, cb) {
    ui.promoRow.innerHTML = "";
    ["q", "r", "b", "n"].forEach((pieceType) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "promo-btn";
      btn.setAttribute("aria-label", `Promote to ${pieceType}`);
      btn.innerHTML = TrainerPieceImg(color, pieceType);
      btn.addEventListener("click", () => {
        ui.promoModal.classList.remove("open");
        cb(pieceType);
      });
      ui.promoRow.appendChild(btn);
    });
    ui.promoModal.classList.add("open");
  }

  function updateAccountUi() {
    if (cloud.user) {
      ui.modeBadge.textContent = t("modeSynced", { email: cloud.user.email || "Account" });
      ui.modeBadge.className = "pill good";
      ui.accountBtn.textContent = t("btnAccount");
      ui.accountBtn.className = "btn sm";
      ui.accountSignInBtn.style.display = "none";
      ui.accountSignOutBtn.style.display = "inline-flex";
      ui.accountModalBody.textContent = t("accountBodySignedIn");
    } else if (cloud.configured) {
      ui.modeBadge.textContent = t("modeGuest");
      ui.modeBadge.className = "pill neutral";
      ui.accountBtn.textContent = t("btnSignInSync");
      ui.accountBtn.className = "btn sm btn-sync-cta";
      ui.accountSignInBtn.style.display = "inline-flex";
      ui.accountSignOutBtn.style.display = "none";
      ui.accountModalBody.textContent = t("accountBodyConfigured");
    } else {
      ui.modeBadge.textContent = t("modeGuest");
      ui.modeBadge.className = "pill neutral";
      ui.accountBtn.textContent = t("btnCloudSync");
      ui.accountBtn.className = "btn sm";
      ui.accountSignInBtn.style.display = "none";
      ui.accountSignOutBtn.style.display = "none";
      ui.accountModalBody.textContent = t("accountBodyGuestOnly");
    }
  }

  function renderStatsAndGamification() {
    const today = TrainerStorage.todayUtc();
    const todaySnap = state.dailySnapshots[today] || { solvedToday: 0 };
    const solvedToday = Number(todaySnap.solvedToday || 0);
    const goal = Number(state.dailyGoal || 5);
    if (ui.dailyGoalSelect) {
      ui.dailyGoalSelect.value = String(goal);
    }
    const ratio = Math.min(solvedToday / Math.max(goal, 1), 1);

    ui.kpiSolved.textContent = String(state.totalSolved || 0);
    const acc = state.totalAttempts > 0 ? Math.round((state.totalSolved / state.totalAttempts) * 100) : 0;
    ui.kpiAccuracy.textContent = state.totalAttempts > 0 ? `${acc}%` : "—";
    ui.kpiStreak.textContent = `${state.currentStreak || 0}${lang === "he" ? "" : "d"}`;
    ui.kpiLongest.textContent = t("kpiBestStreak", { n: state.longestStreak || 0 });

    const circumference = 2 * Math.PI * 29;
    ui.goalRingFg.setAttribute("stroke-dasharray", `${circumference.toFixed(1)}`);
    ui.goalRingFg.setAttribute("stroke-dashoffset", `${(circumference * (1 - ratio)).toFixed(1)}`);
    ui.goalRingText.textContent = `${solvedToday}/${goal}`;
    ui.goalSub.textContent = solvedToday >= goal
      ? t("goalDone")
      : t("goalRemaining", { n: goal - solvedToday });

    const allPuzzles = Object.values(state.puzzles || {});
    const dueCount = allPuzzles.filter((p) => !p.retired).length;
    const retiredCount = allPuzzles.filter((p) => p.retired).length;
    ui.queueDuePill.textContent = t("pillDue", { n: dueCount });
    ui.queueRetiredPill.textContent = t("pillRetired", { n: retiredCount });
    ui.queueBlunderFreePill.textContent = t("pillBlunderFree", { n: state.blunderFreeGames || 0 });

    const badgeDict = (window.TRAINER_I18N[lang] && window.TRAINER_I18N[lang].badges) || window.TRAINER_I18N.en.badges;
    ui.badgesGrid.innerHTML = TrainerStorage.BADGE_DEFS.map((b) => {
      const earned = (state.badges || []).includes(b.id);
      const loc = badgeDict[b.id] || { name: b.name, desc: b.desc };
      return `
        <div class="badge-tile ${earned ? "earned" : ""}" title="${escapeHtml(loc.desc)}">
          <div class="badge-icon">${b.icon}</div>
          <div class="badge-name">${escapeHtml(loc.name)}</div>
          <div class="badge-desc">${escapeHtml(loc.desc)}</div>
        </div>`;
    }).join("");

    const uniqueHistory = [];
    const seenHistoryIds = new Set();
    const seenHistorySigs = new Set();
    for (const h of state.history || []) {
      if (!h) continue;
      const hid = h.id || `${h.date}|${h.playedSan}|${h.gameUrl}`;
      const sig = h.gameUrl ? `${h.gameUrl}|${h.playedSan || ""}|${h.bestSan || ""}` : "";
      if (seenHistoryIds.has(hid) || (sig && seenHistorySigs.has(sig))) continue;
      seenHistoryIds.add(hid);
      if (sig) seenHistorySigs.add(sig);
      uniqueHistory.push(h);
      if (uniqueHistory.length >= 25) break;
    }

    const getRowStreak = (h) => {
      const pObj = state.puzzles && state.puzzles[h.id];
      return pObj ? (pObj.retired ? 2 : Math.min(2, Number(pObj.correctStreak || 0))) : (h.solved ? 1 : 0);
    };
    const histFilter = ui.historyStatusFilter ? ui.historyStatusFilter.value : "all";
    const filteredHistory = uniqueHistory.filter((h) => {
      if (histFilter === "0") return getRowStreak(h) === 0;
      if (histFilter === "1") return getRowStreak(h) === 1;
      if (histFilter === "2") return getRowStreak(h) >= 2;
      return true;
    });

    if (!uniqueHistory.length) {
      ui.historyBody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:16px">${escapeHtml(t("historyEmpty"))}</td></tr>`;
    } else if (!filteredHistory.length) {
      ui.historyBody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:16px">${escapeHtml(t("historyFilterEmpty"))}</td></tr>`;
    } else {
      ui.historyBody.innerHTML = filteredHistory.map((h) => {
        const pObj = state.puzzles && state.puzzles[h.id];
        const hasPuzzle = Boolean(pObj);
        const streak = getRowStreak(h);
        const masteryClass = streak >= 2 ? "good" : (streak === 1 ? "warn" : "neutral");
        return `
        <tr${hasPuzzle ? ` class="history-row-clickable" data-puzzle-id="${escapeHtml(h.id)}"` : ""}>
          <td><span dir="ltr">${escapeHtml(h.date)}</span></td>
          <td><span class="pill ${h.solved ? "good" : "bad"}">${h.solved ? t("resSolved") : t("resRetry")}</span></td>
          <td><span class="pill ${masteryClass}" dir="ltr">${streak}/2</span></td>
          <td><span class="pill ${severityPillClass(h.severity)}">${severityLabel(h.severity)}</span></td>
          <td><span dir="ltr">${escapeHtml(h.playedSan)} → ${h.solved ? `<strong>${escapeHtml(h.bestSan)}</strong>` : "?"}</span></td>
          <td><a href="${escapeHtml(h.gameUrl)}" target="_blank" rel="noopener noreferrer">${t("linkGame")}</a></td>
        </tr>`;
      }).join("");
    }

    chart.render(state, lang);
  }

  function tcLabel(tc) {
    if (tc === "blitz") return t("tcBlitz");
    if (tc === "bullet") return t("tcBullet");
    return t("tcRapid");
  }

  function severityLabel(sev) {
    if (sev === "blunder") return t("sevBlunder");
    if (sev === "miss") return t("sevMiss");
    return t("sevMistake");
  }

  function severityPillClass(sev) {
    if (sev === "blunder") return "bad";
    if (sev === "miss") return "warn";
    return "";
  }

  function updateSolvedPill() {
    if (!ui.puzzleSolvedPill) return;
    if (!currentPuzzle) {
      ui.puzzleSolvedPill.classList.add("hidden");
      return;
    }
    const streak = Number(currentPuzzle.correctStreak || 0);
    if (currentPuzzle.retired || streak >= 2) {
      ui.puzzleSolvedPill.textContent = t("pillSolvedRetired");
      ui.puzzleSolvedPill.className = "pill good";
    } else if (streak === 1) {
      ui.puzzleSolvedPill.textContent = t("pillSolvedOnce");
      ui.puzzleSolvedPill.className = "pill good";
    } else {
      ui.puzzleSolvedPill.textContent = t("pillSolvedZero");
      ui.puzzleSolvedPill.className = "pill neutral";
    }
  }

  function renderPuzzleText() {
    if (!currentPuzzle) return;
    updateSolvedPill();
    const sevLabel = severityLabel(currentPuzzle.severity);
    ui.puzzleSeverityPill.textContent = t("pillMove", { sev: sevLabel, num: currentPuzzle.moveNumber });
    ui.puzzleSeverityPill.className = `pill ${severityPillClass(currentPuzzle.severity)}`;
    ui.puzzlePrompt.innerHTML = t("promptActive", {
      opp: `<span dir="ltr">${escapeHtml(currentPuzzle.opponent || "?")}</span>`,
      played: `<span dir="ltr">${escapeHtml(currentPuzzle.playedSan)}</span>`,
      sev: sevLabel,
      color: currentPuzzle.playerColor === "w" ? t("colorWhite") : t("colorBlack")
    });
    ui.puzzleMeta.className = "puzzle-meta-row puzzle-opponent-bar visible";
    const keyTag = currentPuzzle.puzzleKey
      ? ` · <span dir="ltr" style="opacity:0.68;font-family:monospace;font-size:0.74rem">${escapeHtml(currentPuzzle.puzzleKey)}</span>`
      : "";
    ui.puzzleMeta.innerHTML =
      `<span>${t("gameVsMeta", {
        opp: `<span dir="ltr">${escapeHtml(currentPuzzle.opponent || "?")}</span>`,
        oppRating: `<span dir="ltr">${escapeHtml(currentPuzzle.opponentRating || "?")}</span>`,
        date: `<span dir="ltr">${escapeHtml(currentPuzzle.date)}</span>`,
        tc: escapeHtml(tcLabel(currentPuzzle.timeClass))
      })}${keyTag}</span>` +
      `<a href="${escapeHtml(currentPuzzle.gameUrl)}" target="_blank" rel="noopener noreferrer">${t("viewOriginalGame")}</a>`;
  }

  function computeActivePv(puzzle) {
    if (!puzzle || !puzzle.fen) return [];
    const rawPv = Array.isArray(puzzle.bestPvUci) && puzzle.bestPvUci.length
      ? puzzle.bestPvUci.slice(0, 5)
      : (puzzle.bestUci ? [puzzle.bestUci] : []);
    const g = new Chess(puzzle.fen);
    const valid = [];
    for (const uci of rawPv) {
      if (!uci || uci.length < 4) break;
      const mv = g.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.slice(4, 5) || undefined
      });
      if (!mv) break;
      valid.push(uci);
    }
    if (!valid.length && puzzle.bestUci) valid.push(puzzle.bestUci);
    // Puzzle must end on a player move (odd number of plies: 1, 3, or 5)
    if (valid.length % 2 === 0 && valid.length > 1) {
      valid.pop();
    }
    return valid;
  }

  function updateStepPill() {
    if (!ui.puzzleStepsPill) return;
    if (currentPuzzle && totalPlayerSteps > 1) {
      ui.puzzleStepsPill.textContent = t("pillStepProgress", { step: currentStepNum, total: totalPlayerSteps });
      ui.puzzleStepsPill.classList.remove("hidden");
    } else {
      ui.puzzleStepsPill.classList.add("hidden");
    }
  }

  function renderCurrentPuzzle() {
    puzzleRenderToken += 1;
    hideExplanation();
    if (!currentPuzzle) {
      activePvUci = [];
      currentPvIndex = 0;
      currentBoardFen = "";
      totalPlayerSteps = 1;
      currentStepNum = 1;
      updateSolvedPill();
      updateStepPill();
      ui.puzzleSeverityPill.textContent = t("pillReady");
      ui.puzzleSeverityPill.className = "pill neutral";
      const totalSavedPuzzles = Object.keys(state.puzzles || {}).length;
      const hasActiveFilter = (ui.filterSeverity && ui.filterSeverity.value !== "all") ||
        (ui.filterTimeClass && ui.filterTimeClass.value !== "all");
      if (totalSavedPuzzles > 0) {
        ui.puzzlePrompt.innerHTML = hasActiveFilter ? t("promptFilterEmpty") : t("promptAllCaughtUp");
      } else {
        ui.puzzlePrompt.innerHTML = state.analyzedGameUrls.length > 0 ? t("promptNoneFound") : t("promptEmpty");
      }
      ui.puzzleMeta.className = "puzzle-meta-row puzzle-opponent-bar";
      ui.puzzleMeta.innerHTML = "";
      setFeedback(t("fbWaiting"), "");
      ui.hintBtn.disabled = true;
      ui.mistakeBtn.disabled = true;
      ui.solutionBtn.disabled = true;
      ui.resetBtn.disabled = true;
      ui.prevBtn.disabled = puzzleNavIndex <= 0;
      ui.nextBtn.disabled = true;
      board.setInteractive(false);
      board.renderEmpty();
      return;
    }

    renderPuzzleText();

    activePvUci = computeActivePv(currentPuzzle);
    currentPvIndex = 0;
    currentBoardFen = currentPuzzle.fen;
    totalPlayerSteps = Math.max(1, Math.ceil(activePvUci.length / 2));
    currentStepNum = 1;
    updateStepPill();

    const hl = {};
    if (currentPuzzle.lastMoveFrom) hl[currentPuzzle.lastMoveFrom] = "hl-last";
    if (currentPuzzle.lastMoveTo) hl[currentPuzzle.lastMoveTo] = "hl-last";

    board.setPosition(currentBoardFen, currentPuzzle.playerColor, hl);
    board.setInteractive(true);
    currentPuzzleResolved = false;
    const pKey = currentPuzzle.puzzleKey || currentPuzzle.id;
    puzzleAttemptClean = !sessionDoneKeys.has(pKey) && !sessionAttemptedKeys.has(pKey);
    hintLevel = 0;

    setFeedback(totalPlayerSteps > 1 ? t("fbMakeMoveMulti", { total: totalPlayerSteps }) : t("fbMakeMove"), "");
    ui.hintBtn.disabled = false;
    ui.mistakeBtn.disabled = false;
    ui.solutionBtn.disabled = false;
    ui.resetBtn.disabled = false;
    ui.prevBtn.disabled = puzzleNavIndex <= 0;
    ui.nextBtn.disabled = false;
  }

  function loadPrevPuzzle() {
    if (puzzleNavIndex <= 0) return;
    for (let i = puzzleNavIndex - 1; i >= 0; i--) {
      const p = state.puzzles && state.puzzles[puzzleNavHistory[i]];
      if (p) {
        puzzleNavIndex = i;
        currentPuzzle = p;
        renderCurrentPuzzle();
        return;
      }
    }
  }

  function loadNextPuzzle() {
    // If user stepped backward in history, step forward along already-visited puzzles first
    if (puzzleNavIndex >= 0 && puzzleNavIndex < puzzleNavHistory.length - 1) {
      for (let i = puzzleNavIndex + 1; i < puzzleNavHistory.length; i++) {
        const p = state.puzzles && state.puzzles[puzzleNavHistory[i]];
        if (p) {
          puzzleNavIndex = i;
          currentPuzzle = p;
          renderCurrentPuzzle();
          return;
        }
      }
    }

    const queue = TrainerStorage.getPuzzleQueue(state, ui.showRetiredCheck.checked, {
      excludeKeys: Array.from(sessionDoneKeys),
      severity: ui.filterSeverity ? ui.filterSeverity.value : "all",
      timeClass: ui.filterTimeClass ? ui.filterTimeClass.value : "all"
    });
    if (!queue.length) {
      currentPuzzle = null;
      puzzleNavIndex = puzzleNavHistory.length;
      renderCurrentPuzzle();
      return;
    }

    const visitedSet = new Set(puzzleNavHistory);
    let next = queue.find((p) => !visitedSet.has(p.id));
    if (!next) {
      const curIdx = currentPuzzle ? queue.findIndex((p) => p.id === currentPuzzle.id) : -1;
      if (curIdx >= 0 && queue.length > 1) {
        next = queue[(curIdx + 1) % queue.length];
      } else {
        next = queue[0];
      }
    }

    if (puzzleNavHistory[puzzleNavHistory.length - 1] !== next.id) {
      puzzleNavHistory.push(next.id);
    }
    puzzleNavIndex = puzzleNavHistory.length - 1;
    currentPuzzle = next;
    renderCurrentPuzzle();
  }

  async function maybeSyncCloud() {
    if (cloud.configured && cloud.user && state.username) {
      try {
        const cloudState = await cloud.loadCloudState(state.username);
        if (cloudState) {
          state = TrainerStorage.mergeStates(state, cloudState);
          TrainerStorage.saveState(state);
          renderStatsAndGamification();
        }
        await cloud.pushState(state);
      } catch (_err) {
        // Keep localStorage intact if offline
      }
    }
  }

  async function handleUserMove(fromSq, toSq, promotion) {
    if (!currentPuzzle || currentPuzzleResolved) return;
    const uci = `${fromSq}${toSq}${promotion || ""}`;
    const posFen = currentBoardFen || currentPuzzle.fen;
    const testGame = new Chess(posFen);
    const mv = testGame.move({ from: fromSq, to: toSq, promotion: promotion || undefined });
    if (!mv) return;

    const expectedUci = activePvUci[currentPvIndex] || currentPuzzle.bestUci;
    const exactMatch = uci === expectedUci;
    let isCorrect = exactMatch;
    if (!isCorrect && engine.ready) {
      try {
        setFeedback(t("fbChecking", { san: mv.san }), "");
        let targetEvalCp = currentPuzzle.bestEvalCp;
        if (currentPvIndex > 0) {
          const refLines = await engine.analyzePosition(posFen, { multiPV: 1, depth: 9, movetime: 100 });
          if (refLines.length) targetEvalCp = refLines[0].evalCp;
        }
        const lines = await engine.analyzePosition(testGame.fen(), { multiPV: 1, depth: 9, movetime: 110 });
        if (lines.length) {
          const userEval = -lines[0].evalCp;
          if (targetEvalCp - userEval <= EVAL_TOLERANCE_CP) {
            isCorrect = true;
          }
        }
      } catch (_err) {
        // Fall back to exact move match
      }
    }

    if (isCorrect) {
      const hasMoreSteps = exactMatch && (currentPvIndex + 2 < activePvUci.length);
      if (hasMoreSteps) {
        const token = puzzleRenderToken;
        const oppUci = activePvUci[currentPvIndex + 1];
        const oppGame = new Chess(testGame.fen());
        const oppMv = oppUci && oppUci.length >= 4
          ? oppGame.move({
              from: oppUci.slice(0, 2),
              to: oppUci.slice(2, 4),
              promotion: oppUci.slice(4, 5) || undefined
            })
          : null;

        if (oppMv) {
          board.setPosition(
            testGame.fen(),
            currentPuzzle.playerColor,
            { [fromSq]: "hl-best", [toSq]: "hl-best" },
            [{ from: fromSq, to: toSq, color: "green" }]
          );
          board.setInteractive(false);
          setFeedback(t("fbStepOpponent", { step: currentStepNum, total: totalPlayerSteps }), "correct");

          setTimeout(() => {
            if (token !== puzzleRenderToken || currentPuzzleResolved) return;
            currentPvIndex += 2;
            currentStepNum += 1;
            currentBoardFen = oppGame.fen();
            updateStepPill();
            board.setPosition(
              currentBoardFen,
              currentPuzzle.playerColor,
              { [oppMv.from]: "hl-last", [oppMv.to]: "hl-last" },
              []
            );
            board.setInteractive(true);
            setFeedback(t("fbStepContinue", { step: currentStepNum, total: totalPlayerSteps }), "");
          }, 480);
          return;
        }
      }

      const wasClean = puzzleAttemptClean;
      puzzleAttemptClean = false;
      sessionAttemptedKeys.add(currentPuzzle.puzzleKey || currentPuzzle.id);
      currentPuzzleResolved = true;
      if (!exactMatch && ui.puzzleStepsPill) {
        ui.puzzleStepsPill.classList.add("hidden");
      }
      currentBoardFen = testGame.fen();
      board.setPosition(
        currentBoardFen,
        currentPuzzle.playerColor,
        { [fromSq]: "hl-best", [toSq]: "hl-best" },
        [{ from: fromSq, to: toSq, color: "green" }]
      );
      board.setInteractive(false);
      if (wasClean) {
        const result = TrainerStorage.recordAttempt(state, currentPuzzle.id, true);
        sessionDoneKeys.add(currentPuzzle.puzzleKey || currentPuzzle.id);
        updateSolvedPill();
        renderStatsAndGamification();
        await maybeSyncCloud();
        updateSolvedPill();
        const badgeDict = (window.TRAINER_I18N[lang] && window.TRAINER_I18N[lang].badges) || window.TRAINER_I18N.en.badges;
        const badgeNote = result && result.newlyEarned.length
          ? t("fbBadgeNote", { list: result.newlyEarned.map((b) => `${b.icon} ${(badgeDict[b.id] && badgeDict[b.id].name) || b.name}`).join(", ") })
          : "";
        const retireNote = result && result.puzzle.retired ? t("fbRetiredNote") : "";
        setFeedback(t("fbCorrect", { san: mv.san, retire: retireNote, badge: badgeNote }), "correct");
      } else {
        setFeedback(t("fbCorrectPractice", { san: mv.san }), "correct");
      }
      renderExplanation("best");
    } else {
      const wasClean = puzzleAttemptClean;
      puzzleAttemptClean = false;
      sessionAttemptedKeys.add(currentPuzzle.puzzleKey || currentPuzzle.id);
      if (wasClean) {
        TrainerStorage.recordAttempt(state, currentPuzzle.id, false);
        await maybeSyncCloud();
        updateSolvedPill();
      }
      board.setHighlights({ [fromSq]: "hl-mistake", [toSq]: "hl-mistake" }, []);
      setFeedback(t("fbWrong", { san: mv.san }), "wrong");
    }
    renderStatsAndGamification();
  }

  async function ensureEngineReady() {
    if (engine.ready) return;
    engineModeState = "loading";
    if (ui.dailyGoalSelect) {
      Array.from(ui.dailyGoalSelect.options).forEach((opt) => {
        opt.textContent = t("goalOptionTpl", { n: opt.value });
      });
    }
    updateEngineBadge();
    const mode = await engine.init();
    engineModeState = mode === "wasm" ? "wasm" : "js-fallback";
    if (ui.dailyGoalSelect) {
      Array.from(ui.dailyGoalSelect.options).forEach((opt) => {
        opt.textContent = t("goalOptionTpl", { n: opt.value });
      });
    }
    updateEngineBadge();
  }

  function updateScanMoreVisibility() {
    const analyzedSet = new Set(state.analyzedGameUrls || []);
    const remaining = fetchedGames.filter((g) => !analyzedSet.has(g.url));
    ui.scanMoreBtn.style.display = remaining.length > 0 ? "inline-flex" : "none";
    if (remaining.length > 0) {
      ui.scanMoreBtn.textContent = t("btnScanMore", { n: remaining.length });
    }
  }

  async function runScanBatch() {
    if (scanning) return;
    const analyzedSet = new Set(state.analyzedGameUrls || []);
    const unanalyzed = fetchedGames.filter((g) => !analyzedSet.has(g.url));
    if (!unanalyzed.length) {
      showStatus(t("statusNoMore"), "info");
      updateScanMoreVisibility();
      return;
    }

    scanning = true;
    stopRequested = false;
    ui.fetchBtn.disabled = true;
    ui.demoBtn.disabled = true;
    ui.scanMoreBtn.disabled = true;
    ui.stopBtn.style.display = "inline-flex";
    ui.progressPanel.classList.add("visible");
    ui.progressFill.style.width = "0%";
    ui.progressLabel.textContent = t("progressPreparing");

    try {
      await ensureEngineReady();
      const existingKeys = new Set([
        ...Object.keys(state.puzzles || {}),
        ...(state.solvedPuzzleKeys || [])
      ]);
      const summary = await PuzzleGenerator.scanGamesForPuzzles(unanalyzed, engine, {
        batchSize: PuzzleGenerator.DEFAULT_BATCH_SIZE,
        depth: 10,
        movetime: 130,
        existingKeys,
        shouldStop: () => stopRequested,
        onProgress: (p) => {
          const pct = Math.round((p.gamesDone / Math.max(p.gamesTotal, 1)) * 100);
          ui.progressFill.style.width = `${pct}%`;
          if (p.gamesDone < p.gamesTotal) {
            const g = unanalyzed[p.gamesDone];
            ui.progressLabel.textContent = t("statusAnalyzing", {
              i: p.gamesDone + 1,
              total: p.gamesTotal,
              opp: (g && g.opponent) || ""
            });
          } else {
            ui.progressLabel.textContent = t("statusFinishedGame", {
              i: p.gamesDone,
              total: p.gamesTotal,
              b: p.blunderCount,
              m: p.mistakeCount
            });
          }
          ui.progressCount.textContent = `${pct}%`;
        },
        onPuzzle: (puzzle) => {
          TrainerStorage.addPuzzle(state, puzzle);
          TrainerStorage.saveState(state);
          if (!currentPuzzle) loadNextPuzzle();
          renderStatsAndGamification();
        },
        onGameDone: (game, isBlunderFree) => {
          if (!state.analyzedGameUrls.includes(game.url)) state.analyzedGameUrls.push(game.url);
          if (isBlunderFree && !state.blunderFreeGameUrls.includes(game.url)) {
            state.blunderFreeGameUrls.push(game.url);
            state.blunderFreeGames = state.blunderFreeGameUrls.length;
          }
          if (game.endTime > state.lastSeenEndTime) state.lastSeenEndTime = game.endTime;
          TrainerStorage.saveState(state);
        }
      });

      await maybeSyncCloud();
      renderStatsAndGamification();
      if (!currentPuzzle) loadNextPuzzle();

      if (summary.stopped) {
        showStatus(t("statusPaused", { n: summary.scannedGames, b: summary.blunderCount, m: summary.mistakeCount }), "info");
      } else {
        showStatus(t("statusDone", { n: summary.scannedGames, b: summary.blunderCount, m: summary.mistakeCount, bf: summary.blunderFreeCount }), "success");
      }
    } catch (err) {
      showStatus(`Engine error: ${err.message || "Could not initialize browser Stockfish."}`, "error");
    } finally {
      scanning = false;
      ui.fetchBtn.disabled = false;
      ui.demoBtn.disabled = false;
      ui.scanMoreBtn.disabled = false;
      ui.stopBtn.style.display = "none";
      updateScanMoreVisibility();
    }
  }

  async function startForNickname(rawNickname) {
    const nickname = String(rawNickname || "").trim().toLowerCase();
    if (!nickname) {
      showStatus(t("statusNeedNick"), "error");
      return;
    }

    ui.nicknameInput.value = nickname;
    localStorage.setItem("trainer_last_username", nickname);
    state = TrainerStorage.loadState(nickname);

    if (cloud.configured && cloud.user) {
      try {
        const cloudState = await cloud.loadCloudState(nickname);
        if (cloudState) {
          state = TrainerStorage.mergeStates(state, cloudState);
          TrainerStorage.saveState(state);
          await cloud.pushState(state);
        }
      } catch (_err) {
        // Stay usable locally
      }
    }

    currentPuzzle = null;
    sessionDoneKeys = new Set();
    sessionAttemptedKeys = new Set();
    puzzleNavHistory = [];
    puzzleNavIndex = -1;
    renderStatsAndGamification();
    loadNextPuzzle();
    showStatus(t("statusLoadingArchives", { user: nickname }), "info");

    ui.fetchBtn.disabled = true;
    ui.demoBtn.disabled = true;
    try {
      const res = await ChessComPublicApi.fetchRecentGames(nickname, ui.monthsSelect.value, {
        sinceEndTime: state.lastSeenEndTime,
        onStatus: (msg) => showStatus(msg, "info")
      });

      fetchedGames = res.games;
      TrainerStorage.ingestRatingsToSnapshots(state, res.ratingByDate);
      TrainerStorage.saveState(state);
      renderStatsAndGamification();
      updateScanMoreVisibility();

      if (!fetchedGames.length) {
        showStatus(t("statusNoGames", { user: nickname, m: ui.monthsSelect.value }), "info");
        return;
      }

      const analyzedSet = new Set(state.analyzedGameUrls || []);
      const unanalyzed = fetchedGames.filter((g) => !analyzedSet.has(g.url));
      if (!unanalyzed.length) {
        showStatus(t("statusAllAnalyzed", { n: fetchedGames.length, user: nickname }), "success");
        if (!currentPuzzle) loadNextPuzzle();
        return;
      }

      showStatus(t("statusStartingEngine", { total: fetchedGames.length, newCount: unanalyzed.length }), "info");
      await runScanBatch();
    } catch (err) {
      showStatus(err.message || "Could not load games from Chess.com.", "error");
    } finally {
      ui.fetchBtn.disabled = false;
      ui.demoBtn.disabled = false;
    }
  }

  // Wire UI Events
  ui.themeBtn.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    localStorage.setItem("chess_dash_theme", theme);
    applyLocaleAndTheme();
  });

  ui.langBtn.addEventListener("click", () => {
    lang = lang === "en" ? "he" : "en";
    localStorage.setItem("chess_dash_lang", lang);
    applyLocaleAndTheme();
  });

  ui.fetchBtn.addEventListener("click", () => startForNickname(ui.nicknameInput.value));
  ui.nicknameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") startForNickname(ui.nicknameInput.value);
  });
  ui.demoBtn.addEventListener("click", () => startForNickname("MagnusCarlsen"));
  ui.scanMoreBtn.addEventListener("click", () => runScanBatch());
  ui.stopBtn.addEventListener("click", () => {
    stopRequested = true;
    engine.stop();
  });

  ui.hintBtn.addEventListener("click", () => {
    if (!currentPuzzle) return;
    hintLevel = 1;
    const stepUci = activePvUci[currentPvIndex] || currentPuzzle.bestUci;
    const fromSq = stepUci.slice(0, 2);
    board.setHighlights({ [fromSq]: "hl-hint" }, []);
    setFeedback(t("fbHint1", { sq: fromSq.toUpperCase() }), "");
  });

  ui.mistakeBtn.addEventListener("click", () => {
    if (!currentPuzzle) return;
    puzzleRenderToken += 1;
    currentPvIndex = 0;
    currentStepNum = 1;
    currentBoardFen = currentPuzzle.fen;
    updateStepPill();
    const arrows = [
      { from: currentPuzzle.playedFrom, to: currentPuzzle.playedTo, color: "red" }
    ];
    const hl = {
      [currentPuzzle.playedFrom]: "hl-mistake",
      [currentPuzzle.playedTo]: "hl-mistake"
    };
    // Show the opponent's punishing reply as an orange threat arrow (no spoiler of user's best move)
    const oppReply = Array.isArray(currentPuzzle.mistakePvUci) ? currentPuzzle.mistakePvUci[0] : "";
    if (oppReply && oppReply.length >= 4) {
      const oppFrom = oppReply.slice(0, 2);
      const oppTo = oppReply.slice(2, 4);
      arrows.push({ from: oppFrom, to: oppTo, color: "orange" });
      if (!hl[oppTo]) hl[oppTo] = "hl-hint";
    }
    board.setPosition(currentPuzzle.fen, currentPuzzle.playerColor, hl, arrows);
    board.setInteractive(!currentPuzzleResolved);
    setFeedback(t("fbMistakeShown", { played: currentPuzzle.playedSan }), "wrong");
    renderExplanation("mistake");
  });

  ui.solutionBtn.addEventListener("click", () => {
    if (!currentPuzzle) return;
    puzzleRenderToken += 1;
    puzzleAttemptClean = false;
    sessionAttemptedKeys.add(currentPuzzle.puzzleKey || currentPuzzle.id);
    currentPuzzleResolved = true;
    sessionDoneKeys.add(currentPuzzle.puzzleKey || currentPuzzle.id);
    const stepUci = activePvUci[currentPvIndex] || currentPuzzle.bestUci;
    const stepFrom = stepUci.slice(0, 2);
    const stepTo = stepUci.slice(2, 4);
    const posFen = currentBoardFen || currentPuzzle.fen;
    const g = new Chess(posFen);
    const mv = g.move({
      from: stepFrom,
      to: stepTo,
      promotion: stepUci.slice(4, 5) || undefined
    });
    currentBoardFen = g.fen();
    board.setPosition(
      currentBoardFen,
      currentPuzzle.playerColor,
      {
        [stepFrom]: "hl-best",
        [stepTo]: "hl-best"
      },
      [{ from: stepFrom, to: stepTo, color: "green" }]
    );
    board.setInteractive(false);
    setFeedback(t("fbSolutionShown", { best: (mv && mv.san) || currentPuzzle.bestSan, played: currentPuzzle.playedSan }), "correct");
    renderExplanation("best");
  });

  ui.resetBtn.addEventListener("click", () => {
    if (!currentPuzzle) return;
    puzzleRenderToken += 1;
    currentPuzzleResolved = false;
    currentPvIndex = 0;
    currentStepNum = 1;
    currentBoardFen = currentPuzzle.fen;
    updateStepPill();
    hintLevel = 0;
    hideExplanation();
    const hl = {};
    if (currentPuzzle.lastMoveFrom) hl[currentPuzzle.lastMoveFrom] = "hl-last";
    if (currentPuzzle.lastMoveTo) hl[currentPuzzle.lastMoveTo] = "hl-last";
    board.setPosition(currentPuzzle.fen, currentPuzzle.playerColor, hl, []);
    board.setInteractive(true);
    setFeedback(t("fbReset"), "");
  });

  ui.prevBtn.addEventListener("click", () => loadPrevPuzzle());
  ui.nextBtn.addEventListener("click", () => loadNextPuzzle());
  ui.showRetiredCheck.addEventListener("change", () => {
    if (ui.showRetiredCheck.checked) sessionDoneKeys.clear();
    puzzleNavHistory = [];
    puzzleNavIndex = -1;
    loadNextPuzzle();
  });
  if (ui.filterSeverity) {
    ui.filterSeverity.addEventListener("change", () => {
      puzzleNavHistory = [];
      puzzleNavIndex = -1;
      loadNextPuzzle();
    });
  }
  if (ui.filterTimeClass) {
    ui.filterTimeClass.addEventListener("change", () => {
      puzzleNavHistory = [];
      puzzleNavIndex = -1;
      loadNextPuzzle();
    });
  }
  if (ui.historyStatusFilter) {
    ui.historyStatusFilter.addEventListener("change", () => renderStatsAndGamification());
  }
  ui.historyBody.addEventListener("click", (e) => {
    if (e.target.closest("a")) return;
    const row = e.target.closest("tr[data-puzzle-id]");
    if (!row) return;
    const pid = row.getAttribute("data-puzzle-id");
    const p = state.puzzles && state.puzzles[pid];
    if (!p) return;
    if (puzzleNavHistory[puzzleNavHistory.length - 1] !== p.id) {
      puzzleNavHistory.push(p.id);
    }
    puzzleNavIndex = puzzleNavHistory.length - 1;
    currentPuzzle = p;
    renderCurrentPuzzle();
    ui.boardContainer.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  ui.toggleRatingLine.addEventListener("change", (e) => {
    chart.showRating = e.target.checked;
    chart.render(state, lang);
  });
  ui.togglePuzzlesLine.addEventListener("change", (e) => {
    chart.showPuzzles = e.target.checked;
    chart.render(state, lang);
  });
  ui.chartTcSelect.addEventListener("change", (e) => {
    chart.timeClass = e.target.value;
    chart.render(state, lang);
  });
  function jumpToSection(el) {
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.classList.remove("chart-highlight");
    void el.offsetWidth;
    el.classList.add("chart-highlight");
  }
  if (ui.jumpToChartBtn && ui.progressChartSection) {
    ui.jumpToChartBtn.addEventListener("click", () => jumpToSection(ui.progressChartSection));
  }
  if (ui.jumpToHistoryBtn && ui.historySection) {
    ui.jumpToHistoryBtn.addEventListener("click", () => jumpToSection(ui.historySection));
  }
  if (ui.jumpToHistoryFromBoardBtn && ui.historySection) {
    ui.jumpToHistoryFromBoardBtn.addEventListener("click", () => jumpToSection(ui.historySection));
  }
  if (ui.dailyGoalSelect) {
    ui.dailyGoalSelect.addEventListener("change", async (e) => {
      const val = Math.min(Math.max(Number(e.target.value) || 5, 1), 50);
      state.dailyGoal = val;
      state.dailyGoalUpdatedAt = Date.now();
      TrainerStorage.saveState(state);
      renderStatsAndGamification();
      await maybeSyncCloud();
    });
  }

  ui.accountBtn.addEventListener("click", () => ui.accountModal.classList.add("open"));
  ui.accountCloseBtn.addEventListener("click", () => ui.accountModal.classList.remove("open"));
  ui.accountSignInBtn.addEventListener("click", async () => {
    try {
      await cloud.signInWithGoogle();
    } catch (err) {
      showStatus(err.message || "Sign-in failed.", "error");
    }
  });
  ui.accountSignOutBtn.addEventListener("click", async () => {
    await cloud.signOut();
    updateAccountUi();
    ui.accountModal.classList.remove("open");
  });

  // Boot
  let cloudSyncInFlight = false;

  async function syncSignedInAccount(opts) {
    const refreshBoard = !opts || opts.refreshBoard !== false;
    if (!cloud.configured || !cloud.user || cloudSyncInFlight) return;
    cloudSyncInFlight = true;
    try {
      let nick = String(ui.nicknameInput.value || "").trim().toLowerCase()
        || String(localStorage.getItem("trainer_last_username") || "").trim().toLowerCase();
      if (!nick) {
        nick = await cloud.getSavedChessUsername();
      }
      if (!nick) return;

      ui.nicknameInput.value = nick;
      localStorage.setItem("trainer_last_username", nick);
      const localState = TrainerStorage.loadState(nick);
      const cloudState = await cloud.loadCloudState(nick);
      if (cloudState) {
        state = TrainerStorage.mergeStates(localState, cloudState);
        TrainerStorage.saveState(state);
        await cloud.pushState(state);
      } else {
        state = localState;
      }
      updateAccountUi();
      renderStatsAndGamification();
      if (refreshBoard || !currentPuzzle) {
        puzzleNavHistory = [];
        puzzleNavIndex = -1;
        loadNextPuzzle();
      }
    } catch (_err) {
      // Keep localStorage usable even if cloud sync fails temporarily
    } finally {
      cloudSyncInFlight = false;
    }
  }

  (async function init() {
    if (window.initPwaInstall) {
      window.initPwaInstall({ swPath: "../sw.js", getText: (k) => t(k) });
    }
    const lastUser = localStorage.getItem("trainer_last_username");
    if (lastUser) {
      ui.nicknameInput.value = lastUser;
      state = TrainerStorage.loadState(lastUser);
    }
    try {
      await cloud.init();
      cloud.onAuthChange(async (event) => {
        updateAccountUi();
        if (event === "SIGNED_IN") {
          await syncSignedInAccount();
        }
      });
    } catch (_err) {
      // Guest mode always works
    }
    applyLocaleAndTheme();
    loadNextPuzzle();
    if (cloud.configured && cloud.user) {
      await syncSignedInAccount();
    }
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && cloud.configured && cloud.user) {
        syncSignedInAccount({ refreshBoard: false });
      }
    });
  })();

  // Read-only diagnostic hook used by ../feedback.js for bug reports / ideas
  window.getTrainerFeedbackContext = function () {
    const nick = String(
      (ui.nicknameInput && ui.nicknameInput.value) ||
      (state && state.username) ||
      localStorage.getItem("trainer_last_username") ||
      ""
    ).trim();
    const puzzle = currentPuzzle
      ? {
          puzzle_key: currentPuzzle.puzzleKey || currentPuzzle.id || null,
          game_url: currentPuzzle.gameUrl || null,
          opponent: currentPuzzle.opponent || null,
          move_number: currentPuzzle.moveNumber || null,
          severity: currentPuzzle.severity || null,
          player_color: currentPuzzle.playerColor || null,
          fen: currentPuzzle.fen || null,
          played_san: currentPuzzle.playedSan || null,
          played_uci: currentPuzzle.playedUci || null,
          best_san: currentPuzzle.bestSan || null,
          best_uci: currentPuzzle.bestUci || null
        }
      : null;
    return {
      chess_username: nick || null,
      puzzle
    };
  };
})();

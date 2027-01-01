/* Main controller for the Chess Blunder Puzzles trainer tab. */
(function () {
  "use strict";

  const EVAL_TOLERANCE_CP = 35;

  const ui = {
    themeBtn: document.getElementById("themeToggleBtn"),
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
    puzzleSeverityPill: document.getElementById("puzzleSeverityPill"),
    puzzlePrompt: document.getElementById("puzzlePrompt"),
    puzzleFeedback: document.getElementById("puzzleFeedback"),
    puzzleMeta: document.getElementById("puzzleMeta"),
    hintBtn: document.getElementById("hintBtn"),
    mistakeBtn: document.getElementById("mistakeBtn"),
    solutionBtn: document.getElementById("solutionBtn"),
    nextBtn: document.getElementById("nextBtn"),
    showRetiredCheck: document.getElementById("showRetiredCheck"),
    kpiSolved: document.getElementById("kpiSolved"),
    kpiAccuracy: document.getElementById("kpiAccuracy"),
    kpiStreak: document.getElementById("kpiStreak"),
    kpiLongest: document.getElementById("kpiLongest"),
    goalRingFg: document.getElementById("goalRingFg"),
    goalRingText: document.getElementById("goalRingText"),
    goalSub: document.getElementById("goalSub"),
    queueDuePill: document.getElementById("queueDuePill"),
    queueRetiredPill: document.getElementById("queueRetiredPill"),
    queueBlunderFreePill: document.getElementById("queueBlunderFreePill"),
    badgesGrid: document.getElementById("badgesGrid"),
    toggleRatingLine: document.getElementById("toggleRatingLine"),
    togglePuzzlesLine: document.getElementById("togglePuzzlesLine"),
    chartTcSelect: document.getElementById("chartTcSelect"),
    dualChartBox: document.getElementById("dualChartBox"),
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
  let state = TrainerStorage.createEmptyState("");
  let fetchedGames = [];
  let stopRequested = false;
  let scanning = false;
  let currentPuzzle = null;
  let currentPuzzleResolved = false;
  let hintLevel = 0;

  const engine = new StockfishEngine();
  const cloud = new SupabaseSync();
  const chart = new DualProgressChart(ui.dualChartBox);

  const board = new ChessBoardUI(ui.boardContainer, {
    onMove: handleUserMove,
    onPromoteRequest: openPromotionModal
  });

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", theme);
    ui.themeBtn.textContent = theme === "dark" ? "☀ Light" : "☾ Dark";
    chart.render(state);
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

  function openPromotionModal(color, cb) {
    ui.promoRow.innerHTML = "";
    ["q", "r", "b", "n"].forEach((pieceType) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "promo-btn";
      btn.setAttribute("aria-label", `Promote to ${pieceType}`);
      btn.innerHTML = TrainerPieceSvg(color, pieceType);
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
      ui.modeBadge.textContent = `Synced: ${cloud.user.email || "Account"}`;
      ui.modeBadge.className = "pill good";
      ui.accountBtn.textContent = "Account";
      ui.accountSignInBtn.style.display = "none";
      ui.accountSignOutBtn.style.display = "inline-flex";
      ui.accountModalBody.textContent =
        "Your puzzle history, badges, streaks, and rating snapshots sync automatically with Supabase (protected by Row-Level Security). This account is separate from Chess.com.";
    } else if (cloud.configured) {
      ui.modeBadge.textContent = "Guest Mode (localStorage)";
      ui.modeBadge.className = "pill neutral";
      ui.accountBtn.textContent = "Sign in to sync";
      ui.accountSignInBtn.style.display = "inline-flex";
      ui.accountSignOutBtn.style.display = "none";
      ui.accountModalBody.textContent =
        "Optional Trainer Account: sign in with Google to save and sync your progress across devices via Supabase Postgres (RLS enabled). On first sign-in, your guest progress merges automatically. Never enter a Chess.com password.";
    } else {
      ui.modeBadge.textContent = "Guest Mode (localStorage)";
      ui.modeBadge.className = "pill neutral";
      ui.accountBtn.textContent = "Cloud Sync (Optional)";
      ui.accountSignInBtn.style.display = "none";
      ui.accountSignOutBtn.style.display = "none";
      ui.accountModalBody.textContent =
        "Running in full Guest Mode — all history, badges, streaks, and progress graphs are stored locally in your browser. To enable optional cross-device sync, deploy supabase/schema.sql in Supabase and fill in SUPABASE_URL + SUPABASE_ANON_KEY in docs/dashboard/train/config.js. Databricks is intentionally NOT used for user accounts.";
    }
  }

  function renderStatsAndGamification() {
    const today = TrainerStorage.todayUtc();
    const todaySnap = state.dailySnapshots[today] || { solvedToday: 0 };
    const solvedToday = Number(todaySnap.solvedToday || 0);
    const goal = Number(state.dailyGoal || 5);
    const ratio = Math.min(solvedToday / Math.max(goal, 1), 1);

    ui.kpiSolved.textContent = String(state.totalSolved || 0);
    const acc = state.totalAttempts > 0 ? Math.round((state.totalSolved / state.totalAttempts) * 100) : 0;
    ui.kpiAccuracy.textContent = state.totalAttempts > 0 ? `${acc}%` : "—";
    ui.kpiStreak.textContent = `${state.currentStreak || 0}d`;
    ui.kpiLongest.textContent = `Best: ${state.longestStreak || 0}d`;

    const circumference = 2 * Math.PI * 29;
    ui.goalRingFg.setAttribute("stroke-dasharray", `${circumference.toFixed(1)}`);
    ui.goalRingFg.setAttribute("stroke-dashoffset", `${(circumference * (1 - ratio)).toFixed(1)}`);
    ui.goalRingText.textContent = `${solvedToday}/${goal}`;
    ui.goalSub.textContent = solvedToday >= goal
      ? "Daily goal reached! Keep the momentum going."
      : `${goal - solvedToday} more puzzle${goal - solvedToday === 1 ? "" : "s"} to hit today's goal.`;

    const allPuzzles = Object.values(state.puzzles || {});
    const dueCount = allPuzzles.filter((p) => !p.retired).length;
    const retiredCount = allPuzzles.filter((p) => p.retired).length;
    ui.queueDuePill.textContent = `Due: ${dueCount}`;
    ui.queueRetiredPill.textContent = `Retired (2× solved): ${retiredCount}`;
    ui.queueBlunderFreePill.textContent = `Blunder-free games: ${state.blunderFreeGames || 0}`;

    ui.badgesGrid.innerHTML = TrainerStorage.BADGE_DEFS.map((b) => {
      const earned = (state.badges || []).includes(b.id);
      return `
        <div class="badge-tile ${earned ? "earned" : ""}" title="${b.desc}">
          <div class="badge-icon">${b.icon}</div>
          <div class="badge-name">${b.name}</div>
          <div class="badge-desc">${b.desc}</div>
        </div>`;
    }).join("");

    if (!state.history.length) {
      ui.historyBody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:16px">No puzzle attempts yet. Load your games and solve your first blunder!</td></tr>`;
    } else {
      ui.historyBody.innerHTML = state.history.slice(0, 25).map((h) => `
        <tr>
          <td>${h.date}</td>
          <td><span class="pill ${h.severity === "blunder" ? "bad" : ""}">${h.severity}</span></td>
          <td>${h.playedSan} → <strong>${h.bestSan}</strong></td>
          <td><span class="pill ${h.solved ? "good" : "bad"}">${h.solved ? "Solved" : "Retry later"}</span></td>
          <td><a href="${h.gameUrl}" target="_blank" rel="noopener noreferrer">Game ↗</a></td>
        </tr>`).join("");
    }

    chart.render(state);
  }

  function renderCurrentPuzzle() {
    if (!currentPuzzle) {
      ui.puzzleSeverityPill.textContent = "Ready";
      ui.puzzleSeverityPill.className = "pill neutral";
      ui.puzzlePrompt.innerHTML =
        `Enter your Chess.com nickname above (or click <strong>Try Demo: chessrelax42</strong>) to generate personal puzzles from your own blunders and mistakes.`;
      ui.puzzleMeta.innerHTML = "";
      setFeedback("Waiting for puzzles to load.", "");
      ui.hintBtn.disabled = true;
      ui.mistakeBtn.disabled = true;
      ui.solutionBtn.disabled = true;
      ui.nextBtn.disabled = true;
      board.setInteractive(false);
      board.renderEmpty();
      return;
    }

    const sevLabel = currentPuzzle.severity === "blunder" ? "Blunder" : "Mistake";
    ui.puzzleSeverityPill.textContent = `${sevLabel} · Move ${currentPuzzle.moveNumber}`;
    ui.puzzleSeverityPill.className = `pill ${currentPuzzle.severity === "blunder" ? "bad" : ""}`;
    ui.puzzlePrompt.innerHTML =
      `You played <strong>${currentPuzzle.playedSan}</strong> here (${sevLabel.toLowerCase()}). Find the better move for ${currentPuzzle.playerColor === "w" ? "White" : "Black"}.`;
    ui.puzzleMeta.innerHTML =
      `<span>${currentPuzzle.date} · ${currentPuzzle.timeClass} · vs ${currentPuzzle.opponent} (${currentPuzzle.opponentRating || "?"})</span>` +
      `<a href="${currentPuzzle.gameUrl}" target="_blank" rel="noopener noreferrer">View original game ↗</a>`;

    const hl = {};
    if (currentPuzzle.lastMoveFrom) hl[currentPuzzle.lastMoveFrom] = "hl-last";
    if (currentPuzzle.lastMoveTo) hl[currentPuzzle.lastMoveTo] = "hl-last";

    board.setPosition(currentPuzzle.fen, currentPuzzle.playerColor, hl);
    board.setInteractive(true);
    currentPuzzleResolved = false;
    hintLevel = 0;

    setFeedback("Make the strongest move on the board (click or drag).", "");
    ui.hintBtn.disabled = false;
    ui.mistakeBtn.disabled = false;
    ui.solutionBtn.disabled = false;
    ui.nextBtn.disabled = false;
  }

  function loadNextPuzzle() {
    const queue = TrainerStorage.getPuzzleQueue(state, ui.showRetiredCheck.checked);
    if (!queue.length) {
      currentPuzzle = null;
      renderCurrentPuzzle();
      if (state.analyzedGameUrls.length > 0) {
        ui.puzzlePrompt.innerHTML =
          `No qualifying blunders or mistakes found in the scanned games yet. Great discipline! Try clicking <strong>Scan More Games</strong> above. <em>(Level-appropriate generic practice puzzles are planned for a later phase.)</em>`;
      }
      return;
    }

    // Pick first puzzle different from current when possible
    let next = queue[0];
    if (currentPuzzle && queue.length > 1 && next.id === currentPuzzle.id) {
      next = queue[1];
    }
    currentPuzzle = next;
    renderCurrentPuzzle();
  }

  async function maybeSyncCloud() {
    if (cloud.configured && cloud.user && state.username) {
      try {
        await cloud.pushState(state);
      } catch (_err) {
        // Keep localStorage intact if offline
      }
    }
  }

  async function handleUserMove(fromSq, toSq, promotion) {
    if (!currentPuzzle || currentPuzzleResolved) return;
    const uci = `${fromSq}${toSq}${promotion || ""}`;
    const testGame = new Chess(currentPuzzle.fen);
    const mv = testGame.move({ from: fromSq, to: toSq, promotion: promotion || undefined });
    if (!mv) return;

    let isCorrect = uci === currentPuzzle.bestUci;
    if (!isCorrect && engine.ready) {
      // Check small eval tolerance with Stockfish if user picked a different candidate
      try {
        setFeedback(`Checking ${mv.san}...`, "");
        const lines = await engine.analyzePosition(testGame.fen(), { multiPV: 1, depth: 9, movetime: 110 });
        if (lines.length) {
          const userEval = -lines[0].evalCp;
          if (currentPuzzle.bestEvalCp - userEval <= EVAL_TOLERANCE_CP) {
            isCorrect = true;
          }
        }
      } catch (_err) {
        // Fall back to exact best move match
      }
    }

    const result = TrainerStorage.recordAttempt(state, currentPuzzle.id, isCorrect);
    await maybeSyncCloud();

    if (isCorrect) {
      currentPuzzleResolved = true;
      const hl = { [fromSq]: "hl-best", [toSq]: "hl-best" };
      board.setPosition(testGame.fen(), currentPuzzle.playerColor, hl);
      board.setInteractive(false);
      const badgeNote = result && result.newlyEarned.length
        ? ` · Badge earned: ${result.newlyEarned.map((b) => `${b.icon} ${b.name}`).join(", ")}!`
        : "";
      const retireNote = result && result.puzzle.retired ? " (Retired after 2× correct!)" : "";
      setFeedback(`Correct! ${mv.san} is the strongest move${retireNote}${badgeNote}`, "correct");
    } else {
      const hl = { [fromSq]: "hl-mistake", [toSq]: "hl-mistake" };
      board.setHighlights(hl);
      setFeedback(`${mv.san} is not the best move here. Re-queued for spaced repetition — try again or use Hint.`, "wrong");
    }
    renderStatsAndGamification();
  }

  async function ensureEngineReady() {
    if (engine.ready) return;
    ui.engineBadge.textContent = "Engine: Loading...";
    const mode = await engine.init();
    ui.engineBadge.textContent = mode === "wasm" ? "Engine: Stockfish WASM" : "Engine: Stockfish JS";
    ui.engineBadge.className = "pill good";
  }

  function updateScanMoreVisibility() {
    const analyzedSet = new Set(state.analyzedGameUrls || []);
    const remaining = fetchedGames.filter((g) => !analyzedSet.has(g.url));
    ui.scanMoreBtn.style.display = remaining.length > 0 ? "inline-flex" : "none";
    if (remaining.length > 0) {
      ui.scanMoreBtn.textContent = `Scan more (${remaining.length} left)`;
    }
  }

  async function runScanBatch() {
    if (scanning) return;
    const analyzedSet = new Set(state.analyzedGameUrls || []);
    const unanalyzed = fetchedGames.filter((g) => !analyzedSet.has(g.url));
    if (!unanalyzed.length) {
      showStatus("All fetched games have already been analyzed. Play more games and check back tomorrow!", "info");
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

    try {
      await ensureEngineReady();
      const summary = await PuzzleGenerator.scanGamesForPuzzles(unanalyzed, engine, {
        batchSize: PuzzleGenerator.DEFAULT_BATCH_SIZE,
        depth: 10,
        movetime: 130,
        shouldStop: () => stopRequested,
        onProgress: (p) => {
          const pct = Math.round((p.gamesDone / Math.max(p.gamesTotal, 1)) * 100);
          ui.progressFill.style.width = `${pct}%`;
          ui.progressLabel.textContent = p.message;
          ui.progressCount.textContent = `${pct}%`;
        },
        onPuzzle: (puzzle) => {
          TrainerStorage.addPuzzle(state, puzzle);
          TrainerStorage.saveState(state);
          if (!currentPuzzle) loadNextPuzzle();
          renderStatsAndGamification();
        },
        onGameDone: (game, isBlunderFree) => {
          if (!state.analyzedGameUrls.includes(game.url)) {
            state.analyzedGameUrls.push(game.url);
          }
          if (isBlunderFree && !state.blunderFreeGameUrls.includes(game.url)) {
            state.blunderFreeGameUrls.push(game.url);
            state.blunderFreeGames = state.blunderFreeGameUrls.length;
          }
          if (game.endTime > state.lastSeenEndTime) {
            state.lastSeenEndTime = game.endTime;
          }
          TrainerStorage.saveState(state);
        }
      });

      await maybeSyncCloud();
      renderStatsAndGamification();
      if (!currentPuzzle) loadNextPuzzle();

      if (summary.stopped) {
        showStatus(`Analysis paused after ${summary.scannedGames} game(s). Saved ${summary.blunderCount} blunders and ${summary.mistakeCount} mistakes.`, "info");
      } else {
        showStatus(`Done! Scanned ${summary.scannedGames} game(s): found ${summary.blunderCount} blunders, ${summary.mistakeCount} mistakes, and ${summary.blunderFreeCount} blunder-free game(s).`, "success");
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
      showStatus("Please enter a Chess.com nickname (no password needed).", "error");
      return;
    }

    ui.nicknameInput.value = nickname;
    localStorage.setItem("trainer_last_username", nickname);
    state = TrainerStorage.loadState(nickname);

    // If signed into Supabase, merge guest localStorage progress into cloud state on load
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
    renderStatsAndGamification();
    loadNextPuzzle();
    showStatus(`Loading public game archives for "${nickname}"...`, "info");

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
        showStatus(`No standard chess games with PGN found for "${nickname}" in the last ${ui.monthsSelect.value} month(s).`, "info");
        return;
      }

      const analyzedSet = new Set(state.analyzedGameUrls || []);
      const unanalyzed = fetchedGames.filter((g) => !analyzedSet.has(g.url));
      if (!unanalyzed.length) {
        showStatus(`Loaded ${fetchedGames.length} games for "${nickname}". All games are already analyzed — ready to train!`, "success");
        if (!currentPuzzle) loadNextPuzzle();
        return;
      }

      showStatus(`Loaded ${fetchedGames.length} standard games (${unanalyzed.length} new to analyze). Starting Stockfish in your browser...`, "info");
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
    applyTheme();
  });

  ui.fetchBtn.addEventListener("click", () => startForNickname(ui.nicknameInput.value));
  ui.nicknameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") startForNickname(ui.nicknameInput.value);
  });
  ui.demoBtn.addEventListener("click", () => startForNickname("chessrelax42"));
  ui.scanMoreBtn.addEventListener("click", () => runScanBatch());
  ui.stopBtn.addEventListener("click", () => {
    stopRequested = true;
    engine.stop();
  });

  ui.hintBtn.addEventListener("click", () => {
    if (!currentPuzzle) return;
    hintLevel = Math.min(hintLevel + 1, 2);
    const hl = { [currentPuzzle.bestFrom]: "hl-hint" };
    if (hintLevel >= 2) hl[currentPuzzle.bestTo] = "hl-hint";
    board.setHighlights(hl);
    setFeedback(
      hintLevel === 1
        ? `Hint: Look at moving the piece on ${currentPuzzle.bestFrom.toUpperCase()}.`
        : `Hint: Move from ${currentPuzzle.bestFrom.toUpperCase()} to ${currentPuzzle.bestTo.toUpperCase()}.`,
      ""
    );
  });

  ui.mistakeBtn.addEventListener("click", () => {
    if (!currentPuzzle) return;
    board.setHighlights({
      [currentPuzzle.playedFrom]: "hl-mistake",
      [currentPuzzle.playedTo]: "hl-mistake"
    });
    setFeedback(`In the game you played ${currentPuzzle.playedSan} (eval drop ~${currentPuzzle.evalDropCp} cp).`, "wrong");
  });

  ui.solutionBtn.addEventListener("click", () => {
    if (!currentPuzzle) return;
    currentPuzzleResolved = true;
    const g = new Chess(currentPuzzle.fen);
    g.move({
      from: currentPuzzle.bestFrom,
      to: currentPuzzle.bestTo,
      promotion: currentPuzzle.bestUci.slice(4, 5) || undefined
    });
    board.setPosition(g.fen(), currentPuzzle.playerColor, {
      [currentPuzzle.bestFrom]: "hl-best",
      [currentPuzzle.bestTo]: "hl-best"
    });
    board.setInteractive(false);
    setFeedback(`Best move: ${currentPuzzle.bestSan} (instead of ${currentPuzzle.playedSan}).`, "correct");
  });

  ui.nextBtn.addEventListener("click", () => loadNextPuzzle());
  ui.showRetiredCheck.addEventListener("change", () => loadNextPuzzle());

  ui.toggleRatingLine.addEventListener("change", (e) => {
    chart.showRating = e.target.checked;
    chart.render(state);
  });
  ui.togglePuzzlesLine.addEventListener("change", (e) => {
    chart.showPuzzles = e.target.checked;
    chart.render(state);
  });
  ui.chartTcSelect.addEventListener("change", (e) => {
    chart.timeClass = e.target.value;
    chart.render(state);
  });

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
  (async function init() {
    applyTheme();
    try {
      await cloud.init();
    } catch (_err) {
      // Guest mode always works
    }
    updateAccountUi();

    const lastUser = localStorage.getItem("trainer_last_username");
    if (lastUser) {
      ui.nicknameInput.value = lastUser;
      state = TrainerStorage.loadState(lastUser);
    }
    renderStatsAndGamification();
    loadNextPuzzle();
  })();
})();

/* Guest localStorage state, spaced repetition-lite scheduler, badges, daily snapshots,
 * and deterministic Guest -> Registered merge helper for Supabase sync.
 */
(function (global) {
  "use strict";

  const STORE_PREFIX = "trainer_state_v1:";

  // Deterministic 32-bit FNV-1a hex fingerprint for canonical puzzle deduplication
  function computePuzzleKey(fen, playedUci, bestUci) {
    const fen4 = String(fen || "").trim().split(/\s+/).slice(0, 4).join(" ");
    const raw = `${fen4}|${String(playedUci || "").trim().toLowerCase()}|${String(bestUci || "").trim().toLowerCase()}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return "pz_" + ((h >>> 0).toString(16).padStart(8, "0"));
  }

  const BADGE_DEFS = [
    { id: "first_solve", icon: "♙", name: "First Breakthrough", desc: "Solve 1 puzzle", test: (s) => s.totalSolved >= 1 },
    { id: "solved_10", icon: "♘", name: "Tactician I", desc: "Solve 10 puzzles", test: (s) => s.totalSolved >= 10 },
    { id: "solved_50", icon: "♗", name: "Tactician II", desc: "Solve 50 puzzles", test: (s) => s.totalSolved >= 50 },
    { id: "solved_100", icon: "♖", name: "Centurion", desc: "Solve 100 puzzles", test: (s) => s.totalSolved >= 100 },
    { id: "solved_500", icon: "♕", name: "Puzzle Master", desc: "Solve 500 puzzles", test: (s) => s.totalSolved >= 500 },
    { id: "streak_7", icon: "🔥", name: "7-Day Streak", desc: "Practice 7 days in a row", test: (s) => s.longestStreak >= 7 },
    { id: "streak_30", icon: "♔", name: "30-Day Streak", desc: "Practice 30 days in a row", test: (s) => s.longestStreak >= 30 },
    { id: "blunder_free", icon: "🛡️", name: "Solid Play", desc: "First blunder-free game", test: (s) => s.blunderFreeGames >= 1 }
  ];

  function todayUtc() {
    return new Date().toISOString().slice(0, 10);
  }

  function createEmptyState(username) {
    return {
      username: String(username || "").trim().toLowerCase(),
      lastSeenEndTime: 0,
      analyzedGameUrls: [],
      blunderFreeGameUrls: [],
      blunderFreeGames: 0,
      solvedPuzzleKeys: [],
      puzzles: {}, // keyed by canonical puzzleKey (fen4|playedUci|bestUci)
      history: [], // recent attempts [{id, date, solved, playedSan, bestSan, severity, gameUrl}]
      dailySnapshots: {}, // date -> {date, solvedToday, cumulativeSolved, ratings:{rapid,blitz,bullet}}
      totalSolved: 0,
      totalAttempts: 0,
      dailyGoal: 5,
      dailyGoalUpdatedAt: 0,
      currentStreak: 0,
      longestStreak: 0,
      badges: []
    };
  }

  function normalizeState(raw, username) {
    const base = createEmptyState(username);
    if (!raw || typeof raw !== "object") return base;
    const out = Object.assign(base, raw);
    out.username = String(out.username || username || "").trim().toLowerCase();
    if (!Array.isArray(out.analyzedGameUrls)) out.analyzedGameUrls = [];
    if (!Array.isArray(out.blunderFreeGameUrls)) out.blunderFreeGameUrls = [];
    if (!Array.isArray(out.solvedPuzzleKeys)) out.solvedPuzzleKeys = [];
    if (!out.puzzles || typeof out.puzzles !== "object") out.puzzles = {};
    if (!Array.isArray(out.history)) out.history = [];
    if (!out.dailySnapshots || typeof out.dailySnapshots !== "object") out.dailySnapshots = {};
    if (!Array.isArray(out.badges)) out.badges = [];

    // Migrate & deduplicate legacy puzzles by canonical puzzleKey
    const solvedSet = new Set(out.solvedPuzzleKeys);
    const deduped = {};
    for (const p of Object.values(out.puzzles)) {
      if (!p || typeof p !== "object") continue;
      const pKey = p.puzzleKey || (p.fen && p.playedUci && p.bestUci
        ? computePuzzleKey(p.fen, p.playedUci, p.bestUci)
        : String(p.id || ""));
      if (!pKey) continue;
      const normalized = Object.assign({}, p, { id: pKey, puzzleKey: pKey });
      if ((normalized.correctStreak || 0) >= 1 || normalized.retired) solvedSet.add(pKey);
      const prev = deduped[pKey];
      if (!prev) {
        deduped[pKey] = normalized;
      } else {
        const keepNew =
          (normalized.retired && !prev.retired) ||
          ((normalized.correctStreak || 0) > (prev.correctStreak || 0)) ||
          ((normalized.attempts || 0) > (prev.attempts || 0));
        const winner = keepNew ? normalized : prev;
        const loser = keepNew ? prev : normalized;
        deduped[pKey] = Object.assign({}, loser, winner, {
          correctStreak: Math.max(prev.correctStreak || 0, normalized.correctStreak || 0),
          wrongCount: Math.max(prev.wrongCount || 0, normalized.wrongCount || 0),
          attempts: Math.max(prev.attempts || 0, normalized.attempts || 0),
          retired: Boolean(prev.retired || normalized.retired)
        });
      }
    }
    out.puzzles = deduped;
    out.solvedPuzzleKeys = Array.from(solvedSet);
    out.blunderFreeGames = Math.max(Number(out.blunderFreeGames || 0), out.blunderFreeGameUrls.length);
    return out;
  }

  function loadState(username) {
    const key = String(username || "").trim().toLowerCase();
    if (!key) return createEmptyState("");
    try {
      const raw = localStorage.getItem(STORE_PREFIX + key);
      if (!raw) return createEmptyState(key);
      return normalizeState(JSON.parse(raw), key);
    } catch (_err) {
      return createEmptyState(key);
    }
  }

  function recomputeStreaksAndSnapshots(state) {
    const snapDates = Object.keys(state.dailySnapshots).sort();
    let runningCum = 0;
    const activeDates = [];

    for (const d of snapDates) {
      const snap = state.dailySnapshots[d];
      const todayCnt = Number(snap.solvedToday || 0);
      runningCum += todayCnt;
      snap.cumulativeSolved = Math.max(runningCum, Number(snap.cumulativeSolved || 0));
      runningCum = snap.cumulativeSolved;
      if (todayCnt > 0) activeDates.push(d);
    }

    // Recompute streaks from active dates
    let longest = 0;
    let cur = 0;
    let prevMs = null;
    for (const d of activeDates) {
      const ms = Date.parse(d + "T00:00:00Z");
      if (prevMs !== null && Math.round((ms - prevMs) / 86400000) === 1) {
        cur += 1;
      } else {
        cur = 1;
      }
      if (cur > longest) longest = cur;
      prevMs = ms;
    }

    const todayMs = Date.parse(todayUtc() + "T00:00:00Z");
    let currentStreak = 0;
    if (activeDates.length) {
      const lastActiveMs = Date.parse(activeDates[activeDates.length - 1] + "T00:00:00Z");
      const gapDays = Math.round((todayMs - lastActiveMs) / 86400000);
      if (gapDays <= 1) {
        currentStreak = 1;
        for (let i = activeDates.length - 2; i >= 0; i--) {
          const a = Date.parse(activeDates[i] + "T00:00:00Z");
          const b = Date.parse(activeDates[i + 1] + "T00:00:00Z");
          if (Math.round((b - a) / 86400000) === 1) currentStreak += 1;
          else break;
        }
      }
    }

    state.currentStreak = Math.max(currentStreak, 0);
    state.longestStreak = Math.max(longest, Number(state.longestStreak || 0));

    // Evaluate badges
    const earnedSet = new Set(state.badges || []);
    for (const def of BADGE_DEFS) {
      if (def.test(state)) earnedSet.add(def.id);
    }
    state.badges = Array.from(earnedSet);
    return state;
  }

  function saveState(state) {
    recomputeStreaksAndSnapshots(state);
    try {
      localStorage.setItem(STORE_PREFIX + state.username, JSON.stringify(state));
    } catch (_err) {
      // Handle quota gracefully
    }
    return state;
  }

  function ingestRatingsToSnapshots(state, ratingByDate) {
    if (!ratingByDate || typeof ratingByDate !== "object") return state;
    for (const [dateStr, ratings] of Object.entries(ratingByDate)) {
      if (!state.dailySnapshots[dateStr]) {
        state.dailySnapshots[dateStr] = {
          date: dateStr,
          solvedToday: 0,
          cumulativeSolved: 0,
          ratings: {}
        };
      }
      if (!state.dailySnapshots[dateStr].ratings) state.dailySnapshots[dateStr].ratings = {};
      Object.assign(state.dailySnapshots[dateStr].ratings, ratings);
    }
    return state;
  }

  function addPuzzle(state, puzzle) {
    const pKey = puzzle.puzzleKey || (puzzle.fen && puzzle.playedUci && puzzle.bestUci
      ? computePuzzleKey(puzzle.fen, puzzle.playedUci, puzzle.bestUci)
      : String(puzzle.id || ""));
    if (!pKey) return null;
    const existing = state.puzzles[pKey];
    if (existing) return existing;

    const alreadySolved = Array.isArray(state.solvedPuzzleKeys) && state.solvedPuzzleKeys.includes(pKey);
    state.puzzles[pKey] = Object.assign(
      {
        correctStreak: alreadySolved ? 1 : 0,
        wrongCount: 0,
        attempts: alreadySolved ? 1 : 0,
        retired: alreadySolved,
        lastAttemptDate: null,
        nextReviewAfter: 0
      },
      puzzle,
      { id: pKey, puzzleKey: pKey }
    );
    return state.puzzles[pKey];
  }

  function recordAttempt(state, puzzleId, isCorrect) {
    const p = state.puzzles[puzzleId];
    if (!p) return null;
    const today = todayUtc();
    const pKey = p.puzzleKey || p.id;
    if (!Array.isArray(state.solvedPuzzleKeys)) state.solvedPuzzleKeys = [];

    p.attempts = Number(p.attempts || 0) + 1;
    p.lastAttemptDate = today;
    state.totalAttempts = Number(state.totalAttempts || 0) + 1;

    if (!state.dailySnapshots[today]) {
      state.dailySnapshots[today] = {
        date: today,
        solvedToday: 0,
        cumulativeSolved: state.totalSolved,
        ratings: {}
      };
    }

    if (isCorrect) {
      p.correctStreak = Number(p.correctStreak || 0) + 1;
      if (!state.solvedPuzzleKeys.includes(pKey)) state.solvedPuzzleKeys.push(pKey);
      // Spaced repetition-lite: 12h cooldown after 1st solve; retire permanently after 2nd solve
      if (p.correctStreak >= 2) {
        p.retired = true;
      } else {
        p.nextReviewAfter = Date.now() + 12 * 60 * 60 * 1000;
      }
      state.totalSolved = Number(state.totalSolved || 0) + 1;
      state.dailySnapshots[today].solvedToday = Number(state.dailySnapshots[today].solvedToday || 0) + 1;
    } else {
      p.correctStreak = 0;
      p.retired = false;
      p.wrongCount = Number(p.wrongCount || 0) + 1;
      // Re-queue wrong puzzles for a later session (15m cooldown)
      p.nextReviewAfter = Date.now() + 15 * 60 * 1000;
    }

    state.history = (state.history || []).filter((h) => {
      if (!h) return false;
      if (h.id === pKey) return false;
      if (h.gameUrl === p.gameUrl && h.playedSan === p.playedSan && h.bestSan === p.bestSan) return false;
      return true;
    });
    state.history.unshift({
      id: pKey,
      date: today,
      solved: Boolean(isCorrect),
      severity: p.severity,
      playedSan: p.playedSan,
      bestSan: p.bestSan,
      gameUrl: p.gameUrl
    });
    if (state.history.length > 200) state.history = state.history.slice(0, 200);

    const prevBadges = new Set(state.badges || []);
    saveState(state);
    const newlyEarned = BADGE_DEFS.filter((b) => state.badges.includes(b.id) && !prevBadges.has(b.id));
    return { puzzle: p, newlyEarned };
  }

  function getPuzzleQueue(state, includeRetired, options) {
    const allRaw = Object.values(state.puzzles || {});
    if (!allRaw.length) return [];

    // Deduplicate strictly by canonical puzzleKey
    const seen = new Set();
    const all = [];
    for (const p of allRaw) {
      const k = p.puzzleKey || p.id;
      if (seen.has(k)) continue;
      seen.add(k);
      all.push(p);
    }

    const now = (options && options.now) || Date.now();
    const excludeKeys = new Set((options && options.excludeKeys) || []);
    const sevFilter = (options && options.severity) || "all";
    const tcFilter = (options && options.timeClass) || "all";

    const filteredPool = all.filter((p) => {
      if (sevFilter !== "all" && p.severity !== sevFilter) return false;
      if (tcFilter !== "all" && p.timeClass !== tcFilter) return false;
      return true;
    });

    let list;
    if (includeRetired) {
      list = filteredPool.slice();
    } else {
      // Strict non-repetition: never re-serve retired, cooldown-locked, or solved-this-session puzzles
      list = filteredPool.filter((p) => {
        const k = p.puzzleKey || p.id;
        if (p.retired) return false;
        if (excludeKeys.has(k)) return false;
        if ((p.correctStreak || 0) >= 1 && Number(p.nextReviewAfter || 0) > now) return false;
        return true;
      });
    }

    const sevRank = { blunder: 0, miss: 1, mistake: 2 };
    return list.sort((a, b) => {
      if (Boolean(a.retired) !== Boolean(b.retired)) return a.retired ? 1 : -1;
      const ra = sevRank[a.severity] !== undefined ? sevRank[a.severity] : 2;
      const rb = sevRank[b.severity] !== undefined ? sevRank[b.severity] : 2;
      if (ra !== rb) return ra - rb;
      if ((a.wrongCount || 0) !== (b.wrongCount || 0)) return (b.wrongCount || 0) - (a.wrongCount || 0);
      if ((a.attempts || 0) !== (b.attempts || 0)) return (a.attempts || 0) - (b.attempts || 0);
      return (b.endTime || 0) - (a.endTime || 0);
    });
  }

  function mergeStates(guestRaw, cloudRaw) {
    const guest = normalizeState(guestRaw, (guestRaw && guestRaw.username) || (cloudRaw && cloudRaw.username));
    const cloud = normalizeState(cloudRaw, guest.username);
    const merged = createEmptyState(guest.username || cloud.username);

    merged.lastSeenEndTime = Math.max(guest.lastSeenEndTime || 0, cloud.lastSeenEndTime || 0);
    merged.analyzedGameUrls = Array.from(new Set([...cloud.analyzedGameUrls, ...guest.analyzedGameUrls]));
    merged.blunderFreeGameUrls = Array.from(new Set([...cloud.blunderFreeGameUrls, ...guest.blunderFreeGameUrls]));
    merged.blunderFreeGames = Math.max(guest.blunderFreeGames, cloud.blunderFreeGames, merged.blunderFreeGameUrls.length);
    const gTs = Number(guest.dailyGoalUpdatedAt || 0);
    const cTs = Number(cloud.dailyGoalUpdatedAt || 0);
    merged.dailyGoalUpdatedAt = Math.max(gTs, cTs);
    if (cTs > gTs && cloud.dailyGoal) {
      merged.dailyGoal = cloud.dailyGoal;
    } else if (gTs > cTs && guest.dailyGoal) {
      merged.dailyGoal = guest.dailyGoal;
    } else {
      merged.dailyGoal = guest.dailyGoal || cloud.dailyGoal || 5;
    }
    merged.totalSolved = Math.max(guest.totalSolved, cloud.totalSolved);
    merged.totalAttempts = Math.max(guest.totalAttempts, cloud.totalAttempts);

    // Merge puzzles keeping higher mastery/history
    const allIds = new Set([...Object.keys(cloud.puzzles), ...Object.keys(guest.puzzles)]);
    for (const id of allIds) {
      const gp = guest.puzzles[id];
      const cp = cloud.puzzles[id];
      if (gp && !cp) merged.puzzles[id] = Object.assign({}, gp);
      else if (cp && !gp) merged.puzzles[id] = Object.assign({}, cp);
      else {
        merged.puzzles[id] = Object.assign({}, cp, gp, {
          correctStreak: Math.max(cp.correctStreak || 0, gp.correctStreak || 0),
          wrongCount: Math.max(cp.wrongCount || 0, gp.wrongCount || 0),
          attempts: Math.max(cp.attempts || 0, gp.attempts || 0),
          nextReviewAfter: Math.max(Number(cp.nextReviewAfter || 0), Number(gp.nextReviewAfter || 0)),
          retired: Boolean(cp.retired || gp.retired)
        });
      }
    }

    // Merge daily snapshots
    const allDates = new Set([...Object.keys(cloud.dailySnapshots), ...Object.keys(guest.dailySnapshots)]);
    for (const d of allDates) {
      const gs = guest.dailySnapshots[d] || { date: d, solvedToday: 0, cumulativeSolved: 0, ratings: {} };
      const cs = cloud.dailySnapshots[d] || { date: d, solvedToday: 0, cumulativeSolved: 0, ratings: {} };
      merged.dailySnapshots[d] = {
        date: d,
        solvedToday: Math.max(cs.solvedToday || 0, gs.solvedToday || 0),
        cumulativeSolved: Math.max(cs.cumulativeSolved || 0, gs.cumulativeSolved || 0),
        ratings: Object.assign({}, cs.ratings || {}, gs.ratings || {})
      };
    }

    // Merge history deduplicated by puzzle id or gameUrl+playedSan+bestSan (newest first)
    const histSeen = new Set();
    const sigSeen = new Set();
    const combinedHist = [...guest.history, ...cloud.history].filter((h) => {
      if (!h) return false;
      const k = h.id || `${h.date}|${h.playedSan}|${h.gameUrl}`;
      const sig = h.gameUrl ? `${h.gameUrl}|${h.playedSan || ""}|${h.bestSan || ""}` : "";
      if (histSeen.has(k) || (sig && sigSeen.has(sig))) return false;
      histSeen.add(k);
      if (sig) sigSeen.add(sig);
      return true;
    });
    merged.history = combinedHist.slice(0, 200);
    merged.badges = Array.from(new Set([...cloud.badges, ...guest.badges]));
    merged.solvedPuzzleKeys = Array.from(new Set([...(cloud.solvedPuzzleKeys || []), ...(guest.solvedPuzzleKeys || [])]));
    merged.longestStreak = Math.max(cloud.longestStreak || 0, guest.longestStreak || 0);
    recomputeStreaksAndSnapshots(merged);
    return merged;
  }

  global.TrainerStorage = {
    BADGE_DEFS,
    computePuzzleKey,
    todayUtc,
    createEmptyState,
    loadState,
    saveState,
    ingestRatingsToSnapshots,
    addPuzzle,
    recordAttempt,
    getPuzzleQueue,
    mergeStates
  };
})(window);

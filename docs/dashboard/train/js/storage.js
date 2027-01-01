/* Guest localStorage state, spaced repetition-lite scheduler, badges, daily snapshots,
 * and deterministic Guest -> Registered merge helper for Supabase sync.
 */
(function (global) {
  "use strict";

  const STORE_PREFIX = "trainer_state_v1:";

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
      puzzles: {}, // keyed by puzzle id: `${gameUrl}#${ply}`
      history: [], // recent attempts [{id, date, solved, playedSan, bestSan, severity, gameUrl}]
      dailySnapshots: {}, // date -> {date, solvedToday, cumulativeSolved, ratings:{rapid,blitz,bullet}}
      totalSolved: 0,
      totalAttempts: 0,
      dailyGoal: 5,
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
    if (!out.puzzles || typeof out.puzzles !== "object") out.puzzles = {};
    if (!Array.isArray(out.history)) out.history = [];
    if (!out.dailySnapshots || typeof out.dailySnapshots !== "object") out.dailySnapshots = {};
    if (!Array.isArray(out.badges)) out.badges = [];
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
    const existing = state.puzzles[puzzle.id];
    if (existing) return existing;
    state.puzzles[puzzle.id] = Object.assign(
      {
        correctStreak: 0,
        wrongCount: 0,
        attempts: 0,
        retired: false,
        lastAttemptDate: null,
        nextReviewAfter: 0
      },
      puzzle
    );
    return state.puzzles[puzzle.id];
  }

  function recordAttempt(state, puzzleId, isCorrect) {
    const p = state.puzzles[puzzleId];
    if (!p) return null;
    const today = todayUtc();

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
      // Spaced repetition-lite: retire after 2 correct solves
      if (p.correctStreak >= 2) {
        p.retired = true;
      } else {
        p.nextReviewAfter = Date.now() + 2 * 60 * 60 * 1000;
      }
      state.totalSolved = Number(state.totalSolved || 0) + 1;
      state.dailySnapshots[today].solvedToday = Number(state.dailySnapshots[today].solvedToday || 0) + 1;
    } else {
      p.correctStreak = 0;
      p.retired = false;
      p.wrongCount = Number(p.wrongCount || 0) + 1;
      // Re-queue wrong puzzles sooner (later session)
      p.nextReviewAfter = Date.now() + 10 * 60 * 1000;
    }

    state.history.unshift({
      id: puzzleId,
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

  function getPuzzleQueue(state, includeRetired) {
    const all = Object.values(state.puzzles || {});
    if (!all.length) return [];

    // Prefer blunders; fall back to mistakes if fewer than 5 blunders exist
    const blunders = all.filter((p) => p.severity === "blunder");
    const pool = blunders.length >= 5
      ? blunders.concat(all.filter((p) => p.severity === "mistake"))
      : all;

    const filtered = includeRetired ? pool : pool.filter((p) => !p.retired);
    const list = filtered.length ? filtered : pool;

    return list.sort((a, b) => {
      // Unseen & previously-wrong puzzles first; retired last
      if (Boolean(a.retired) !== Boolean(b.retired)) return a.retired ? 1 : -1;
      if (a.severity !== b.severity) return a.severity === "blunder" ? -1 : 1;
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
    merged.dailyGoal = guest.dailyGoal || cloud.dailyGoal || 5;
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

    // Merge history deduplicated by id+date+solved
    const histSeen = new Set();
    const combinedHist = [...guest.history, ...cloud.history].filter((h) => {
      const k = `${h.id}|${h.date}|${h.solved}`;
      if (histSeen.has(k)) return false;
      histSeen.add(k);
      return true;
    });
    merged.history = combinedHist.slice(0, 200);
    merged.badges = Array.from(new Set([...cloud.badges, ...guest.badges]));
    merged.longestStreak = Math.max(cloud.longestStreak || 0, guest.longestStreak || 0);
    recomputeStreaksAndSnapshots(merged);
    return merged;
  }

  global.TrainerStorage = {
    BADGE_DEFS,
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

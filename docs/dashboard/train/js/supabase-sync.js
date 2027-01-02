/* Optional Supabase Auth + Postgres sync for Registered Mode.
 *
 * Design rules:
 * - 100% optional: blank TRAINER_CONFIG keeps the app in frictionless Guest Mode.
 * - Separate from Chess.com: never accepts Chess.com passwords or tokens.
 * - On first sign-in, merges guest localStorage progress into the cloud account
 *   via TrainerStorage.mergeStates() so zero progress is ever lost.
 * - Protected by Postgres Row-Level Security (see supabase/schema.sql).
 */
(function (global) {
  "use strict";

  const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";

  class SupabaseSync {
    constructor() {
      const cfg = global.TRAINER_CONFIG || {};
      this.url = String(cfg.SUPABASE_URL || "").trim();
      this.anonKey = String(cfg.SUPABASE_ANON_KEY || "").trim();
      this.configured = Boolean(this.url && this.anonKey);
      this.client = null;
      this.user = null;
    }

    async init() {
      if (!this.configured) return null;
      await this._loadSdk();
      if (!global.supabase || !global.supabase.createClient) {
        throw new Error("Supabase SDK failed to load.");
      }
      this.client = global.supabase.createClient(this.url, this.anonKey);
      const { data } = await this.client.auth.getSession();
      this.user = (data && data.session && data.session.user) || null;
      return this.user;
    }

    onAuthChange(cb) {
      if (!this.client || typeof cb !== "function") return null;
      const { data } = this.client.auth.onAuthStateChange((event, session) => {
        this.user = (session && session.user) || null;
        cb(event, this.user);
      });
      return data && data.subscription ? data.subscription : null;
    }

    async getSavedChessUsername() {
      if (!this.client || !this.user) return "";
      const { data, error } = await this.client
        .from("trainer_profiles")
        .select("chess_username")
        .eq("user_id", this.user.id)
        .maybeSingle();
      if (error) {
        console.warn("Supabase getSavedChessUsername failed:", error);
        return "";
      }
      return data && data.chess_username
        ? String(data.chess_username).trim().toLowerCase()
        : "";
    }

    _loadSdk() {
      if (global.supabase && global.supabase.createClient) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = SUPABASE_CDN;
        script.async = true;
        script.onload = resolve;
        script.onerror = () => reject(new Error("Could not load Supabase JS client."));
        document.head.appendChild(script);
      });
    }

    async signInWithGoogle() {
      if (!this.client) throw new Error("Supabase is not configured.");
      const { error } = await this.client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin + window.location.pathname }
      });
      if (error) throw error;
    }

    async signOut() {
      if (!this.client) return;
      await this.client.auth.signOut();
      this.user = null;
    }

    async loadCloudState(chessUsername) {
      if (!this.client || !this.user) return null;
      const uid = this.user.id;
      const uname = String(chessUsername || "").trim().toLowerCase();

      const [profRes, puzRes, snapRes, badgeRes] = await Promise.all([
        this.client.from("trainer_profiles").select("*").eq("user_id", uid).maybeSingle(),
        this.client.from("trainer_puzzles").select("*").eq("user_id", uid).eq("chess_username", uname),
        this.client.from("trainer_daily_snapshots").select("*").eq("user_id", uid).eq("chess_username", uname),
        this.client.from("trainer_badges").select("*").eq("user_id", uid)
      ]);

      if (profRes.error) console.warn("Supabase load trainer_profiles error:", profRes.error);
      if (puzRes.error) console.warn("Supabase load trainer_puzzles error:", puzRes.error);
      if (snapRes.error) console.warn("Supabase load trainer_daily_snapshots error:", snapRes.error);
      if (badgeRes.error) console.warn("Supabase load trainer_badges error:", badgeRes.error);

      const state = global.TrainerStorage.createEmptyState(uname);
      if (profRes.data) {
        state.totalSolved = Number(profRes.data.total_solved || 0);
        state.totalAttempts = Number(profRes.data.total_attempts || 0);
        state.currentStreak = Number(profRes.data.current_streak || 0);
        state.longestStreak = Number(profRes.data.longest_streak || 0);
        state.blunderFreeGames = Number(profRes.data.blunder_free_games || 0);
        state.dailyGoal = Number(profRes.data.daily_goal || 5);
        state.dailyGoalUpdatedAt = profRes.data.updated_at ? (Date.parse(profRes.data.updated_at) || 0) : 0;
        state.lastSeenEndTime = Number(profRes.data.last_seen_end_time || 0);
        state.analyzedGameUrls = Array.isArray(profRes.data.analyzed_game_urls)
          ? profRes.data.analyzed_game_urls
          : [];
        state.solvedPuzzleKeys = Array.isArray(profRes.data.solved_puzzle_keys)
          ? profRes.data.solved_puzzle_keys
          : [];
        state.history = Array.isArray(profRes.data.recent_history)
          ? profRes.data.recent_history
          : [];
      }

      if (Array.isArray(puzRes.data)) {
        for (const row of puzRes.data) {
          state.puzzles[row.puzzle_id] = Object.assign({ id: row.puzzle_id }, row.payload || {}, {
            correctStreak: Number(row.correct_streak || 0),
            wrongCount: Number(row.wrong_count || 0),
            attempts: Number(row.attempts || 0),
            retired: Boolean(row.retired)
          });
        }
      }

      if (Array.isArray(snapRes.data)) {
        for (const row of snapRes.data) {
          state.dailySnapshots[row.snapshot_date] = {
            date: row.snapshot_date,
            solvedToday: Number(row.solved_today || 0),
            cumulativeSolved: Number(row.cumulative_solved || 0),
            ratings: row.ratings || {}
          };
        }
      }

      if (Array.isArray(badgeRes.data)) {
        state.badges = badgeRes.data.map((b) => b.badge_id);
      }
      return state;
    }

    async pushState(state) {
      if (!this.client || !this.user || !state || !state.username) return false;
      const uid = this.user.id;
      const uname = state.username;

      const { error: profErr } = await this.client.from("trainer_profiles").upsert(
        {
          user_id: uid,
          chess_username: uname,
          total_solved: state.totalSolved,
          total_attempts: state.totalAttempts,
          current_streak: state.currentStreak,
          longest_streak: state.longestStreak,
          blunder_free_games: state.blunderFreeGames,
          daily_goal: state.dailyGoal,
          last_seen_end_time: state.lastSeenEndTime,
          analyzed_game_urls: Array.isArray(state.analyzedGameUrls) ? state.analyzedGameUrls.slice(-1000) : [],
          solved_puzzle_keys: Array.isArray(state.solvedPuzzleKeys) ? state.solvedPuzzleKeys.slice(-2000) : [],
          recent_history: Array.isArray(state.history) ? state.history.slice(0, 200) : [],
          updated_at: new Date().toISOString()
        },
        { onConflict: "user_id" }
      );
      if (profErr) {
        console.warn("Supabase upsert trainer_profiles error:", profErr);
        throw profErr;
      }

      const puzzleRows = Object.values(state.puzzles).slice(0, 500).map((p) => ({
        user_id: uid,
        chess_username: uname,
        puzzle_id: p.id,
        severity: p.severity === "blunder" ? "blunder" : "mistake",
        correct_streak: p.correctStreak || 0,
        wrong_count: p.wrongCount || 0,
        attempts: p.attempts || 0,
        retired: Boolean(p.retired),
        payload: p,
        updated_at: new Date().toISOString()
      }));
      if (puzzleRows.length) {
        const { error: puzErr } = await this.client
          .from("trainer_puzzles")
          .upsert(puzzleRows, { onConflict: "user_id,puzzle_id" });
        if (puzErr) {
          console.warn("Supabase upsert trainer_puzzles error:", puzErr);
          throw puzErr;
        }
      }

      const snapRows = Object.values(state.dailySnapshots).map((s) => ({
        user_id: uid,
        chess_username: uname,
        snapshot_date: s.date,
        solved_today: s.solvedToday || 0,
        cumulative_solved: s.cumulativeSolved || 0,
        ratings: s.ratings || {}
      }));
      if (snapRows.length) {
        const { error: snapErr } = await this.client
          .from("trainer_daily_snapshots")
          .upsert(snapRows, { onConflict: "user_id,chess_username,snapshot_date" });
        if (snapErr) {
          console.warn("Supabase upsert trainer_daily_snapshots error:", snapErr);
          throw snapErr;
        }
      }

      const badgeRows = (state.badges || []).map((id) => ({
        user_id: uid,
        badge_id: id
      }));
      if (badgeRows.length) {
        const { error: badgeErr } = await this.client
          .from("trainer_badges")
          .upsert(badgeRows, { onConflict: "user_id,badge_id" });
        if (badgeErr) {
          console.warn("Supabase upsert trainer_badges error:", badgeErr);
          throw badgeErr;
        }
      }
      return true;
    }
  }

  global.SupabaseSync = SupabaseSync;
})(window);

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
        options: { redirectTo: window.location.href.split("#")[0] }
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

      const state = global.TrainerStorage.createEmptyState(uname);
      if (profRes.data) {
        state.totalSolved = Number(profRes.data.total_solved || 0);
        state.totalAttempts = Number(profRes.data.total_attempts || 0);
        state.currentStreak = Number(profRes.data.current_streak || 0);
        state.longestStreak = Number(profRes.data.longest_streak || 0);
        state.blunderFreeGames = Number(profRes.data.blunder_free_games || 0);
        state.dailyGoal = Number(profRes.data.daily_goal || 5);
        state.lastSeenEndTime = Number(profRes.data.last_seen_end_time || 0);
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

      await this.client.from("trainer_profiles").upsert({
        user_id: uid,
        chess_username: uname,
        total_solved: state.totalSolved,
        total_attempts: state.totalAttempts,
        current_streak: state.currentStreak,
        longest_streak: state.longestStreak,
        blunder_free_games: state.blunderFreeGames,
        daily_goal: state.dailyGoal,
        last_seen_end_time: state.lastSeenEndTime,
        updated_at: new Date().toISOString()
      });

      const puzzleRows = Object.values(state.puzzles).slice(0, 500).map((p) => ({
        user_id: uid,
        chess_username: uname,
        puzzle_id: p.id,
        severity: p.severity,
        correct_streak: p.correctStreak || 0,
        wrong_count: p.wrongCount || 0,
        attempts: p.attempts || 0,
        retired: Boolean(p.retired),
        payload: p,
        updated_at: new Date().toISOString()
      }));
      if (puzzleRows.length) {
        await this.client.from("trainer_puzzles").upsert(puzzleRows);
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
        await this.client.from("trainer_daily_snapshots").upsert(snapRows);
      }

      const badgeRows = (state.badges || []).map((id) => ({
        user_id: uid,
        badge_id: id
      }));
      if (badgeRows.length) {
        await this.client.from("trainer_badges").upsert(badgeRows);
      }
      return true;
    }
  }

  global.SupabaseSync = SupabaseSync;
})(window);

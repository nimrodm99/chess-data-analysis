/* Public Chess.com Published-Data API client (read-only, nickname only).
 *
 * Rules:
 * - Serial requests only (polite pacing between requests).
 * - Aggressive localStorage caching (completed past months cached 30 days;
 *   current month cached 10 minutes so daily visits pick up new games).
 * - Graceful 404 (unknown nickname) and 429 (rate-limit backoff) handling.
 * - Never asks for or accepts Chess.com passwords or login tokens.
 */
(function (global) {
  "use strict";

  const API_BASE = "https://api.chess.com/pub";
  const CACHE_PREFIX = "trainer_api_cache_v1:";
  const PAST_MONTH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const CURRENT_MONTH_TTL_MS = 10 * 60 * 1000;
  const REQUEST_GAP_MS = 220;

  let lastRequestTs = 0;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function readCache(key) {
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.ts !== "number") return null;
      if (Date.now() - parsed.ts > parsed.ttl) return null;
      return parsed.data;
    } catch (_err) {
      return null;
    }
  }

  function writeCache(key, data, ttl) {
    try {
      localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ ts: Date.now(), ttl, data }));
    } catch (_err) {
      // Ignore quota exceeded; keep app working smoothly
    }
  }

  async function serialFetchJson(url, opts) {
    const onStatus = (opts && opts.onStatus) || function () {};
    const maxRetries = (opts && opts.maxRetries) || 3;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const wait = REQUEST_GAP_MS - (Date.now() - lastRequestTs);
      if (wait > 0) await sleep(wait);
      lastRequestTs = Date.now();

      let resp;
      try {
        resp = await fetch(url, { headers: { Accept: "application/json" } });
      } catch (_netErr) {
        if (attempt >= maxRetries) {
          const err = new Error("Network error while contacting the Chess.com public API.");
          err.code = "NETWORK";
          throw err;
        }
        await sleep(800 * (attempt + 1));
        continue;
      }

      if (resp.status === 200) {
        return resp.json();
      }
      if (resp.status === 404) {
        const err = new Error("Player or archive not found (404). Please check the nickname.");
        err.code = "NOT_FOUND";
        err.status = 404;
        throw err;
      }
      if (resp.status === 429) {
        if (attempt >= maxRetries) {
          const err = new Error("Chess.com API rate limit reached (429). Please try again in a minute.");
          err.code = "RATE_LIMIT";
          err.status = 429;
          throw err;
        }
        const retryHdr = Number(resp.headers.get("Retry-After") || 0);
        const delayMs = Math.min(Math.max(retryHdr * 1000, 1500 * Math.pow(2, attempt)), 15000);
        onStatus(`Rate limited by Chess.com API (429). Retrying in ${Math.round(delayMs / 1000)}s...`);
        await sleep(delayMs);
        continue;
      }
      if (resp.status >= 500 && attempt < maxRetries) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      const err = new Error(`Unexpected Chess.com API response (${resp.status}).`);
      err.code = "HTTP_" + resp.status;
      err.status = resp.status;
      throw err;
    }
    throw new Error("Exhausted API retries.");
  }

  function compactGame(g, usernameLower) {
    if (!g || g.rules !== "chess" || !g.pgn) return null;
    const whiteUser = String((g.white && g.white.username) || "").toLowerCase();
    const blackUser = String((g.black && g.black.username) || "").toLowerCase();
    const isWhite = whiteUser === usernameLower;
    const isBlack = blackUser === usernameLower;
    if (!isWhite && !isBlack) return null;

    const me = isWhite ? g.white : g.black;
    const opp = isWhite ? g.black : g.white;
    return {
      url: String(g.url || ""),
      endTime: Number(g.end_time || 0),
      timeClass: String(g.time_class || "rapid").toLowerCase(),
      rated: Boolean(g.rated),
      playerColor: isWhite ? "w" : "b",
      playerRating: Number((me && me.rating) || 0),
      playerResult: String((me && me.result) || ""),
      opponent: String((opp && opp.username) || "opponent"),
      opponentRating: Number((opp && opp.rating) || 0),
      pgn: String(g.pgn || "")
    };
  }

  function isCurrentUtcMonth(archiveUrl) {
    const now = new Date();
    const ym = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    return archiveUrl.endsWith("/" + ym);
  }

  function extractRatingHistory(games) {
    const byDate = {};
    const sorted = [...games].sort((a, b) => a.endTime - b.endTime);
    for (const g of sorted) {
      if (!g.endTime || !g.playerRating) continue;
      const dateStr = new Date(g.endTime * 1000).toISOString().slice(0, 10);
      if (!byDate[dateStr]) byDate[dateStr] = {};
      byDate[dateStr][g.timeClass] = g.playerRating;
    }
    return byDate;
  }

  async function fetchRecentGames(usernameRaw, monthsCount, options) {
    const username = String(usernameRaw || "").trim().toLowerCase();
    if (!username) {
      const err = new Error("Please enter a Chess.com nickname.");
      err.code = "EMPTY";
      throw err;
    }
    const safeMonths = Math.min(Math.max(Number(monthsCount) || 2, 1), 3);
    const onStatus = (options && options.onStatus) || function () {};
    const sinceEndTime = Number((options && options.sinceEndTime) || 0);

    onStatus(`Checking public game archives for "${username}"...`);
    const archivesUrl = `${API_BASE}/player/${encodeURIComponent(username)}/games/archives`;
    const cachedArchives = readCache(`archives:${username}`);
    let archivesPayload = cachedArchives;
    if (!archivesPayload) {
      archivesPayload = await serialFetchJson(archivesUrl, { onStatus });
      writeCache(`archives:${username}`, archivesPayload, CURRENT_MONTH_TTL_MS);
    }

    const allArchives = Array.isArray(archivesPayload && archivesPayload.archives)
      ? archivesPayload.archives
      : [];
    if (!allArchives.length) {
      return { username, games: [], newGames: [], ratingByDate: {} };
    }

    const selectedUrls = allArchives.slice(-safeMonths);
    const allGames = [];
    const seenUrls = new Set();

    // Fetch strictly serially
    for (let i = 0; i < selectedUrls.length; i++) {
      const archUrl = selectedUrls[i];
      const label = archUrl.split("/").slice(-2).join("/");
      const isCurrent = isCurrentUtcMonth(archUrl);
      const cacheKey = `games:${username}:${label}`;
      let compactList = readCache(cacheKey);

      if (!compactList) {
        onStatus(`Fetching archive ${label} (${i + 1}/${selectedUrls.length})...`);
        const raw = await serialFetchJson(archUrl, { onStatus });
        const rawGames = Array.isArray(raw && raw.games) ? raw.games : [];
        compactList = rawGames
          .map((g) => compactGame(g, username))
          .filter((g) => g && g.url);
        writeCache(cacheKey, compactList, isCurrent ? CURRENT_MONTH_TTL_MS : PAST_MONTH_TTL_MS);
      } else {
        onStatus(`Loaded archive ${label} from cache (${i + 1}/${selectedUrls.length})...`);
      }

      for (const g of compactList) {
        if (!seenUrls.has(g.url)) {
          seenUrls.add(g.url);
          allGames.push(g);
        }
      }
    }

    allGames.sort((a, b) => b.endTime - a.endTime);
    const newGames = sinceEndTime > 0
      ? allGames.filter((g) => g.endTime > sinceEndTime)
      : allGames;
    const ratingByDate = extractRatingHistory(allGames);

    return { username, games: allGames, newGames, ratingByDate };
  }

  global.ChessComPublicApi = {
    fetchRecentGames,
    extractRatingHistory
  };
})(window);

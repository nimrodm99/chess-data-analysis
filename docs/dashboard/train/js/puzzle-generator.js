/* Client-side blunder/mistake puzzle generator powered by chess.js + Stockfish WASM.
 *
 * Quality filters:
 * - Skips opening plies (< 8) and forced single-legal-move positions.
 * - Evaluates ONLY the user's turns using MultiPV 2 on fenBefore.
 * - Skips already-crushing/already-lost positions (bestEval < -350 or > 600 cp)
 *   unless a forced mate was missed.
 * - Requires ONE clearly best move (bestEval - secondEval >= 120 cp or mate gap).
 * - Evaluates fenAfter when user deviated from best move:
 *     - Blunder: evalDrop >= 200 cp (or mate swing)
 *     - Mistake: evalDrop >= 100 cp
 * - Tracks blunder-free games for badge awards.
 */
(function (global) {
  "use strict";

  const DEFAULT_BATCH_SIZE = 15;
  const MIN_PLY = 8;
  const MIN_BEST_SECOND_GAP_CP = 120;
  const BLUNDER_DROP_CP = 200;
  const MISS_BEST_EVAL_CP = 150;
  const MISS_DROP_CP = 150;
  const MISTAKE_DROP_CP = 100;
  const PRE_MIN_EVAL = -350;
  const PRE_MAX_EVAL = 600;
  const MAX_PUZZLES_PER_GAME = 3;

  function moveToUci(m) {
    if (!m) return "";
    return `${m.from}${m.to}${m.promotion || ""}`;
  }

  function uciToSan(fen, uci) {
    if (!uci || uci.length < 4) return uci;
    const g = new Chess(fen);
    const moveObj = g.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.slice(4, 5) || undefined
    });
    return moveObj ? moveObj.san : uci;
  }

  async function scanGamesForPuzzles(games, engine, opts) {
    const onProgress = (opts && opts.onProgress) || function () {};
    const onPuzzle = (opts && opts.onPuzzle) || function () {};
    const onGameDone = (opts && opts.onGameDone) || function () {};
    const shouldStop = (opts && opts.shouldStop) || function () { return false; };
    const existingKeys = new Set((opts && opts.existingKeys) || []);
    const batchSeenKeys = new Set();
    const batchSize = Math.max(1, Number((opts && opts.batchSize) || DEFAULT_BATCH_SIZE));
    const depth = Number((opts && opts.depth) || 10);
    const movetime = Number((opts && opts.movetime) || 130);

    const queue = games.slice(0, batchSize);
    const foundPuzzles = [];
    let blunderCount = 0;
    let missCount = 0;
    let mistakeCount = 0;
    let blunderFreeCount = 0;
    let scannedGames = 0;

    for (let gi = 0; gi < queue.length; gi++) {
      if (shouldStop()) break;
      const game = queue[gi];
      scannedGames += 1;

      onProgress({
        gamesDone: gi,
        gamesTotal: queue.length,
        scannedGames,
        blunderCount,
        mistakeCount,
        message: `Analyzing game ${gi + 1}/${queue.length} vs ${game.opponent}...`
      });

      const parser = new Chess();
      const loaded = parser.load_pgn(game.pgn, { sloppy: true });
      if (!loaded) {
        onGameDone(game, false);
        continue;
      }

      const history = parser.history({ verbose: true });
      const replay = new Chess();
      let gameBlunders = 0;
      let gamePuzzles = 0;
      let prevMove = null;
      const seenBestUci = new Set();

      for (let ply = 0; ply < history.length; ply++) {
        if (shouldStop()) break;
        const mv = history[ply];
        const turn = replay.turn();
        const isUsersTurn = turn === game.playerColor;

        if (isUsersTurn && ply >= MIN_PLY && gamePuzzles < MAX_PUZZLES_PER_GAME) {
          const legalMoves = replay.moves({ verbose: true });
          if (legalMoves.length > 1) {
            const fenBefore = replay.fen();
            const playedUci = moveToUci(mv);

            const preLines = await engine.analyzePosition(fenBefore, {
              multiPV: 2,
              depth,
              movetime
            });

            if (preLines.length >= 1) {
              const best = preLines[0];
              const second = preLines[1] || null;
              const bestEval = best.evalCp;
              const hasMateBest = best.mate !== null && best.mate > 0;

              // Skip positions already completely lost or won before the move
              const balancedEnough = hasMateBest || (bestEval >= PRE_MIN_EVAL && bestEval <= PRE_MAX_EVAL);

              // Require ONE clearly best move
              const secondEval = second ? second.evalCp : bestEval - 300;
              const gapCp = bestEval - secondEval;
              const uniquelyBest = !second || gapCp >= MIN_BEST_SECOND_GAP_CP || (hasMateBest && !(second.mate !== null && second.mate > 0));

              if (balancedEnough && uniquelyBest && playedUci !== best.bestMoveUci) {
                const afterBoard = new Chess(fenBefore);
                afterBoard.move({ from: mv.from, to: mv.to, promotion: mv.promotion || undefined });
                const fenAfter = afterBoard.fen();

                let playedEval;
                let playedIsMate = false;
                let mistakePvUci = [];
                if (afterBoard.in_checkmate()) {
                  playedEval = 10000;
                  playedIsMate = true;
                } else if (afterBoard.in_draw() || afterBoard.in_stalemate()) {
                  playedEval = 0;
                } else {
                  const postLines = await engine.analyzePosition(fenAfter, {
                    multiPV: 1,
                    depth: Math.max(8, depth - 1),
                    movetime: Math.max(90, movetime - 20)
                  });
                  if (postLines.length) {
                    playedEval = -postLines[0].evalCp;
                    playedIsMate = postLines[0].mate !== null;
                    mistakePvUci = Array.isArray(postLines[0].pv) ? postLines[0].pv.slice(0, 5) : [];
                  } else {
                    playedEval = bestEval;
                  }
                }

                const evalDrop = bestEval - playedEval;
                const bestIsMate = best.mate !== null;
                const mateSwing = best.mate !== null && best.mate > 0 && playedEval < 5000;
                const isMiss = (hasMateBest || bestEval >= MISS_BEST_EVAL_CP) &&
                  (evalDrop >= MISS_DROP_CP || mateSwing) &&
                  playedEval >= -50;
                const severity = isMiss
                  ? "miss"
                  : ((evalDrop >= BLUNDER_DROP_CP || mateSwing)
                      ? "blunder"
                      : (evalDrop >= MISTAKE_DROP_CP ? "mistake" : null));

                if (severity) {
                  // Deduplicate repeated tactical motifs inside the same game
                  if (seenBestUci.has(best.bestMoveUci)) {
                    replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion || undefined });
                    prevMove = mv;
                    continue;
                  }
                  const puzzleKey = (global.TrainerStorage && global.TrainerStorage.computePuzzleKey)
                    ? global.TrainerStorage.computePuzzleKey(fenBefore, playedUci, best.bestMoveUci)
                    : `${game.url}#${ply}`;
                  if (existingKeys.has(puzzleKey) || batchSeenKeys.has(puzzleKey)) {
                    replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion || undefined });
                    prevMove = mv;
                    continue;
                  }
                  seenBestUci.add(best.bestMoveUci);
                  batchSeenKeys.add(puzzleKey);

                  const bestPvUci = Array.isArray(best.pv) ? best.pv.slice(0, 5) : [best.bestMoveUci];
                  let mistakeReason = { he: "", en: "" };
                  let bestReason = { he: "", en: "" };
                  let bestPvSan = "";
                  let mistakePvSan = "";

                  if (global.TrainerExplainer) {
                    mistakeReason = global.TrainerExplainer.explainMistake({
                      fen: fenBefore,
                      playedUci,
                      bestUci: best.bestMoveUci,
                      bestIsMate,
                      bestCp: bestEval,
                      playedIsMate,
                      playedCp: playedEval,
                      mistakePvUci
                    });
                    bestReason = global.TrainerExplainer.explainBest({
                      fen: fenBefore,
                      bestUci: best.bestMoveUci,
                      bestIsMate,
                      bestCp: bestEval,
                      bestPvUci
                    });
                    bestPvSan = global.TrainerExplainer.formatPvSan(fenBefore, bestPvUci, 5);
                    mistakePvSan = global.TrainerExplainer.formatPvSan(fenAfter, mistakePvUci, 5);
                  }

                  const puzzle = {
                    id: puzzleKey,
                    puzzleKey,
                    gameUrl: game.url,
                    endTime: game.endTime,
                    date: new Date(game.endTime * 1000).toISOString().slice(0, 10),
                    timeClass: game.timeClass,
                    playerColor: game.playerColor,
                    playerRating: game.playerRating,
                    opponent: game.opponent,
                    opponentRating: game.opponentRating,
                    ply,
                    moveNumber: Math.floor(ply / 2) + 1,
                    fen: fenBefore,
                    lastMoveFrom: prevMove ? prevMove.from : null,
                    lastMoveTo: prevMove ? prevMove.to : null,
                    playedUci,
                    playedFrom: mv.from,
                    playedTo: mv.to,
                    playedSan: mv.san,
                    bestUci: best.bestMoveUci,
                    bestFrom: best.bestMoveUci.slice(0, 2),
                    bestTo: best.bestMoveUci.slice(2, 4),
                    bestSan: uciToSan(fenBefore, best.bestMoveUci),
                    bestEvalCp: bestEval,
                    secondEvalCp: secondEval,
                    playedEvalCp: playedEval,
                    bestIsMate,
                    playedIsMate,
                    bestPvUci,
                    mistakePvUci,
                    bestPvSan,
                    mistakePvSan,
                    mistakeReasonHe: mistakeReason.he,
                    mistakeReasonEn: mistakeReason.en,
                    bestReasonHe: bestReason.he,
                    bestReasonEn: bestReason.en,
                    explainerVersion: 2,
                    evalDropCp: Math.round(evalDrop),
                    severity
                  };

                  foundPuzzles.push(puzzle);
                  gamePuzzles += 1;
                  if (severity === "blunder") {
                    gameBlunders += 1;
                    blunderCount += 1;
                  } else if (severity === "miss") {
                    missCount += 1;
                  } else {
                    mistakeCount += 1;
                  }
                  onPuzzle(puzzle);
                }
              }
            }
          }
        }

        replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion || undefined });
        prevMove = mv;
      }

      if (!shouldStop()) {
        const isBlunderFree = gameBlunders === 0;
        if (isBlunderFree) blunderFreeCount += 1;
        onGameDone(game, isBlunderFree);
      }

      onProgress({
        gamesDone: gi + 1,
        gamesTotal: queue.length,
        scannedGames,
        blunderCount,
        missCount,
        mistakeCount,
        message: `Finished ${gi + 1}/${queue.length} games · Found ${blunderCount} blunders, ${missCount} misses, ${mistakeCount} mistakes`
      });
    }

    return {
      scannedGames,
      blunderCount,
      missCount,
      mistakeCount,
      blunderFreeCount,
      puzzles: foundPuzzles,
      stopped: shouldStop()
    };
  }

  global.PuzzleGenerator = {
    DEFAULT_BATCH_SIZE,
    scanGamesForPuzzles,
    uciToSan
  };
})(window);

/* Focused tactical & positional move explainer (Hebrew + English).
 * Ported directly from chess-puzzle-trainer/src/analyzer.py so explanations match
 * the clear, human-friendly email digest style (no raw centipawn clutter).
 */
(function (global) {
  "use strict";

  const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const PIECE_NAMES_HE = { p: "רגלי", n: "פרש", b: "רץ", r: "צריח", q: "מלכה", k: "מלך" };
  const PIECE_NAMES_EN = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

  function idxToSq(row, col) {
    return `${FILES[col]}${8 - row}`;
  }

  function sqToIdx(sq) {
    if (!sq || sq.length < 2) return null;
    const col = FILES.indexOf(sq[0]);
    const row = 8 - parseInt(sq[1], 10);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return [row, col];
  }

  function inBounds(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
  }

  function materialScore(grid, color) {
    let total = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const cell = grid[r][c];
        if (cell && cell.color === color) {
          total += PIECE_VALUES[cell.type] || 0;
        }
      }
    }
    return total;
  }

  function pieceAttacksSquare(grid, r, c, piece, targetR, targetC) {
    const dr = targetR - r;
    const dc = targetC - c;
    const adr = Math.abs(dr);
    const adc = Math.abs(dc);

    if (piece.type === "p") {
      // White pawns move upward (decreasing row index); black pawns move downward
      const dir = piece.color === "w" ? -1 : 1;
      return dr === dir && adc === 1;
    }
    if (piece.type === "n") {
      return (adr === 2 && adc === 1) || (adr === 1 && adc === 2);
    }
    if (piece.type === "k") {
      return adr <= 1 && adc <= 1 && (adr !== 0 || adc !== 0);
    }
    if (piece.type === "b" || piece.type === "q") {
      if (adr === adc && adr > 0) {
        const sr = dr > 0 ? 1 : -1;
        const sc = dc > 0 ? 1 : -1;
        let cr = r + sr;
        let cc = c + sc;
        while (cr !== targetR || cc !== targetC) {
          if (grid[cr][cc]) return false;
          cr += sr;
          cc += sc;
        }
        return true;
      }
    }
    if (piece.type === "r" || piece.type === "q") {
      if ((dr === 0 || dc === 0) && (adr + adc > 0)) {
        const sr = dr === 0 ? 0 : (dr > 0 ? 1 : -1);
        const sc = dc === 0 ? 0 : (dc > 0 ? 1 : -1);
        let cr = r + sr;
        let cc = c + sc;
        while (cr !== targetR || cc !== targetC) {
          if (grid[cr][cc]) return false;
          cr += sr;
          cc += sc;
        }
        return true;
      }
    }
    return false;
  }

  function isSquareAttackedBy(grid, targetR, targetC, attackerColor) {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = grid[r][c];
        if (!p || p.color !== attackerColor) continue;
        if (pieceAttacksSquare(grid, r, c, p, targetR, targetC)) return true;
      }
    }
    return false;
  }

  function findHangingPieces(chess, color) {
    const opp = color === "w" ? "b" : "w";
    const grid = chess.board();
    const hanging = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = grid[r][c];
        if (!p || p.color !== color) continue;
        if (p.type !== "q" && p.type !== "r" && p.type !== "b" && p.type !== "n") continue;
        if (isSquareAttackedBy(grid, r, c, opp) && !isSquareAttackedBy(grid, r, c, color)) {
          hanging.push({ type: p.type, sq: idxToSq(r, c) });
        }
      }
    }
    return hanging;
  }

  function countAttackedValuableTargets(chess, attackerColor, fromSq) {
    const pos = sqToIdx(fromSq);
    if (!pos) return [];
    const grid = chess.board();
    const piece = grid[pos[0]][pos[1]];
    if (!piece || piece.color !== attackerColor) return [];
    const opp = attackerColor === "w" ? "b" : "w";
    const targets = [];

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const target = grid[r][c];
        if (!target || target.color !== opp) continue;
        if (target.type === "p") continue;
        if (pieceAttacksSquare(grid, pos[0], pos[1], piece, r, c)) {
          targets.push(target.type);
        }
      }
    }
    return targets;
  }

  function applyUci(chess, uci) {
    if (!uci || uci.length < 4) return null;
    return chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.slice(4, 5) || undefined
    });
  }

  function formatPvSan(fen, pvUciList, maxMoves) {
    if (!fen || !Array.isArray(pvUciList) || !pvUciList.length) return "";
    const limit = maxMoves || 5;
    const sim = new Chess(fen);
    const out = [];
    for (let i = 0; i < Math.min(pvUciList.length, limit); i++) {
      const mv = applyUci(sim, pvUciList[i]);
      if (!mv) break;
      out.push(mv.san);
    }
    return out.join(" ");
  }

  function joinSentences(list) {
    return list.filter(Boolean).join(". ") + ".";
  }

  function explainMistake(params) {
    const fen = params.fen;
    const playedUci = params.playedUci || "";
    const bestUci = params.bestUci || "";
    const bestIsMate = Boolean(params.bestIsMate);
    const bestCp = Number(params.bestCp || 0);
    const playedIsMate = Boolean(params.playedIsMate);
    const playedCp = Number(params.playedCp || 0);
    const mistakePvUci = Array.isArray(params.mistakePvUci) ? params.mistakePvUci : [];

    const before = new Chess(fen);
    const playerColor = before.turn();
    const oppColor = playerColor === "w" ? "b" : "w";

    const afterMistake = new Chess(fen);
    const playedMove = applyUci(afterMistake, playedUci);

    const bestTemp = new Chess(fen);
    const bestMove = applyUci(bestTemp, bestUci);
    const bestSan = (bestMove && bestMove.san) || bestUci;

    const reasonsHe = [];
    const reasonsEn = [];

    if (bestIsMate && bestCp > 0 && !(playedIsMate && playedCp > 0)) {
      reasonsHe.push("החמצת מט כפוי שהיה זמין לך כבר עכשיו");
      reasonsEn.push("You missed a forced checkmate that was already available");
    }

    if (playedIsMate && playedCp < 0) {
      reasonsHe.push("המהלך פותח ליריב איום מט כפוי שאי אפשר לעצור");
      reasonsEn.push("This move allows your opponent an unstoppable forced checkmate");
    } else if (playedMove) {
      // Check if the move left a piece hanging that wasn't hanging before
      const beforeHangingSqs = new Set(findHangingPieces(before, playerColor).map((x) => x.sq));
      const afterHanging = findHangingPieces(afterMistake, playerColor);
      const newHanging = afterHanging.filter((x) => !beforeHangingSqs.has(x.sq));

      if (newHanging.length) {
        const h = newHanging[0];
        const pHe = PIECE_NAMES_HE[h.type] || "כלי";
        const pEn = PIECE_NAMES_EN[h.type] || "piece";
        if (playedMove.to === h.sq) {
          const isFem = h.type === "q";
          reasonsHe.push(
            isFem
              ? `הזזת את ה${pHe} למשבצת ${h.sq} שבה היא אינה מוגנת ועלולה להיטרף`
              : `הזזת את ה${pHe} למשבצת ${h.sq} שבה הוא אינו מוגן ועלול להיטרף`
          );
          reasonsEn.push(`You moved your ${pEn} to ${h.sq}, where it is undefended and can be captured`);
        } else {
          reasonsHe.push(`המהלך משאיר את ה${pHe} שלך במשבצת ${h.sq} ללא הגנה`);
          reasonsEn.push(`This move leaves your ${pEn} on ${h.sq} undefended`);
        }
      }

      // Inspect opponent's immediate reply and PV outcome
      if (mistakePvUci.length) {
        const oppFirstUci = mistakePvUci[0];
        const temp = new Chess(afterMistake.fen());
        const oppMove = applyUci(temp, oppFirstUci);
        if (oppMove) {
          if (oppMove.captured) {
            const capHe = PIECE_NAMES_HE[oppMove.captured] || "כלי";
            const capEn = PIECE_NAMES_EN[oppMove.captured] || "piece";
            reasonsHe.push(`היריב יכול להכות מיד את ה${capHe} שלך (${oppMove.san})`);
            reasonsEn.push(`Your opponent can immediately capture your ${capEn} (${oppMove.san})`);
          }
          if (temp.in_check()) {
            reasonsHe.push(`היריב נותן לך שח (${oppMove.san}) ותופס את היוזמה`);
            reasonsEn.push(`Your opponent gives check (${oppMove.san}) and seizes the initiative`);
          }
          const forkTargets = countAttackedValuableTargets(temp, oppColor, oppMove.to);
          if (forkTargets.length >= 2) {
            reasonsHe.push("המהלך מאפשר ליריב ליצור מזלג ולתקוף שני כלים במקביל");
            reasonsEn.push("This allows your opponent to create a fork attacking two valuable pieces at once");
          }
        }

        // Net material lost along punishment PV (up to 4 plies)
        const sim = new Chess(afterMistake.fen());
        const startDiff = materialScore(sim.board(), playerColor) - materialScore(sim.board(), oppColor);
        for (let i = 0; i < Math.min(mistakePvUci.length, 4); i++) {
          if (!applyUci(sim, mistakePvUci[i])) break;
        }
        const endDiff = materialScore(sim.board(), playerColor) - materialScore(sim.board(), oppColor);
        if (startDiff - endDiff >= 2) {
          reasonsHe.push("בהמשך היריב מרוויח יתרון חומרי משמעותי");
          reasonsEn.push("In the continuation, your opponent wins significant material");
        }
      }
    }

    if (!reasonsHe.length) {
      reasonsHe.push("זהו מהלך פסיבי שמחמיץ הזדמנות טקטית או עמדתית חזקה יותר ומאפשר ליריב להתארגן בהגנה");
      reasonsEn.push("This passive move misses a stronger tactical or positional opportunity and lets your opponent reorganize");
    }

    return {
      he: joinSentences(reasonsHe),
      en: joinSentences(reasonsEn)
    };
  }

  function explainBest(params) {
    const fen = params.fen;
    const bestUci = params.bestUci || "";
    const bestIsMate = Boolean(params.bestIsMate);
    const bestCp = Number(params.bestCp || 0);
    const bestPvUci = Array.isArray(params.bestPvUci) ? params.bestPvUci : [];

    const before = new Chess(fen);
    const playerColor = before.turn();
    const oppColor = playerColor === "w" ? "b" : "w";

    const afterBest = new Chess(fen);
    const bestMove = applyUci(afterBest, bestUci);

    const reasonsHe = [];
    const reasonsEn = [];

    if (afterBest.in_checkmate()) {
      reasonsHe.push("המהלך מנחית מט מיידי ומסיים את המשחק");
      reasonsEn.push("This move delivers immediate checkmate and ends the game");
    } else if (bestIsMate && bestCp > 0) {
      reasonsHe.push("המהלך כופה מט תוך מספר מהלכים — ליריב אין הגנה");
      reasonsEn.push("This forces checkmate in a few moves with no defense");
    } else if (bestMove) {
      // Check if it saves a hanging piece
      const beforeHanging = findHangingPieces(before, playerColor);
      const afterHangingSqs = new Set(findHangingPieces(afterBest, playerColor).map((x) => x.sq));
      const saved = beforeHanging.filter((x) => !afterHangingSqs.has(x.sq));
      if (saved.length && !bestMove.captured) {
        const s = saved[0];
        reasonsHe.push(`המהלך מציל ומגן על ה${PIECE_NAMES_HE[s.type] || "כלי"} שלך שהיה מאוים`);
        reasonsEn.push(`This rescues and protects your threatened ${PIECE_NAMES_EN[s.type] || "piece"}`);
      }

      if (bestMove.captured) {
        const capHe = PIECE_NAMES_HE[bestMove.captured] || "כלי";
        const capEn = PIECE_NAMES_EN[bestMove.captured] || "piece";
        if (bestMove.captured === "p" && afterBest.in_check()) {
          reasonsHe.push("המהלך מפרק את ההגנה סביב מלך היריב ופותח התקפה ישירה");
          reasonsEn.push("This shatters the shelter around the opponent's king and opens a direct attack");
        } else {
          reasonsHe.push(`אתה מכה את ה${capHe} של היריב`);
          reasonsEn.push(`You capture your opponent's ${capEn}`);
        }
      }
      if (bestMove.promotion) {
        const promoHe = PIECE_NAMES_HE[bestMove.promotion] || "כלי";
        const promoEn = PIECE_NAMES_EN[bestMove.promotion] || "piece";
        reasonsHe.push(`אתה מכתיר רגלי ל${promoHe}`);
        reasonsEn.push(`You promote your pawn into a ${promoEn}`);
      }
      if (afterBest.in_check()) {
        reasonsHe.push("אתה נותן שח ליריב ומאלץ אותו להגיב");
        reasonsEn.push("You give check and force your opponent to respond");
      }

      const forkTargets = countAttackedValuableTargets(afterBest, playerColor, bestMove.to);
      if (forkTargets.length >= 2) {
        reasonsHe.push("המהלך יוצר איום כפול ותוקף כמה כלים חשובים במקביל");
        reasonsEn.push("This creates a double attack threatening multiple valuable pieces at once");
      }

      // Check net material gained along PV (up to 5 plies)
      if (bestPvUci.length) {
        const sim = new Chess(fen);
        const startDiff = materialScore(sim.board(), playerColor) - materialScore(sim.board(), oppColor);
        for (let i = 0; i < Math.min(bestPvUci.length, 5); i++) {
          if (!applyUci(sim, bestPvUci[i])) break;
        }
        const endDiff = materialScore(sim.board(), playerColor) - materialScore(sim.board(), oppColor);
        if (endDiff - startDiff >= 2) {
          if (!reasonsHe.length) {
            reasonsHe.push("המהלך מתחיל מהלך טקטי שמזכה אותך ביתרון חומרי");
            reasonsEn.push("This starts a tactical sequence that wins material");
          } else {
            reasonsHe.push("בהמשך אתה זוכה ביתרון חומרי ברור");
            reasonsEn.push("In the continuation, you win a clear material advantage");
          }
        }
      }
    }

    if (!reasonsHe.length) {
      reasonsHe.push("המהלך משפר את מיקום הכלים שלך, שולט בעמדה ומקשה על היריב להתארגן");
      reasonsEn.push("This improves your piece activity, controls the position, and restricts your opponent");
    }

    return {
      he: joinSentences(reasonsHe),
      en: joinSentences(reasonsEn)
    };
  }

  global.TrainerExplainer = {
    findHangingPieces,
    countAttackedValuableTargets,
    formatPvSan,
    explainMistake,
    explainBest
  };
})(window);

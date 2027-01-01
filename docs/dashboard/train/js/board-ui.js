/* Original interactive chessboard component with custom inline SVG Staunton glyphs.
 * Intentionally distinct from Chess.com board colors, piece designs, and UI copy.
 * Supports click-to-move, drag-and-drop, mobile touch, orientation flipping,
 * legal move dots, mistake/hint/best-move highlights, and pawn promotion modal.
 */
(function (global) {
  "use strict";

  const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];

  // Clean custom geometric-Staunton SVG piece definitions (shared across white/black fills)
  function pieceSvg(color, type) {
    const isWhite = color === "w";
    const fill = isWhite ? "#f7f3ea" : "#151821";
    const stroke = isWhite ? "#1c202a" : "#d9ceb6";
    const detail = isWhite ? "#1c202a" : "#d4af37";
    const sw = "2.2";

    const bodies = {
      p: `<circle cx="32" cy="18" r="8" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>
          <path d="M24 28h16l3 10h-6l5 12H16l5-12h-6l3-10z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>
          <rect x="14" y="50" width="36" height="6" rx="2.5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`,
      r: `<path d="M16 10h7v6h5v-6h8v6h5v-6h7v12l-5 4v18l5 5v7H16v-7l5-5V26l-5-4V10z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>
          <line x1="21" y1="26" x2="43" y2="26" stroke="${detail}" stroke-width="1.8"/>
          <line x1="18" y1="49" x2="46" y2="49" stroke="${detail}" stroke-width="1.8"/>`,
      n: `<path d="M46 50H17v6h30v-6zM21 49c0-9 5-13 5-20l-9 3-2-7 10-11 2-6 8 4c8 1 13 8 13 18 0 6-2 12-4 19H21z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>
          <circle cx="29" cy="19" r="2.2" fill="${detail}"/>
          <path d="M35 16c5 3 8 8 8 16" fill="none" stroke="${detail}" stroke-width="1.8" stroke-linecap="round"/>`,
      b: `<circle cx="32" cy="10" r="3.5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>
          <path d="M32 14c-8 6-12 13-12 20 0 6 3 10 6 12l-6 4v6h24v-6l-6-4c3-2 6-6 6-12 0-7-4-14-12-20z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>
          <path d="M27 27l10 10M35 27L25 37" stroke="${detail}" stroke-width="2" stroke-linecap="round"/>`,
      q: `<circle cx="11" cy="17" r="3.4" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>
          <circle cx="22" cy="12" r="3.4" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>
          <circle cx="32" cy="9" r="3.6" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>
          <circle cx="42" cy="12" r="3.4" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>
          <circle cx="53" cy="17" r="3.4" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>
          <path d="M12 21l9 13 4-18 7 15 7-15 4 18 9-13-6 27H18L12 21z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>
          <rect x="16" y="48" width="32" height="7" rx="2.5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`,
      k: `<rect x="30" y="5" width="4" height="12" rx="1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
          <rect x="25" y="9" width="14" height="4" rx="1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
          <path d="M18 32c0-7 5-12 14-12s14 5 14 12c0 5-3 9-5 12l2 6H21l2-6c-2-3-5-7-5-12z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>
          <rect x="16" y="50" width="32" height="6" rx="2.5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>
          <path d="M24 34h16" stroke="${detail}" stroke-width="2" stroke-linecap="round"/>`
    };
    return `<svg class="piece-svg" viewBox="0 0 64 64" aria-hidden="true">${bodies[type] || ""}</svg>`;
  }

  class ChessBoardUI {
    constructor(containerEl, opts) {
      this.container = containerEl;
      this.onMove = (opts && opts.onMove) || function () {};
      this.onPromoteRequest = (opts && opts.onPromoteRequest) || null;
      this.orientation = "w";
      this.chess = null;
      this.interactive = true;
      this.selectedSq = null;
      this.legalTargets = [];
      this.highlights = {}; // sq -> className (hl-best, hl-mistake, hl-hint, hl-last)
      this.dragSource = null;
      this.renderEmpty();
    }

    renderEmpty() {
      this.container.innerHTML = `<div class="chess-board"></div>`;
      const board = this.container.firstElementChild;
      for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
          const sq = document.createElement("div");
          sq.className = "sq " + ((r + f) % 2 === 0 ? "light" : "dark");
          board.appendChild(sq);
        }
      }
    }

    setPosition(fen, orientation, highlights) {
      this.chess = new Chess(fen);
      this.orientation = orientation === "b" ? "b" : "w";
      this.selectedSq = null;
      this.legalTargets = [];
      this.highlights = Object.assign({}, highlights || {});
      this.render();
    }

    setHighlights(highlights) {
      this.highlights = Object.assign({}, highlights || {});
      this.render();
    }

    setInteractive(flag) {
      this.interactive = Boolean(flag);
      if (!this.interactive) {
        this.selectedSq = null;
        this.legalTargets = [];
      }
      this.render();
    }

    _sqColor(fileIdx, rankNum) {
      return (fileIdx + rankNum) % 2 === 0 ? "dark" : "light";
    }

    _attemptMove(fromSq, toSq) {
      if (!this.chess || !this.interactive) return;
      const piece = this.chess.get(fromSq);
      if (!piece || piece.color !== this.chess.turn()) return;

      const legal = this.chess.moves({ square: fromSq, verbose: true });
      const matching = legal.filter((m) => m.to === toSq);
      if (!matching.length) return;

      const isPromo = matching.some((m) => m.flags.includes("p") || m.promotion);
      if (isPromo && this.onPromoteRequest) {
        this.onPromoteRequest(piece.color, (promoPiece) => {
          this.onMove(fromSq, toSq, promoPiece || "q");
        });
        return;
      }
      this.onMove(fromSq, toSq, isPromo ? "q" : undefined);
    }

    _handleSquareClick(sqName) {
      if (!this.chess || !this.interactive) return;
      const piece = this.chess.get(sqName);

      if (this.selectedSq) {
        if (this.selectedSq === sqName) {
          this.selectedSq = null;
          this.legalTargets = [];
          this.render();
          return;
        }
        const isLegalTarget = this.legalTargets.some((m) => m.to === sqName);
        if (isLegalTarget) {
          const from = this.selectedSq;
          this.selectedSq = null;
          this.legalTargets = [];
          this._attemptMove(from, sqName);
          return;
        }
      }

      if (piece && piece.color === this.chess.turn()) {
        this.selectedSq = sqName;
        this.legalTargets = this.chess.moves({ square: sqName, verbose: true });
      } else {
        this.selectedSq = null;
        this.legalTargets = [];
      }
      this.render();
    }

    render() {
      if (!this.chess) {
        this.renderEmpty();
        return;
      }
      const boardEl = document.createElement("div");
      boardEl.className = "chess-board";

      const ranks = this.orientation === "w" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
      const files = this.orientation === "w" ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

      const legalMap = {};
      for (const m of this.legalTargets) legalMap[m.to] = m;

      for (let ri = 0; ri < 8; ri++) {
        for (let fi = 0; fi < 8; fi++) {
          const rankNum = ranks[ri];
          const fileIdx = files[fi];
          const sqName = `${FILES[fileIdx]}${rankNum}`;
          const sqEl = document.createElement("div");
          sqEl.className = `sq ${this._sqColor(fileIdx, rankNum)}`;
          sqEl.dataset.square = sqName;

          if (this.highlights[sqName]) {
            sqEl.classList.add(this.highlights[sqName]);
          }
          if (this.selectedSq === sqName) {
            sqEl.classList.add("hl-select");
          }
          const legalMatch = legalMap[sqName];
          if (legalMatch) {
            sqEl.classList.add(legalMatch.captured ? "legal-cap" : "legal-dot");
          }

          if (fi === 0) {
            const rl = document.createElement("span");
            rl.className = "coord-rank";
            rl.textContent = String(rankNum);
            sqEl.appendChild(rl);
          }
          if (ri === 7) {
            const fl = document.createElement("span");
            fl.className = "coord-file";
            fl.textContent = FILES[fileIdx];
            sqEl.appendChild(fl);
          }

          const piece = this.chess.get(sqName);
          if (piece) {
            const wrapper = document.createElement("div");
            wrapper.style.width = "100%";
            wrapper.style.height = "100%";
            wrapper.style.display = "flex";
            wrapper.style.alignItems = "center";
            wrapper.style.justifyContent = "center";
            wrapper.innerHTML = pieceSvg(piece.color, piece.type);
            if (this.interactive && piece.color === this.chess.turn()) {
              wrapper.draggable = true;
              wrapper.addEventListener("dragstart", (evt) => {
                this.dragSource = sqName;
                this.selectedSq = sqName;
                this.legalTargets = this.chess.moves({ square: sqName, verbose: true });
                if (evt.dataTransfer) {
                  evt.dataTransfer.setData("text/plain", sqName);
                  evt.dataTransfer.effectAllowed = "move";
                }
              });
            }
            sqEl.appendChild(wrapper);
          }

          sqEl.addEventListener("dragover", (evt) => {
            if (this.interactive) evt.preventDefault();
          });
          sqEl.addEventListener("drop", (evt) => {
            evt.preventDefault();
            const from = this.dragSource || (evt.dataTransfer && evt.dataTransfer.getData("text/plain"));
            this.dragSource = null;
            if (from && from !== sqName) {
              this.selectedSq = null;
              this.legalTargets = [];
              this._attemptMove(from, sqName);
            }
          });
          sqEl.addEventListener("click", () => this._handleSquareClick(sqName));

          boardEl.appendChild(sqEl);
        }
      }

      this.container.innerHTML = "";
      this.container.appendChild(boardEl);
    }
  }

  global.ChessBoardUI = ChessBoardUI;
  global.TrainerPieceSvg = pieceSvg;
})(window);

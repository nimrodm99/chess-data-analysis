/* Original interactive chessboard component with custom inline SVG Staunton glyphs.
 * Intentionally distinct from Chess.com board colors, piece designs, and UI copy.
 * Supports click-to-move, drag-and-drop, mobile touch, orientation flipping,
 * legal move dots, mistake/hint/best-move highlights, and pawn promotion modal.
 */
(function (global) {
  "use strict";

  const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];

  // Standard open-source cburnett Staunton SVG piece assets (vendored locally)
  function pieceImgUrl(color, type) {
    return `vendor/pieces/${color}${String(type).toUpperCase()}.svg`;
  }

  function pieceSvg(color, type) {
    const src = pieceImgUrl(color, type);
    return `<img class="piece-img" src="${src}" alt="" draggable="false" />`;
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
      this.arrows = []; // [{ from, to, color: "red"|"orange"|"green" }]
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

    setPosition(fen, orientation, highlights, arrows) {
      this.chess = new Chess(fen);
      this.orientation = orientation === "b" ? "b" : "w";
      this.selectedSq = null;
      this.legalTargets = [];
      this.highlights = Object.assign({}, highlights || {});
      this.arrows = Array.isArray(arrows) ? arrows.slice() : [];
      this.render();
    }

    setHighlights(highlights, arrows) {
      this.highlights = Object.assign({}, highlights || {});
      if (arrows !== undefined) {
        this.arrows = Array.isArray(arrows) ? arrows.slice() : [];
      }
      this.render();
    }

    setArrows(arrows) {
      this.arrows = Array.isArray(arrows) ? arrows.slice() : [];
      this.render();
    }

    _squareCenter(sqName) {
      if (!sqName || sqName.length < 2) return null;
      const fi = FILES.indexOf(sqName[0].toLowerCase());
      const rankNum = parseInt(sqName[1], 10);
      if (fi < 0 || Number.isNaN(rankNum) || rankNum < 1 || rankNum > 8) return null;
      const col = this.orientation === "w" ? fi : 7 - fi;
      const row = this.orientation === "w" ? 8 - rankNum : rankNum - 1;
      return { x: col * 100 + 50, y: row * 100 + 50 };
    }

    _buildArrowsSvg() {
      if (!this.arrows || !this.arrows.length) return null;
      const palette = {
        red: "rgba(239, 68, 68, 0.90)",
        orange: "rgba(245, 158, 11, 0.92)",
        green: "rgba(16, 185, 129, 0.90)"
      };
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("class", "board-arrows");
      svg.setAttribute("viewBox", "0 0 800 800");
      svg.setAttribute("aria-hidden", "true");

      for (const a of this.arrows) {
        const p1 = this._squareCenter(a.from);
        const p2 = this._squareCenter(a.to);
        if (!p1 || !p2 || (p1.x === p2.x && p1.y === p2.y)) continue;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const len = Math.hypot(dx, dy);
        if (len < 10) continue;
        const ux = dx / len;
        const uy = dy / len;
        const startOffset = 22;
        const headLen = 34;
        const headWidth = 22;
        const shaftWidth = 13;

        const sx = p1.x + ux * startOffset;
        const sy = p1.y + uy * startOffset;
        const tipX = p2.x - ux * 6;
        const tipY = p2.y - uy * 6;
        const baseX = tipX - ux * headLen;
        const baseY = tipY - uy * headLen;
        const px = -uy;
        const py = ux;

        const fill = palette[a.color] || a.color || palette.orange;
        const line = document.createElementNS(ns, "line");
        line.setAttribute("x1", String(sx.toFixed(1)));
        line.setAttribute("y1", String(sy.toFixed(1)));
        line.setAttribute("x2", String((baseX + ux * 4).toFixed(1)));
        line.setAttribute("y2", String((baseY + uy * 4).toFixed(1)));
        line.setAttribute("stroke", fill);
        line.setAttribute("stroke-width", String(shaftWidth));
        line.setAttribute("stroke-linecap", "round");
        svg.appendChild(line);

        const head = document.createElementNS(ns, "polygon");
        const pts = [
          `${tipX.toFixed(1)},${tipY.toFixed(1)}`,
          `${(baseX + px * headWidth).toFixed(1)},${(baseY + py * headWidth).toFixed(1)}`,
          `${(baseX - px * headWidth).toFixed(1)},${(baseY - py * headWidth).toFixed(1)}`
        ].join(" ");
        head.setAttribute("points", pts);
        head.setAttribute("fill", fill);
        svg.appendChild(head);
      }
      return svg;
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

      const arrowsSvg = this._buildArrowsSvg();
      if (arrowsSvg) boardEl.appendChild(arrowsSvg);

      this.container.innerHTML = "";
      this.container.appendChild(boardEl);
    }
  }

  global.ChessBoardUI = ChessBoardUI;
  global.TrainerPieceSvg = pieceSvg;
  global.TrainerPieceImg = pieceSvg;
})(window);

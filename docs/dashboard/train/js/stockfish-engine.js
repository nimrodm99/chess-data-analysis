/* Browser Stockfish UCI wrapper running inside a same-origin Web Worker.
 * Automatically prefers vendor/stockfish.wasm.js (fast WebAssembly) and falls
 * back to vendor/stockfish.js (pure JS) if WASM fails to initialize.
 * Works on GitHub Pages without COOP/COEP headers (single-threaded worker).
 */
(function (global) {
  "use strict";

  const MATE_CP = 10000;

  class StockfishEngine {
    constructor(opts) {
      this.wasmWorkerPath = (opts && opts.wasmWorkerPath) || "vendor/stockfish.wasm.js";
      this.jsWorkerPath = (opts && opts.jsWorkerPath) || "vendor/stockfish.js";
      this.worker = null;
      this.mode = "none";
      this.ready = false;
      this._queue = Promise.resolve();
      this._activeHandler = null;
    }

    async init() {
      if (this.ready && this.worker) return this.mode;
      try {
        await this._spawnAndHandshake(this.wasmWorkerPath, "wasm");
        return this.mode;
      } catch (_wasmErr) {
        this.terminate();
        await this._spawnAndHandshake(this.jsWorkerPath, "js-fallback");
        return this.mode;
      }
    }

    _spawnAndHandshake(scriptUrl, modeLabel) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error(`Stockfish (${modeLabel}) handshake timed out.`));
          }
        }, 12000);

        let worker;
        try {
          worker = new Worker(scriptUrl);
        } catch (err) {
          clearTimeout(timer);
          reject(err);
          return;
        }

        this.worker = worker;
        this.mode = modeLabel;

        worker.onmessage = (evt) => {
          const line = String((evt && evt.data) || "").trim();
          if (this._activeHandler) {
            this._activeHandler(line);
          }
          if (!settled && line === "uciok") {
            worker.postMessage("setoption name Hash value 16");
            worker.postMessage("isready");
          } else if (!settled && line === "readyok") {
            settled = true;
            this.ready = true;
            clearTimeout(timer);
            resolve(modeLabel);
          }
        };

        worker.onerror = (err) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(err);
          }
        };

        worker.postMessage("uci");
      });
    }

    _parseInfoLine(line) {
      if (!line.startsWith("info ") || line.indexOf(" score ") === -1 || line.indexOf(" pv ") === -1) {
        return null;
      }
      const mpMatch = line.match(/\bmultipv\s+(\d+)/);
      const depthMatch = line.match(/\bdepth\s+(\d+)/);
      const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
      const pvMatch = line.match(/\bpv\s+([a-h1-8qrbn\s]+)/);
      if (!scoreMatch || !pvMatch) return null;

      const pvMoves = pvMatch[1].trim().split(/\s+/);
      if (!pvMoves[0]) return null;

      const isMate = scoreMatch[1] === "mate";
      const rawVal = parseInt(scoreMatch[2], 10);
      let evalCp;
      let mate = null;
      if (isMate) {
        mate = rawVal;
        evalCp = rawVal > 0 ? MATE_CP - Math.min(Math.abs(rawVal), 50) : -MATE_CP + Math.min(Math.abs(rawVal), 50);
      } else {
        evalCp = rawVal;
      }

      return {
        multipv: mpMatch ? parseInt(mpMatch[1], 10) : 1,
        depth: depthMatch ? parseInt(depthMatch[1], 10) : 0,
        evalCp,
        mate,
        bestMoveUci: pvMoves[0],
        pv: pvMoves
      };
    }

    analyzePosition(fen, opts) {
      const multiPV = Math.max(1, Number((opts && opts.multiPV) || 1));
      const depth = Number((opts && opts.depth) || 10);
      const movetime = Number((opts && opts.movetime) || 140);

      const task = async () => {
        if (!this.ready || !this.worker) await this.init();
        return new Promise((resolve) => {
          const linesByPv = {};
          const maxDepthByPv = {};
          let finished = false;

          const finish = () => {
            if (finished) return;
            finished = true;
            this._activeHandler = null;
            clearTimeout(safetyTimer);
            const results = Object.keys(linesByPv)
              .map((k) => linesByPv[k])
              .sort((a, b) => a.multipv - b.multipv);
            resolve(results);
          };

          const safetyTimer = setTimeout(() => {
            try { this.worker.postMessage("stop"); } catch (_e) {}
            finish();
          }, Math.max(movetime + 2500, 3500));

          this._activeHandler = (line) => {
            if (line.startsWith("bestmove")) {
              finish();
              return;
            }
            const parsed = this._parseInfoLine(line);
            if (!parsed) return;
            const prevDepth = maxDepthByPv[parsed.multipv] || 0;
            if (parsed.depth >= prevDepth) {
              maxDepthByPv[parsed.multipv] = parsed.depth;
              linesByPv[parsed.multipv] = parsed;
            }
          };

          this.worker.postMessage(`setoption name MultiPV value ${multiPV}`);
          this.worker.postMessage(`position fen ${fen}`);
          this.worker.postMessage(`go depth ${depth} movetime ${movetime}`);
        });
      };

      const next = this._queue.then(task, task);
      this._queue = next.catch(() => {});
      return next;
    }

    stop() {
      if (this.worker) {
        try { this.worker.postMessage("stop"); } catch (_e) {}
      }
    }

    terminate() {
      if (this.worker) {
        try { this.worker.terminate(); } catch (_e) {}
      }
      this.worker = null;
      this.ready = false;
      this._activeHandler = null;
    }
  }

  global.StockfishEngine = StockfishEngine;
})(window);

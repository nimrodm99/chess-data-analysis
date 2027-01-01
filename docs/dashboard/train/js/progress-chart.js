/* Dual Progress Graph (ECharts 5):
 * Shared time axis with two independent Y-axes:
 *   Left Y-axis:  Chess.com Rating (Elo) over time
 *   Right Y-axis: Cumulative Puzzles Solved over time
 * Both lines can be toggled independently. Copy explicitly avoids claiming causation.
 */
(function (global) {
  "use strict";

  class DualProgressChart {
    constructor(containerEl) {
      this.container = containerEl;
      this.chart = null;
      this.showRating = true;
      this.showPuzzles = true;
      this.timeClass = "rapid";
      this.lang = "en";
      window.addEventListener("resize", () => this.resize());
      window.addEventListener("orientationchange", () => setTimeout(() => this.resize(), 180));
    }

    _cssVar(name) {
      return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    }

    resize() {
      if (this.chart) this.chart.resize();
    }

    _pickRating(ratingsObj, tcPref) {
      if (!ratingsObj) return null;
      if (tcPref !== "any" && ratingsObj[tcPref]) return Number(ratingsObj[tcPref]);
      if (ratingsObj.rapid) return Number(ratingsObj.rapid);
      if (ratingsObj.blitz) return Number(ratingsObj.blitz);
      if (ratingsObj.bullet) return Number(ratingsObj.bullet);
      return null;
    }

    render(state, lang) {
      if (!global.echarts || !this.container) return;
      if (lang) this.lang = lang;
      if (!this.chart) this.chart = global.echarts.init(this.container);
      const dict = (global.TRAINER_I18N && global.TRAINER_I18N[this.lang]) || (global.TRAINER_I18N && global.TRAINER_I18N.en) || {};
      const ratingAxisLbl = dict.chartAxisRating || "Rating (Elo)";
      const puzzlesAxisLbl = dict.chartAxisPuzzles || "Puzzles Solved";
      const ratingSeriesName = (dict.chartSeriesRating || "Chess.com Rating ({tc})").replace("{tc}", this.timeClass.toUpperCase());
      const puzzlesSeriesName = dict.chartSeriesPuzzles || "Cumulative Puzzles Solved";
      const noDataLbl = dict.chartNoData || "No data yet";

      const snaps = (state && state.dailySnapshots) || {};
      const dates = Object.keys(snaps).sort();

      const ratingSeries = [];
      const puzzlesSeries = [];
      let lastRating = null;
      let lastCum = 0;

      for (const d of dates) {
        const s = snaps[d];
        const r = this._pickRating(s.ratings, this.timeClass);
        if (r !== null && r > 0) lastRating = r;
        ratingSeries.push(r !== null ? r : lastRating);

        const cum = Number(s.cumulativeSolved || 0);
        if (cum > lastCum) lastCum = cum;
        puzzlesSeries.push(lastCum);
      }

      const gold = this._cssVar("--accent") || "#d4af37";
      const good = this._cssVar("--good") || "#34d399";
      const axis = this._cssVar("--chart-axis") || "#989ca8";
      const grid = this._cssVar("--chart-grid") || "rgba(255,255,255,0.08)";
      const text = this._cssVar("--text") || "#f5f2ea";
      const surf = this._cssVar("--surface") || "#13151b";

      const series = [];
      if (this.showRating) {
        series.push({
          name: ratingSeriesName,
          type: "line",
          yAxisIndex: 0,
          smooth: true,
          connectNulls: true,
          symbolSize: 6,
          data: ratingSeries,
          lineStyle: { color: gold, width: 2.6 },
          itemStyle: { color: gold }
        });
      }
      if (this.showPuzzles) {
        series.push({
          name: puzzlesSeriesName,
          type: "line",
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 6,
          data: puzzlesSeries,
          lineStyle: { color: good, width: 2.4, type: "solid" },
          itemStyle: { color: good },
          areaStyle: { color: "rgba(52, 211, 153, 0.08)" }
        });
      }

      this.chart.setOption(
        {
          backgroundColor: "transparent",
          tooltip: {
            trigger: "axis",
            confine: true,
            backgroundColor: surf,
            borderColor: gold,
            borderWidth: 1,
            textStyle: { color: text, fontSize: 12 }
          },
          legend: {
            top: 0,
            textStyle: { color: axis, fontSize: 11 }
          },
          grid: { top: 42, right: 54, bottom: 36, left: 54 },
          xAxis: {
            type: "category",
            data: dates.length ? dates : [noDataLbl],
            axisLabel: { color: axis, fontSize: 11 },
            axisLine: { lineStyle: { color: grid } }
          },
          yAxis: [
            {
              type: "value",
              name: ratingAxisLbl,
              scale: true,
              nameTextStyle: { color: gold, fontSize: 11, fontWeight: "bold" },
              axisLabel: { color: gold, fontSize: 11 },
              splitLine: { lineStyle: { color: grid } }
            },
            {
              type: "value",
              name: puzzlesAxisLbl,
              min: 0,
              minInterval: 1,
              nameTextStyle: { color: good, fontSize: 11, fontWeight: "bold" },
              axisLabel: { color: good, fontSize: 11 },
              splitLine: { show: false }
            }
          ],
          series
        },
        true
      );
    }
  }

  global.DualProgressChart = DualProgressChart;
})(window);

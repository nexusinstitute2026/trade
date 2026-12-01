import {
  evaluateRiseFallFromCandles,
  findHistoricalRiseFallMatches,
  MARKET_MAP,
  MarketStore,
  analyzeRiseFallMarketsFromSnapshots,
  resolveCandlePlan,
} from "@profithub/shared";

describe("RiseFallAnalyzer", () => {
  test("Detects RISE signal on healthy uptrend ticks (10t) without RSI trap", () => {
    const store = new MarketStore(300, 30);
    const prices: number[] = [];
    const times: number[] = [];
    // Moderate uptrend with pullbacks so RSI stays <= 64 (healthy headroom)
    for (let i = 0; i < 80; i++) {
      const wave = i % 3 === 0 ? -0.18 : 0.14;
      const prev = prices[i - 1] ?? 100;
      prices.push(Number((prev + wave).toFixed(2)));
      times.push(1700000000 + i * 2);
    }
    const snap = store.ingestHistory("R_100", prices, times, 2)!;
    const signals = analyzeRiseFallMarketsFromSnapshots([snap]);

    expect(signals).toHaveLength(1);
    expect(signals[0].symbol).toBe("R_100");
    expect(signals[0].direction).toBe("RISE");
    expect(signals[0].contractType).toBe("CALL");
    expect(signals[0].confidence).toBeLessThanOrEqual(90);
    expect(signals[0].signalStrength10).toBeGreaterThanOrEqual(6);
  });

  test("Flags RSI Overbought (>65) trap on parabolic RISE run and caps score <= 68", () => {
    const meta = MARKET_MAP["JD50"];
    const candles = Array.from({ length: 70 }, (_, i) => {
      const close = 100 + i * 1.5; // monotonic rally => RSI > 70
      return {
        epoch: 1700000000 + i * 300,
        open: close - 0.5,
        high: close + 0.2,
        low: close - 0.6,
        close,
      };
    });

    const sig = evaluateRiseFallFromCandles(meta, candles, "5m");
    expect(sig.rsi).toBeGreaterThan(65);
    expect(sig.rsiTrapWarning).toBe(true);
    expect(sig.confidence).toBeLessThanOrEqual(68);
    expect(sig.strength).not.toBe("STRONG_SIGNAL");
    expect(sig.warningsEn.some((w) => w.includes("Overbought"))).toBe(true);
  });

  test("MTF Conflict downgrades signal and prevents STRONG_SIGNAL", () => {
    const meta = MARKET_MAP["R_75"];
    const candles = [] as Array<{
      epoch: number;
      open: number;
      high: number;
      low: number;
      close: number;
    }>;
    let cur = 100;
    for (let i = 0; i < 70; i++) {
      cur = Number((cur + (i % 3 === 0 ? -0.18 : 0.14)).toFixed(2));
      candles.push({
        epoch: 1700000000 + i * 300,
        open: cur - 0.1,
        high: cur + 0.2,
        low: cur - 0.2,
        close: cur,
      });
    }

    const sig = evaluateRiseFallFromCandles(meta, candles, "5m", undefined, {
      htfLabelEn: "15m HTF",
      htfLabelSi: "මි.15 HTF",
      htfEmaAlignment: "BEARISH",
      htfAboveEma50: false,
    });
    expect(sig.mtfConfirmed).toBe(false);
    expect(sig.strength).not.toBe("STRONG_SIGNAL");
    expect(sig.warningsEn.some((w) => w.includes("MTF Conflict"))).toBe(true);
  });

  test("resolveCandlePlan handles manual ticks, minutes, and hours", () => {
    expect(resolveCandlePlan(25, "t")).toMatchObject({
      granularitySec: 0,
      lookaheadSteps: 25,
    });
    expect(resolveCandlePlan(20, "m")).toMatchObject({
      granularitySec: 300,
      lookaheadSteps: 4,
    });
    expect(resolveCandlePlan(3, "h")).toMatchObject({
      granularitySec: 3600,
      lookaheadSteps: 3,
    });
  });

  test("findHistoricalRiseFallMatches counts matching past uptrend setups and wins", () => {
    const meta = MARKET_MAP["R_100"];
    const series: Array<{ epoch: number; close: number }> = [];
    let cur = 200;
    for (let i = 0; i < 180; i++) {
      cur = Number((cur + (i % 3 === 0 ? -0.18 : 0.14)).toFixed(2));
      series.push({
        epoch: 1700000000 + i * 60,
        close: cur,
      });
    }
    const target = evaluateRiseFallFromCandles(
      meta,
      series.map((s) => ({
        epoch: s.epoch,
        open: s.close,
        high: s.close,
        low: s.close,
        close: s.close,
      })),
      "5m"
    );
    const stats = findHistoricalRiseFallMatches({
      targetSignal: target,
      meta,
      series,
      lookaheadSteps: 5,
      durationLabel: "5 Minutes",
    });

    expect(stats.matchedOccurrences).toBeGreaterThan(0);
    expect(stats.winRatePct).toBeGreaterThan(50);
  });
});

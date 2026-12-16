import {
  confidenceFromIndicatorScore,
  evaluateRiseFallFromCandles,
  evaluateRiseFallFromPrice,
  findHistoricalRiseFallMatches,
  MARKET_MAP,
  MarketStore,
  analyzeRiseFallMarketsFromSnapshots,
  rankRiseFallSignals,
  resolveCandlePlan,
  type PriceState,
} from "@profithub/shared";

function makePriceState(overrides: Partial<PriceState>): PriceState {
  return {
    symbol: "R_100",
    lastPrice: 110,
    tickCount: 200,
    ema9: 108,
    ema21: 105,
    ema50: 100,
    emaAlignment: "BULLISH",
    macd: 1,
    macdSignal: 0.5,
    macdHistogram: 0.5,
    macdSlope: "UP",
    adx: 30,
    rsi: 55,
    bbUpper: 115,
    bbMiddle: 110,
    bbLower: 105,
    bbPosition: "INSIDE",
    bbWidth: 0.005,
    returnStdDev: 0.001,
    spikeCount60: 0,
    lrAngle: 5,
    regime: "STRONG_UPTREND",
    recentPrices: [100, 105, 110],
    recentUpperBand: [115, 115, 115],
    recentMiddleBand: [110, 110, 110],
    recentLowerBand: [105, 105, 105],
    ...overrides,
  };
}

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
    expect(signals[0].confidence).toBeLessThanOrEqual(60);
    expect(signals[0].indicatorScore).toBeLessThanOrEqual(90);
    expect(signals[0].signalStrength10).toBeGreaterThanOrEqual(6);
  });

  test("Flags RSI Overbought (>65) trap on parabolic RISE run and caps indicator score <= 68", () => {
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
    expect(sig.indicatorScore).toBeLessThanOrEqual(68);
    expect(sig.confidence).toBeLessThanOrEqual(55);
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

  test("confidenceFromIndicatorScore shrinks toward 50 and caps at 60", () => {
    expect(confidenceFromIndicatorScore(90)).toBe(60);
    expect(confidenceFromIndicatorScore(82)).toBe(58);
    expect(confidenceFromIndicatorScore(76)).toBe(57);
    expect(confidenceFromIndicatorScore(62)).toBe(53);
    expect(confidenceFromIndicatorScore(50)).toBe(50);
    // Monotonic: ranking by confidence matches ranking by raw score.
    let prev = -Infinity;
    for (let score = 10; score <= 90; score += 5) {
      const conf = confidenceFromIndicatorScore(score);
      expect(conf).toBeGreaterThanOrEqual(prev);
      expect(conf).toBeLessThanOrEqual(60);
      prev = conf;
    }
  });

  test("max-strength RISE signal shows capped confidence, ADX/MTF reasons only for RISE", () => {
    const sig = evaluateRiseFallFromPrice(
      MARKET_MAP["R_100"],
      makePriceState({}),
      "10t",
      undefined,
      {
        htfLabelEn: "15m HTF",
        htfLabelSi: "මි.15 HTF",
        htfEmaAlignment: "BULLISH",
        htfAboveEma50: true,
      }
    );
    expect(sig.direction).toBe("RISE");
    expect(sig.indicatorScore).toBe(90);
    expect(sig.confidence).toBe(60);
    expect(sig.strength).toBe("STRONG_SIGNAL");
    const adxReasons = sig.reasonsEn.filter((r) => r.startsWith("ADX"));
    expect(adxReasons).toHaveLength(1);
    expect(
      sig.reasonsEn.some((r) => r.includes("EMA50 supports RISE"))
    ).toBe(true);
    expect(
      sig.reasonsEn.some((r) => r.includes("EMA50 supports FALL"))
    ).toBe(false);
  });

  test("max-strength FALL signal shows capped confidence, ADX/MTF reasons only for FALL", () => {
    const sig = evaluateRiseFallFromPrice(
      MARKET_MAP["R_100"],
      makePriceState({
        lastPrice: 90,
        ema9: 92,
        ema21: 95,
        ema50: 100,
        emaAlignment: "BEARISH",
        macd: -1,
        macdSignal: -0.5,
        macdHistogram: -0.5,
        macdSlope: "DOWN",
        rsi: 45,
        lrAngle: -5,
        regime: "STRONG_DOWNTREND",
        recentPrices: [100, 95, 90],
      }),
      "10t",
      undefined,
      {
        htfLabelEn: "15m HTF",
        htfLabelSi: "මි.15 HTF",
        htfEmaAlignment: "BEARISH",
        htfAboveEma50: false,
      }
    );
    expect(sig.direction).toBe("FALL");
    expect(sig.indicatorScore).toBe(90);
    expect(sig.confidence).toBe(60);
    const adxReasons = sig.reasonsEn.filter((r) => r.startsWith("ADX"));
    expect(adxReasons).toHaveLength(1);
    expect(
      sig.reasonsEn.some((r) => r.includes("EMA50 supports FALL"))
    ).toBe(true);
    expect(
      sig.reasonsEn.some((r) => r.includes("EMA50 supports RISE"))
    ).toBe(false);
  });

  test("neutral RSI overlap (46-54) gives half credit, not +12 to both sides", () => {
    // Weaker setup so scores stay below the 90 clamp and the RSI
    // contribution is directly visible.
    const base = { adx: 22, lrAngle: 2 };
    const neutral = evaluateRiseFallFromPrice(
      MARKET_MAP["R_100"],
      makePriceState({ ...base, rsi: 50 }),
      "10t"
    );
    const healthy = evaluateRiseFallFromPrice(
      MARKET_MAP["R_100"],
      makePriceState({ ...base, rsi: 60 }),
      "10t"
    );
    expect(neutral.direction).toBe("RISE");
    expect(healthy.direction).toBe("RISE");
    // +6 instead of +12 in the overlap: exactly 6 points lower.
    expect(healthy.indicatorScore - neutral.indicatorScore).toBe(6);
    expect(
      neutral.reasonsEn.some((r) => r.includes("Neutral RSI"))
    ).toBe(true);
  });

  test("ranking puts MTF-conflict signals below confirmed ones", () => {
    const confirmed = evaluateRiseFallFromPrice(
      MARKET_MAP["R_75"],
      makePriceState({ adx: 22, lrAngle: 2, rsi: 60 }),
      "10t",
      undefined,
      {
        htfLabelEn: "15m HTF",
        htfLabelSi: "මි.15 HTF",
        htfEmaAlignment: "BULLISH",
        htfAboveEma50: true,
      }
    );
    const conflict = evaluateRiseFallFromPrice(
      MARKET_MAP["R_100"],
      makePriceState({}),
      "10t",
      undefined,
      {
        htfLabelEn: "15m HTF",
        htfLabelSi: "මි.15 HTF",
        htfEmaAlignment: "BEARISH",
        htfAboveEma50: false,
      }
    );
    expect(confirmed.mtfConfirmed).toBe(true);
    expect(conflict.mtfConfirmed).toBe(false);
    const ranked = rankRiseFallSignals([conflict, confirmed]);
    expect(ranked[0].symbol).toBe("R_75");
  });
});

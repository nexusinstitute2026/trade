import {
  analyzeOverUnderMarketsFromSnapshots,
  backtestOverUnderDigits,
  evaluateAutoTradeEligibility,
  evaluateOver0Checks,
  evaluateUnder9Checks,
  MarketStore,
  OVER_UNDER_MARKETS,
} from "@profithub/shared";

describe("OverUnderAnalyzer (over 0.xml & under 9 .xml)", () => {
  test("OVER_UNDER_MARKETS contains exact 19 supported indices and excludes Boom/Crash/Step/JD100", () => {
    const syms = OVER_UNDER_MARKETS.map((m) => m.symbol);
    expect(syms).toHaveLength(19);
    expect(syms).toEqual(
      expect.arrayContaining([
        "1HZ100V", "1HZ10V", "1HZ15V", "1HZ25V", "1HZ30V", "1HZ50V", "1HZ75V", "1HZ90V",
        "R_10", "R_100", "R_25", "R_50", "R_75",
        "JD10", "JD25", "JD50", "JD75",
        "RDBEAR", "RDBULL",
      ])
    );
    expect(syms).not.toContain("JD100");
    expect(syms).not.toContain("stpRNG");
    expect(syms).not.toContain("BOOM500");
    expect(syms).not.toContain("CRASH500");
  });
  test("evaluateOver0Checks matches both forward (221) and mirror (122) patterns", () => {
    expect(evaluateOver0Checks(2, 2, 1).triggerState).toBe("TRIGGER_READY");
    expect(evaluateOver0Checks(2, 2, 1).checks.matchedPattern).toBe("AAB");
    expect(evaluateOver0Checks(1, 2, 2).triggerState).toBe("TRIGGER_READY");
    expect(evaluateOver0Checks(1, 2, 2).checks.matchedPattern).toBe("BAA");
    expect(evaluateOver0Checks(3, 3, 0).triggerState).toBe("TRIGGER_READY");
    expect(evaluateOver0Checks(0, 3, 3).triggerState).toBe("TRIGGER_READY");
    expect(evaluateOver0Checks(0, 0, 2).triggerState).toBe("TRIGGER_READY");

    // Boundary rejections (not TRIGGER_READY)
    expect(evaluateOver0Checks(4, 4, 1).triggerState).toBe("WATCH");
    expect(evaluateOver0Checks(1, 4, 4).triggerState).toBe("WATCH");
    expect(evaluateOver0Checks(3, 3, 3).checks.d3InRange).toBe(false);
    expect(evaluateOver0Checks(3, 3, 3).triggerState).toBe("ARMED_PAIR");
    expect(evaluateOver0Checks(2, 1, 0).triggerState).toBe("WATCH");

    // Armed next-tick pair: d2<=3 && d2==d3
    expect(evaluateOver0Checks(8, 2, 2).triggerState).toBe("ARMED_PAIR");
    expect(evaluateOver0Checks(null, 3, 3).triggerState).toBe("ARMED_PAIR");
  });

  test("evaluateUnder9Checks matches both forward (889) and mirror (988) patterns", () => {
    expect(evaluateUnder9Checks(8, 8, 9).triggerState).toBe("TRIGGER_READY");
    expect(evaluateUnder9Checks(8, 8, 9).checks.matchedPattern).toBe("AAB");
    expect(evaluateUnder9Checks(9, 8, 8).triggerState).toBe("TRIGGER_READY");
    expect(evaluateUnder9Checks(9, 8, 8).checks.matchedPattern).toBe("BAA");
    expect(evaluateUnder9Checks(7, 7, 8).triggerState).toBe("TRIGGER_READY");
    expect(evaluateUnder9Checks(8, 7, 7).triggerState).toBe("TRIGGER_READY");
    expect(evaluateUnder9Checks(9, 9, 8).triggerState).toBe("TRIGGER_READY");

    // Boundary rejections (not TRIGGER_READY)
    expect(evaluateUnder9Checks(6, 6, 9).triggerState).toBe("WATCH");
    expect(evaluateUnder9Checks(9, 6, 6).triggerState).toBe("WATCH");
    expect(evaluateUnder9Checks(7, 7, 7).checks.d3InRange).toBe(false);
    expect(evaluateUnder9Checks(7, 7, 7).triggerState).toBe("ARMED_PAIR");
    expect(evaluateUnder9Checks(8, 9, 8).triggerState).toBe("WATCH");

    // Armed next-tick pair: d2>=7 && d2==d3
    expect(evaluateUnder9Checks(1, 8, 8).triggerState).toBe("ARMED_PAIR");
    expect(evaluateUnder9Checks(null, 7, 7).triggerState).toBe("ARMED_PAIR");
  });

  test("backtestOverUnderDigits scores exact 5-tick outcomes for OVER_0 and UNDER_9", () => {
    // Index 2: [2,2,1] -> exit at index 7 (5) => OVER_0 WIN
    // Index 10: [3,3,0] -> exit at index 15 (0) => OVER_0 LOSS
    const digitsOver = [5, 2, 2, 1, 4, 6, 7, 5, 3, 3, 0, 4, 5, 6, 7, 0];
    // Wait: let's place [3,3,0] clearly at indices 8,9,10 -> exit index 15 = 0
    const btOver = backtestOverUnderDigits({
      symbol: "R_100",
      digits: digitsOver,
      botId: "OVER_0",
      durationTicks: 5,
    });
    expect(btOver.totalTriggers).toBe(2);
    expect(btOver.wins).toBe(1);
    expect(btOver.losses).toBe(1);
    expect(btOver.winRatePct).toBe(50);
    expect(btOver.baselinePct).toBe(90);
    expect(btOver.edgePct).toBe(-40);

    // Index 2: [8,8,9] -> exit at index 7 (4) => UNDER_9 WIN
    // Index 10: [7,7,8] -> exit at index 15 (9) => UNDER_9 LOSS
    const digitsUnder = [1, 8, 8, 9, 2, 3, 4, 4, 7, 7, 8, 2, 3, 4, 5, 9];
    const btUnder = backtestOverUnderDigits({
      symbol: "R_100",
      digits: digitsUnder,
      botId: "UNDER_9",
      durationTicks: 5,
    });
    expect(btUnder.totalTriggers).toBe(2);
    expect(btUnder.wins).toBe(1);
    expect(btUnder.losses).toBe(1);
    expect(btUnder.winRatePct).toBe(50);
  });

  test("backtestOverUnderDigits filters strictly by windowSeconds (last 10 min)", () => {
    // First trigger at epoch 1000 (old, outside 600s window ending at 2000)
    // Second trigger at epoch 1800 (inside 600s window ending at 2000)
    const digits = [5, 2, 2, 1, 4, 6, 7, 5, 3, 3, 0, 4, 5, 6, 7, 8];
    const epochs = [
      1000, 1002, 1004, 1006, 1008, 1010, 1012, 1014,
      1800, 1802, 1804, 1806, 1808, 1810, 1812, 2000,
    ];
    const bt = backtestOverUnderDigits({
      symbol: "R_100",
      digits,
      epochs,
      botId: "OVER_0",
      durationTicks: 5,
      windowSeconds: 600,
    });
    expect(bt.totalTriggers).toBe(1);
    expect(bt.wins).toBe(1);
    expect(bt.losses).toBe(0);
    expect(bt.winRatePct).toBe(100);
  });

  test("analyzeOverUnderMarketsFromSnapshots favors cold barrier markets and surfaces active triggers", () => {
    const store = new MarketStore(300, 30);

    // Market A: no digit 0, ends with [2, 2, 1] => OVER_0 TRIGGER_READY & cold 0
    const pricesA: number[] = [];
    const timesA: number[] = [];
    for (let i = 0; i < 60; i++) {
      const digit = i === 57 ? 2 : i === 58 ? 2 : i === 59 ? 1 : ((i % 9) + 1); // digits 1..9 only (0% digit 0)
      pricesA.push(Number((100 + digit * 0.01).toFixed(2)));
      timesA.push(1700000000 + i);
    }

    // Market B: no digit 9, steady digits 0..8 (0% digit 9)
    const pricesB: number[] = [];
    const timesB: number[] = [];
    for (let i = 0; i < 60; i++) {
      const digit = i % 9; // digits 0..8 only (0% digit 9)
      pricesB.push(Number((100 + digit * 0.01).toFixed(2)));
      timesB.push(1700000000 + i);
    }

    const snapA = store.ingestHistory("R_100", pricesA, timesA, 2)!;
    const snapB = store.ingestHistory("R_10", pricesB, timesB, 3)!;

    const results = analyzeOverUnderMarketsFromSnapshots([snapB, snapA]);
    expect(results).toHaveLength(2);
    // Active TRIGGER_READY on R_100 must rank first
    expect(results[0].symbol).toBe("R_100");
    expect(results[0].over0.triggerState).toBe("TRIGGER_READY");
    expect(results[0].over0.barrierPct50).toBe(0);
    expect(results[0].over0.suitability).toBe("FAVORABLE");
    expect(results[0].recommendedBot).toBe("OVER_0");
  });

  test("evaluateAutoTradeEligibility enforces 100% win in 10m AND barrier < 10% in last 30t", () => {
    const perfect10m = {
      symbol: "1HZ100V",
      botId: "OVER_0" as const,
      durationTicks: 5,
      samplesAnalyzed: 600,
      totalTriggers: 4,
      wins: 4,
      losses: 0,
      winRatePct: 100,
      baselinePct: 90,
      edgePct: 10,
      recentTriggers: [],
    };

    // 2/30 = 6.7% (< 10%) => ELIGIBLE
    const pass = evaluateAutoTradeEligibility({
      symbol: "1HZ100V",
      botId: "OVER_0",
      backtest10m: perfect10m,
      barrierPct30: 6.7,
    });
    expect(pass.eligible).toBe(true);
    expect(pass.reasonCode).toBe("ELIGIBLE");

    // 3/30 = 10.0% (>= 10%) => BLOCKED when enforceBarrierFilter is ON
    const highBarrier = evaluateAutoTradeEligibility({
      symbol: "1HZ100V",
      botId: "OVER_0",
      backtest10m: perfect10m,
      barrierPct30: 10.0,
      enforceBarrierFilter: true,
    });
    expect(highBarrier.eligible).toBe(false);
    expect(highBarrier.reasonCode).toBe("BARRIER_TOO_HIGH_30T");

    // 3/30 = 10.0% => ELIGIBLE when enforceBarrierFilter toggle is OFF
    const highBarrierAllowed = evaluateAutoTradeEligibility({
      symbol: "1HZ100V",
      botId: "OVER_0",
      backtest10m: perfect10m,
      barrierPct30: 10.0,
      enforceBarrierFilter: false,
    });
    expect(highBarrierAllowed.eligible).toBe(true);
    expect(highBarrierAllowed.reasonCode).toBe("ELIGIBLE");

    // Not 100% win => BLOCKED
    const lossRes = evaluateAutoTradeEligibility({
      symbol: "1HZ100V",
      botId: "OVER_0",
      backtest10m: { ...perfect10m, wins: 3, losses: 1, winRatePct: 75 },
      barrierPct30: 3.3,
    });
    expect(lossRes.eligible).toBe(false);
    expect(lossRes.reasonCode).toBe("NOT_100_PCT_WIN_10M");

    // 0 triggers => BLOCKED
    const zeroRes = evaluateAutoTradeEligibility({
      symbol: "1HZ100V",
      botId: "OVER_0",
      backtest10m: { ...perfect10m, totalTriggers: 0, wins: 0, winRatePct: 0 },
      barrierPct30: 0,
    });
    expect(zeroRes.eligible).toBe(false);
    expect(zeroRes.reasonCode).toBe("NO_TRIGGERS_10M");

    // Optional live XML trigger mode
    const waiting = evaluateAutoTradeEligibility({
      symbol: "1HZ100V",
      botId: "OVER_0",
      backtest10m: perfect10m,
      barrierPct30: 3.3,
      triggerState: "WATCH",
      requireLiveTrigger: true,
    });
    expect(waiting.eligible).toBe(false);
    expect(waiting.reasonCode).toBe("WAITING_FOR_XML_TRIGGER");
  });
});

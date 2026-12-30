import fs from "node:fs";
import path from "node:path";
import {
  buildSavedTradingRule,
  createEmptyTrainingState,
  discoverRulesFromTicks,
  getPresetSavedRules,
  parseTradingRule,
  trainModelFromEvidence,
  type TradeFeedbackRecord,
} from "@profithub/shared";

const repoRoot = path.resolve(__dirname, "../..");

describe("Inbuilt AI Rule Trainer & Walk-Forward Discovery Engine", () => {
  test("database.rules.json keeps root locked and defines training RTDB nodes", () => {
    const rules = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "database.rules.json"), "utf-8")
    ) as {
      rules: Record<string, unknown>;
    };
    expect(rules.rules[".read"]).toBe(false);
    expect(rules.rules[".write"]).toBe(false);
    expect(rules.rules.ou_rules).toBeDefined();
    expect(rules.rules.ou_training_state).toBeDefined();
    expect(rules.rules.ou_training_runs).toBeDefined();
    expect(rules.rules.ou_trade_feedback).toBeDefined();
  });

  test("trainModelFromEvidence learns from saved rules + live trade feedback with bounded weights", () => {
    const preset = getPresetSavedRules();
    const initial = createEmptyTrainingState("2026-12-30T00:00:00.000Z");

    const positiveRule = buildSavedTradingRule({
      parsed: parseTradingRule({
        market: "JD10",
        contract: "Over3",
        ruleText: "d[-1]=2 & d[-2]=4",
        metrics: {
          days1to60Trades: 1200,
          days1to60WinPct: 72,
          days61to90Trades: 600,
          days61to90WinPct: 71,
          days61to90PnlUsd: 40,
        },
      }),
    });

    const feedback: TradeFeedbackRecord[] = Array.from({ length: 12 }, (_, i) => ({
      id: `fb_${i}`,
      symbol: "JD10",
      contract: "Over3",
      contractType: "DIGITOVER",
      barrier: 3,
      won: true,
      profit: 0.64,
      timestamp: 1700000000000 + i * 1000,
      ruleId: positiveRule.id,
    }));

    const trained = trainModelFromEvidence({
      currentState: initial,
      savedRules: [...preset.slice(0, 20), positiveRule],
      feedback,
      ticksAnalyzedAdded: 4000,
      nowIso: "2026-12-30T01:00:00.000Z",
    });

    expect(trained.generation).toBe(1);
    expect(trained.totalTicksAnalyzed).toBe(4000);
    expect(trained.totalFeedbackTrades).toBe(12);
    expect(trained.totalSavedRulesLearned).toBeGreaterThanOrEqual(21);
    expect(trained.insightsEn.length).toBeGreaterThan(0);
    expect(trained.insightsSi.length).toBeGreaterThan(0);

    for (const bucket of [
      ...Object.values(trained.clauseStats),
      ...Object.values(trained.contractStats),
      ...Object.values(trained.marketStats),
    ]) {
      expect(Number.isFinite(bucket.weight)).toBe(true);
      expect(bucket.weight).toBeGreaterThanOrEqual(0.4);
      expect(bucket.weight).toBeLessThanOrEqual(1.8);
      expect(Number.isFinite(bucket.edgePct)).toBe(true);
    }

    // Repeated wins on JD10 Over3 should push its affinity weight above 1.0
    expect(trained.marketStats.JD10.weight).toBeGreaterThan(1.0);
    expect(trained.contractStats.Over3.weight).toBeGreaterThan(1.0);
  });

  test("discoverRulesFromTicks finds valid walk-forward rules matching planted pattern and respects deduplication", () => {
    // Construct a deterministic 1,800-tick stream with a planted strong signal:
    // Whenever d[-1]=2 and d[-2]=4, next tick (d0) is 8 (wins Over0/Over1/Over2/Over3!).
    const digits: number[] = [];
    const epochs: number[] = [];
    const baseEpoch = 1767000000;
    let seed = 42;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % 10;
    };

    for (let i = 0; i < 1800; i++) {
      if (i >= 2 && digits[i - 1] === 2 && digits[i - 2] === 4) {
        digits.push(8);
      } else if (i % 17 === 0) {
        digits.push(4);
      } else if (i >= 1 && digits[i - 1] === 4 && i % 2 === 1) {
        digits.push(2);
      } else {
        digits.push(nextRand());
      }
      epochs.push(baseEpoch + i);
    }

    const res = discoverRulesFromTicks({
      symbol: "1HZ25V",
      digits,
      epochs,
      contracts: ["Over3", "Over2"],
      durationTicks: 1,
      minTrainTrades: 10,
      minValTrades: 5,
      maxResultsPerMarket: 5,
    });

    expect(res.candidatesTested).toBeGreaterThan(0);
    expect(res.discoveries.length).toBeGreaterThan(0);

    for (const d of res.discoveries) {
      expect(d.rule.valid).toBe(true);
      expect(d.rule.source).toBe("ai_auto_trained");
      expect(d.rule.active).toBe(false);
      expect(d.trainEdgePct).toBeGreaterThan(0);
      expect(d.valEdgePct).toBeGreaterThan(0);
      expect(Number.isFinite(d.estValPnlUsd)).toBe(true);

      // Re-parsing ruleText must succeed identically
      const reparsed = parseTradingRule({
        market: d.rule.market,
        contract: d.rule.contract,
        ruleText: d.rule.ruleText,
      });
      expect(reparsed.valid).toBe(true);
      expect(reparsed.id).toBe(d.rule.id);
    }

    // Passing top rule IDs in existingRuleIds must exclude them
    const excludedIds = new Set(res.discoveries.map((d) => d.rule.id));
    const res2 = discoverRulesFromTicks({
      symbol: "1HZ25V",
      digits,
      epochs,
      contracts: ["Over3", "Over2"],
      durationTicks: 1,
      existingRuleIds: excludedIds,
      minTrainTrades: 10,
      minValTrades: 5,
      maxResultsPerMarket: 5,
    });
    for (const d of res2.discoveries) {
      expect(excludedIds.has(d.rule.id)).toBe(false);
    }
  });
});

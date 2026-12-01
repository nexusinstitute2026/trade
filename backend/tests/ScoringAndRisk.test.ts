import fs from "node:fs";
import path from "node:path";
import {
  evaluateMarketTraps,
  evaluateRiskGuardrail,
  MarketStore,
  scoreBotAgainstMarket,
  type BotsCatalogFile,
} from "@profithub/shared";

const catalogPath = path.resolve(__dirname, "../../bots_catalog.json");
const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8")) as BotsCatalogFile;

describe("RiskFilter & ScoringEngine", () => {
  test("Safe mode excludes extreme 11x and 4x bots and prioritizes Sniper/Killer V2.2", () => {
    const zeusV1 = catalog.bots.find((b) => b.id === "profithub_15")!;
    const t3 = catalog.bots.find((b) => b.id === "profithub_08")!;
    const sniper = catalog.bots.find((b) => b.id === "profithub_28")!;

    const zeusEval = evaluateRiskGuardrail(zeusV1, 100, "SAFE");
    const t3Eval = evaluateRiskGuardrail(t3, 100, "SAFE");
    const sniperEval = evaluateRiskGuardrail(sniper, 25, "SAFE");

    expect(zeusEval.allowed).toBe(false);
    expect(zeusEval.highDrawdownWarning).toContain("HIGH DRAWDOWN WARNING");
    expect(t3Eval.allowed).toBe(false);
    expect(sniperEval.allowed).toBe(true);
    expect(sniperEval.safePriorityBonus).toBe(8);
  });

  test("Phoenix scores high on 30-tick cold digit absence", () => {
    const store = new MarketStore(300, 30);
    // 60 ticks cycling digits 0..8, never hitting digit 9
    const prices: number[] = [];
    const times: number[] = [];
    for (let i = 0; i < 60; i++) {
      const digit = i % 9; // 0..8
      prices.push(500 + i * 0.1 + digit * 0.01);
      times.push(1700000000 + i);
    }
    const snap = store.ingestHistory("1HZ50V", prices, times, 2)!;
    const phoenix = catalog.bots.find((b) => b.id === "profithub_35")!;
    const scored = scoreBotAgainstMarket(phoenix, snap, 100, "SAFE");

    expect(scored.filteredOut).toBe(false);
    expect(scored.finalScore).toBeGreaterThanOrEqual(85);
    expect(scored.suggestedSettings.prediction_digit).toBe(9);
  });

  test("evaluateMarketTraps detects parity exhaustion streak and recommends opposite parity", () => {
    const store = new MarketStore(300, 30);
    const prices: number[] = [];
    const times: number[] = [];
    // 40 ticks ending with 7 consecutive EVEN digits (2)
    for (let i = 0; i < 40; i++) {
      const digit = i >= 33 ? 2 : i % 10;
      prices.push(500 + i * 0.1 + digit * 0.01);
      times.push(1700000000 + i);
    }
    const snap = store.ingestHistory("R_100", prices, times, 2)!;
    const traps = evaluateMarketTraps(snap);
    expect(traps.parityStreakLength).toBeGreaterThanOrEqual(6);
    expect(traps.parityExhaustionOpposite).toBe("DIGITODD");

    const evenOddBot = catalog.bots.find(
      (b) =>
        b.category === "EVEN_ODD" &&
        b.contract_types.includes("DIGITEVEN") &&
        b.contract_types.includes("DIGITODD")
    )!;
    const scored = scoreBotAgainstMarket(evenOddBot, snap, 100, "BALANCED");
    expect(scored.suggestedSettings.contract_type).toBe("DIGITODD");
  });
});

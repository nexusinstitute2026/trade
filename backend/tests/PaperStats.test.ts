import { computeRiseFallPaperStats, type PaperTrade } from "@profithub/shared";

function trade(overrides: Partial<PaperTrade>): PaperTrade {
  return {
    id: "pt_test",
    bot_id: "bot1",
    bot_name: "Bot",
    bot_category: "RISE_FALL",
    market_symbol: "R_75",
    market_name: "Volatility 75",
    contract_type: "CALL",
    entry_quote: 100,
    confidence: 90,
    stake_usd: 1,
    pnl_usd: 0,
    status: "PENDING",
    ticks_to_settle: 5,
    ticks_elapsed: 0,
    created_at: "2026-12-16T00:00:00.000Z",
    ...overrides,
  };
}

describe("computeRiseFallPaperStats", () => {
  test("empty journal: no win rate, assumed payout breakeven 53.2%", () => {
    const s = computeRiseFallPaperStats([]);
    expect(s.totalTrades).toBe(0);
    expect(s.winRatePct).toBeNull();
    expect(s.payoutIsAssumed).toBe(true);
    expect(s.avgPayout).toBe(1.88);
    expect(s.breakevenWinRatePct).toBe(53.2);
    expect(s.sampleTooSmall).toBe(true);
  });

  test("counts only CALL/PUT, derives payout and breakeven from wins", () => {
    const s = computeRiseFallPaperStats([
      trade({ status: "WIN", pnl_usd: 0.88 }),
      trade({ status: "WIN", pnl_usd: 0.88, contract_type: "PUT" }),
      trade({ status: "LOSS", pnl_usd: -1 }),
      trade({ status: "PENDING" }),
      trade({ status: "WIN", pnl_usd: 0.95, contract_type: "DIGITEVEN" }),
    ]);
    expect(s.totalTrades).toBe(4);
    expect(s.settledTrades).toBe(3);
    expect(s.wins).toBe(2);
    expect(s.losses).toBe(1);
    expect(s.pending).toBe(1);
    expect(s.winRatePct).toBe(66.7);
    expect(s.netPnlUsd).toBe(0.76);
    expect(s.avgPayout).toBe(1.88);
    expect(s.payoutIsAssumed).toBe(false);
    expect(s.breakevenWinRatePct).toBe(53.2);
    expect(s.windowTrades).toBe(5);
  });

  test("sampleTooSmall clears at 100 settled trades", () => {
    const trades = Array.from({ length: 100 }, (_, i) =>
      trade({
        id: `pt_${i}`,
        status: i % 2 === 0 ? "WIN" : "LOSS",
        pnl_usd: i % 2 === 0 ? 0.88 : -1,
      })
    );
    const s = computeRiseFallPaperStats(trades);
    expect(s.settledTrades).toBe(100);
    expect(s.winRatePct).toBe(50);
    expect(s.sampleTooSmall).toBe(false);
  });
});

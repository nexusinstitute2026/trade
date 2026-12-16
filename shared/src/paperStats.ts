import type { PaperTrade, RiseFallPaperStats } from "./types";

/**
 * Typical Deriv Rise/Fall payout per $1 stake (observed ~1.88 on
 * volatility indices). Used only as a breakeven reference when no
 * settled winning paper trade exists yet to imply a real payout.
 */
export const TYPICAL_RISE_FALL_PAYOUT = 1.88;

/** Below this many settled trades, win rate is not meaningful evidence. */
export const PAPER_STATS_MIN_MEANINGFUL_SAMPLE = 100;

/**
 * Aggregate the CALL/PUT (Rise/Fall) paper trades already recorded by
 * the scanner into honest performance stats.
 *
 * Note: these trades are auto-opened by the bot-recommendation cycle
 * (confidence >= 85), not by every Rise/Fall signal on the terminal
 * page, so this journal measures that recorded sample only.
 *
 * Breakeven win rate is derived from the payout actually implied by
 * winning trades (payout = 1 + pnl/stake); e.g. payout 1.88 needs a
 * 53.2% win rate just to break even. With no wins yet, the typical
 * payout above is used and flagged via `payoutIsAssumed`.
 */
export function computeRiseFallPaperStats(
  trades: readonly PaperTrade[]
): RiseFallPaperStats {
  const rf = trades.filter(
    (t) => t.contract_type === "CALL" || t.contract_type === "PUT"
  );
  let wins = 0;
  let losses = 0;
  let pending = 0;
  let netPnl = 0;
  let payoutSum = 0;
  let payoutCount = 0;
  for (const t of rf) {
    if (t.status === "PENDING") {
      pending++;
      continue;
    }
    netPnl += t.pnl_usd;
    if (t.status === "WIN") {
      wins++;
      if (t.stake_usd > 0 && t.pnl_usd > 0) {
        payoutSum += 1 + t.pnl_usd / t.stake_usd;
        payoutCount++;
      }
    } else {
      losses++;
    }
  }
  const settled = wins + losses;
  const payoutIsAssumed = payoutCount === 0;
  const avgPayout = payoutIsAssumed
    ? TYPICAL_RISE_FALL_PAYOUT
    : payoutSum / payoutCount;
  return {
    totalTrades: rf.length,
    settledTrades: settled,
    wins,
    losses,
    pending,
    winRatePct:
      settled > 0 ? Number(((wins / settled) * 100).toFixed(1)) : null,
    netPnlUsd: Number(netPnl.toFixed(2)),
    avgPayout: Number(avgPayout.toFixed(3)),
    payoutIsAssumed,
    breakevenWinRatePct: Number(((1 / avgPayout) * 100).toFixed(1)),
    sampleTooSmall: settled < PAPER_STATS_MIN_MEANINGFUL_SAMPLE,
    windowTrades: trades.length,
  };
}

import { MarketStore } from "./MarketState";
import { scoreBotAgainstMarket } from "./ScoringEngine";
import type { BotDefinition, RiskMode } from "./types";

export interface BacktestTradePoint {
  index: number;
  win: boolean;
  stake: number;
  pnl: number;
  equity: number;
  confidence: number;
}

export interface BacktestResult {
  botId: string;
  botName: string;
  symbol: string;
  ticksAnalyzed: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnL: number;
  maxDrawdown: number;
  maxLossStreak: number;
  equityCurve: number[];
  recentSimulatedTrades: BacktestTradePoint[];
}

function getPayoutMultiplier(contractType: string): number {
  switch (contractType) {
    case "DIGITDIFF":
      return 0.095;
    case "DIGITMATCH":
      return 8.0;
    case "ACCU":
      return 0.05;
    case "DIGITOVER":
    case "DIGITUNDER":
      return 0.4;
    default:
      return 0.95;
  }
}

function evaluateSimulatedOutcome(
  contractType: string,
  predictionDigit: number | undefined,
  entryQuote: number,
  exitQuote: number,
  exitDigit: number,
  returnStdDev: number
): boolean {
  const pred = predictionDigit ?? 2;
  switch (contractType) {
    case "DIGITDIFF":
      return exitDigit !== pred;
    case "DIGITMATCH":
      return exitDigit === pred;
    case "DIGITOVER":
      return exitDigit > pred;
    case "DIGITUNDER":
      return exitDigit < pred;
    case "DIGITEVEN":
      return exitDigit % 2 === 0;
    case "DIGITODD":
      return exitDigit % 2 !== 0;
    case "PUT":
      return exitQuote < entryQuote;
    case "ACCU":
      return (
        returnStdDev === 0 ||
        Math.abs(exitQuote - entryQuote) / (entryQuote || 1) <=
          returnStdDev * 3.5
      );
    default:
      return exitQuote > entryQuote;
  }
}

/**
 * Replays historical Deriv ticks through MarketStore + ScoringEngine
 * and simulates bot trade outcomes with optional martingale recovery.
 */
export function runBacktestSimulation(params: {
  bot: BotDefinition;
  symbol: string;
  prices: number[];
  times: number[];
  pipSize?: number;
  initialStake?: number;
  martingaleMultiplier?: number;
  minConfidence?: number;
  balanceUsd?: number;
  riskMode?: RiskMode;
}): BacktestResult {
  const {
    bot,
    symbol,
    prices,
    times,
    pipSize = 2,
    initialStake = 1,
    martingaleMultiplier = 1,
    minConfidence = 75,
    balanceUsd = 100,
    riskMode = "BALANCED",
  } = params;

  const store = new MarketStore(300, 50);
  const warmupCount = Math.min(60, Math.floor(prices.length / 3));

  if (warmupCount > 10) {
    store.ingestHistory(
      symbol,
      prices.slice(0, warmupCount),
      times.slice(0, warmupCount),
      pipSize
    );
  }

  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let wins = 0;
  let losses = 0;
  let curLossStreak = 0;
  let maxLossStreak = 0;
  let currentStake = initialStake;

  const equityCurve: number[] = [0];
  const trades: BacktestTradePoint[] = [];

  for (let i = warmupCount; i < prices.length - 5; i++) {
    const fastTick = store.ingestTickFast(symbol, prices[i], times[i] ?? i, pipSize);
    if (!fastTick) continue;

    // Sample every 5 ticks to simulate realistic trade spacing (and skip intermediate indicator recompute)
    if ((i - warmupCount) % 5 !== 0) continue;

    const snap = store.getSnapshot(symbol);
    if (!snap || !snap.warmedUp) continue;

    const scored = scoreBotAgainstMarket(bot, snap, balanceUsd, riskMode);
    if (scored.filteredOut || scored.finalScore < minConfidence) continue;

    const contractType = scored.suggestedSettings.contract_type ?? "CALL";
    const isDigit = contractType.startsWith("DIGIT");
    const settleOffset = isDigit ? 1 : 5;
    const exitIdx = Math.min(prices.length - 1, i + settleOffset);

    const exitQuote = prices[exitIdx];
    const exitStr = exitQuote.toFixed(pipSize);
    const exitDigit = Number(exitStr[exitStr.length - 1]) || 0;

    const won = evaluateSimulatedOutcome(
      contractType,
      scored.suggestedSettings.prediction_digit,
      prices[i],
      exitQuote,
      exitDigit,
      snap.price.returnStdDev
    );

    const mult = getPayoutMultiplier(contractType);
    const pnl = won
      ? Number((currentStake * mult).toFixed(2))
      : Number((-currentStake).toFixed(2));

    equity = Number((equity + pnl).toFixed(2));
    if (equity > peak) peak = equity;
    const dd = Number((peak - equity).toFixed(2));
    if (dd > maxDrawdown) maxDrawdown = dd;

    if (won) {
      wins++;
      curLossStreak = 0;
      currentStake = initialStake;
    } else {
      losses++;
      curLossStreak++;
      if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
      currentStake =
        martingaleMultiplier > 1
          ? Number(
              Math.min(balanceUsd * 0.5, currentStake * martingaleMultiplier).toFixed(2)
            )
          : initialStake;
    }

    equityCurve.push(equity);
    trades.push({
      index: trades.length + 1,
      win: won,
      stake: currentStake,
      pnl,
      equity,
      confidence: scored.finalScore,
    });
  }

  const totalTrades = wins + losses;
  return {
    botId: bot.id,
    botName: bot.name,
    symbol,
    ticksAnalyzed: prices.length,
    totalTrades,
    wins,
    losses,
    winRatePct: totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0,
    netPnL: equity,
    maxDrawdown,
    maxLossStreak,
    equityCurve,
    recentSimulatedTrades: trades.slice(-30).reverse(),
  };
}

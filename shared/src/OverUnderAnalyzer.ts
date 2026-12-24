import type { DigitWindow, MarketSnapshot } from "./types";

export type OverUnderMarketGroup =
  | "VOLATILITY_1S"
  | "VOLATILITY_STANDARD"
  | "JUMP"
  | "DAILY_RESET";

export interface OverUnderMarketMeta {
  symbol: string;
  name: string;
  nameSi: string;
  group: OverUnderMarketGroup;
  defaultPipSize: number;
}

/** Exact 19 Deriv synthetic indices available for Over/Under digit contracts */
export const OVER_UNDER_MARKETS: OverUnderMarketMeta[] = [
  // Volatility (1s)
  { symbol: "1HZ100V", name: "Volatility 100 (1s) Index", nameSi: "වොලටිලිටි 100 (1s) දර්ශකය", group: "VOLATILITY_1S", defaultPipSize: 2 },
  { symbol: "1HZ10V", name: "Volatility 10 (1s) Index", nameSi: "වොලටිලිටි 10 (1s) දර්ශකය", group: "VOLATILITY_1S", defaultPipSize: 2 },
  { symbol: "1HZ15V", name: "Volatility 15 (1s) Index", nameSi: "වොලටිලිටි 15 (1s) දර්ශකය", group: "VOLATILITY_1S", defaultPipSize: 2 },
  { symbol: "1HZ25V", name: "Volatility 25 (1s) Index", nameSi: "වොලටිලිටි 25 (1s) දර්ශකය", group: "VOLATILITY_1S", defaultPipSize: 2 },
  { symbol: "1HZ30V", name: "Volatility 30 (1s) Index", nameSi: "වොලටිලිටි 30 (1s) දර්ශකය", group: "VOLATILITY_1S", defaultPipSize: 2 },
  { symbol: "1HZ50V", name: "Volatility 50 (1s) Index", nameSi: "වොලටිලිටි 50 (1s) දර්ශකය", group: "VOLATILITY_1S", defaultPipSize: 2 },
  { symbol: "1HZ75V", name: "Volatility 75 (1s) Index", nameSi: "වොලටිලිටි 75 (1s) දර්ශකය", group: "VOLATILITY_1S", defaultPipSize: 2 },
  { symbol: "1HZ90V", name: "Volatility 90 (1s) Index", nameSi: "වොලටිලිටි 90 (1s) දර්ශකය", group: "VOLATILITY_1S", defaultPipSize: 2 },
  // Volatility (Standard)
  { symbol: "R_10", name: "Volatility 10 Index", nameSi: "වොලටිලිටි 10 දර්ශකය", group: "VOLATILITY_STANDARD", defaultPipSize: 3 },
  { symbol: "R_100", name: "Volatility 100 Index", nameSi: "වොලටිලිටි 100 දර්ශකය", group: "VOLATILITY_STANDARD", defaultPipSize: 2 },
  { symbol: "R_25", name: "Volatility 25 Index", nameSi: "වොලටිලිටි 25 දර්ශකය", group: "VOLATILITY_STANDARD", defaultPipSize: 3 },
  { symbol: "R_50", name: "Volatility 50 Index", nameSi: "වොලටිලිටි 50 දර්ශකය", group: "VOLATILITY_STANDARD", defaultPipSize: 4 },
  { symbol: "R_75", name: "Volatility 75 Index", nameSi: "වොලටිලිටි 75 දර්ශකය", group: "VOLATILITY_STANDARD", defaultPipSize: 4 },
  // Jump Indices
  { symbol: "JD10", name: "Jump 10 Index", nameSi: "ජම්ප් 10 දර්ශකය", group: "JUMP", defaultPipSize: 2 },
  { symbol: "JD25", name: "Jump 25 Index", nameSi: "ජම්ප් 25 දර්ශකය", group: "JUMP", defaultPipSize: 2 },
  { symbol: "JD50", name: "Jump 50 Index", nameSi: "ජම්ප් 50 දර්ශකය", group: "JUMP", defaultPipSize: 2 },
  { symbol: "JD75", name: "Jump 75 Index", nameSi: "ජම්ප් 75 දර්ශකය", group: "JUMP", defaultPipSize: 2 },
  // Daily Reset Indices
  { symbol: "RDBEAR", name: "Bear Market Index", nameSi: "Bear Market දර්ශකය", group: "DAILY_RESET", defaultPipSize: 4 },
  { symbol: "RDBULL", name: "Bull Market Index", nameSi: "Bull Market දර්ශකය", group: "DAILY_RESET", defaultPipSize: 4 },
];

export const OVER_UNDER_MARKET_MAP: Record<string, OverUnderMarketMeta> =
  Object.fromEntries(OVER_UNDER_MARKETS.map((m) => [m.symbol, m]));

export type OverUnderBotId = "OVER_0" | "UNDER_9";

export type OverUnderTriggerState = "TRIGGER_READY" | "ARMED_PAIR" | "WATCH";

export type OverUnderSuitability = "FAVORABLE" | "NEUTRAL" | "AVOID";

export interface OverUnderConditionChecks {
  d1: number | null;
  d2: number | null;
  d3: number | null;
  /** over 0.xml: d1 <= 3 | under 9 .xml: d1 >= 7 */
  d1InRange: boolean;
  /** Both bots: d1 === d2 (or mirror d2 === d3) */
  d1EqualsD2: boolean;
  /** over 0.xml: d3 < 3 | under 9 .xml: d3 > 7 */
  d3InRange: boolean;
  /** Exact forward pattern matched (e.g. 221 / 889): d1===d2 in range && d3 strict */
  forwardMatch: boolean;
  /** Exact mirror pattern matched (e.g. 122 / 988): d2===d3 in range && d1 strict */
  mirrorMatch: boolean;
  /** Which pattern matched if TRIGGER_READY */
  matchedPattern: "AAB" | "BAA" | null;
  /** Next-tick armed pair: d2 in range && d2 === d3 */
  armedNextPair: boolean;
}

export interface OverUnderBotEval {
  botId: OverUnderBotId;
  fileName: "over 0.xml" | "under 9 .xml";
  contractType: "DIGITOVER" | "DIGITUNDER";
  prediction: 0 | 9;
  durationTicks: number;
  defaultStakeUsd: number;
  /** Barrier digit frequency in % (0 for Over 0, 9 for Under 9) */
  barrierPct30: number;
  barrierPct50: number;
  barrierPct100: number;
  /** Win-zone hit rate in % (1–9 for Over 0, 0–8 for Under 9; baseline = 90%) */
  hitRate30: number;
  hitRate50: number;
  hitRate100: number;
  /** Edge relative to 90.0% random baseline in w50 (percentage points) */
  edgePct50: number;
  /** Exact condition check against latest [d1, d2, d3] */
  checks: OverUnderConditionChecks;
  triggerState: OverUnderTriggerState;
  /** Recent triggers seen in snapshot recentDigits (up to 30 ticks) */
  recentTriggerCount: number;
  /** 0–100 market suitability score for this bot */
  score: number;
  suitability: OverUnderSuitability;
  reasonsEn: string[];
  reasonsSi: string[];
}

export interface OverUnderMarketSignal {
  symbol: string;
  marketName: string;
  marketNameSi: string;
  group: OverUnderMarketGroup;
  lastPrice: number;
  lastDigit: number;
  tickCount: number;
  entropy: number;
  repeatRatePct: number;
  recentDigits: number[];
  /** Latest digit frequencies (%) keyed by window size */
  freq30: Record<number, number>;
  freq50: Record<number, number>;
  freq100: Record<number, number>;
  over0: OverUnderBotEval;
  under9: OverUnderBotEval;
  recommendedBot: OverUnderBotId | "NONE";
  bestScore: number;
}

export interface OverUnderTriggerSample {
  index: number;
  epoch?: number;
  d1: number;
  d2: number;
  d3: number;
  exitDigit: number;
  won: boolean;
}

export interface OverUnderBacktestResult {
  symbol: string;
  botId: OverUnderBotId;
  durationTicks: number;
  samplesAnalyzed: number;
  totalTriggers: number;
  wins: number;
  losses: number;
  winRatePct: number;
  /** Always 90.0% theoretical random baseline for Over 0 / Under 9 */
  baselinePct: number;
  edgePct: number;
  recentTriggers: OverUnderTriggerSample[];
}

const BASELINE_HIT_PCT = 90;

function toPctMap(win: DigitWindow): Record<number, number> {
  const out: Record<number, number> = {};
  for (let d = 0; d <= 9; d++) {
    out[d] = Number(((win.freq[d] ?? 0) * 100).toFixed(1));
  }
  return out;
}

export function matchesOver0Triple(d1: number, d2: number, d3: number): "AAB" | "BAA" | null {
  if (d1 <= 3 && d1 === d2 && d3 < 3) return "AAB";
  if (d2 <= 3 && d2 === d3 && d1 < 3) return "BAA";
  return null;
}

export function matchesUnder9Triple(d1: number, d2: number, d3: number): "AAB" | "BAA" | null {
  if (d1 >= 7 && d1 === d2 && d3 > 7) return "AAB";
  if (d2 >= 7 && d2 === d3 && d1 > 7) return "BAA";
  return null;
}

export function evaluateOver0Checks(
  d1: number | null,
  d2: number | null,
  d3: number | null
): { checks: OverUnderConditionChecks; triggerState: OverUnderTriggerState } {
  const ready = d1 !== null && d2 !== null && d3 !== null;
  const forwardMatch = ready && d1 <= 3 && d1 === d2 && d3 < 3;
  const mirrorMatch = ready && d2 <= 3 && d2 === d3 && d1 < 3;
  const matchedPattern: "AAB" | "BAA" | null = forwardMatch
    ? "AAB"
    : mirrorMatch
      ? "BAA"
      : null;
  const d1InRange = ready && (forwardMatch ? d1 <= 3 : mirrorMatch ? d2 <= 3 : d1 <= 3);
  const d1EqualsD2 = ready && (forwardMatch ? d1 === d2 : mirrorMatch ? d2 === d3 : d1 === d2);
  const d3InRange = ready && (forwardMatch ? d3 < 3 : mirrorMatch ? d1 < 3 : d3 < 3);
  const exactTrigger = forwardMatch || mirrorMatch;
  const armedNextPair =
    d2 !== null && d3 !== null && d2 <= 3 && d2 === d3;

  return {
    checks: {
      d1,
      d2,
      d3,
      d1InRange,
      d1EqualsD2,
      d3InRange,
      forwardMatch,
      mirrorMatch,
      matchedPattern,
      armedNextPair,
    },
    triggerState: exactTrigger
      ? "TRIGGER_READY"
      : armedNextPair
        ? "ARMED_PAIR"
        : "WATCH",
  };
}

export function evaluateUnder9Checks(
  d1: number | null,
  d2: number | null,
  d3: number | null
): { checks: OverUnderConditionChecks; triggerState: OverUnderTriggerState } {
  const ready = d1 !== null && d2 !== null && d3 !== null;
  const forwardMatch = ready && d1 >= 7 && d1 === d2 && d3 > 7;
  const mirrorMatch = ready && d2 >= 7 && d2 === d3 && d1 > 7;
  const matchedPattern: "AAB" | "BAA" | null = forwardMatch
    ? "AAB"
    : mirrorMatch
      ? "BAA"
      : null;
  const d1InRange = ready && (forwardMatch ? d1 >= 7 : mirrorMatch ? d2 >= 7 : d1 >= 7);
  const d1EqualsD2 = ready && (forwardMatch ? d1 === d2 : mirrorMatch ? d2 === d3 : d1 === d2);
  const d3InRange = ready && (forwardMatch ? d3 > 7 : mirrorMatch ? d1 > 7 : d3 > 7);
  const exactTrigger = forwardMatch || mirrorMatch;
  const armedNextPair =
    d2 !== null && d3 !== null && d2 >= 7 && d2 === d3;

  return {
    checks: {
      d1,
      d2,
      d3,
      d1InRange,
      d1EqualsD2,
      d3InRange,
      forwardMatch,
      mirrorMatch,
      matchedPattern,
      armedNextPair,
    },
    triggerState: exactTrigger
      ? "TRIGGER_READY"
      : armedNextPair
        ? "ARMED_PAIR"
        : "WATCH",
  };
}

export function countRecentTriggers(
  digits: readonly number[],
  botId: OverUnderBotId
): number {
  let count = 0;
  for (let i = 2; i < digits.length; i++) {
    const d1 = digits[i - 2];
    const d2 = digits[i - 1];
    const d3 = digits[i];
    if (botId === "OVER_0") {
      if (matchesOver0Triple(d1, d2, d3) !== null) count++;
    } else {
      if (matchesUnder9Triple(d1, d2, d3) !== null) count++;
    }
  }
  return count;
}

export function backtestOverUnderDigits(params: {
  symbol: string;
  digits: readonly number[];
  epochs?: readonly number[];
  botId: OverUnderBotId;
  durationTicks?: number;
  /** Optional time filter relative to the latest epoch (e.g. 600 = last 10 min) */
  windowSeconds?: number;
}): OverUnderBacktestResult {
  const {
    symbol,
    digits,
    epochs,
    botId,
    durationTicks = 5,
    windowSeconds,
  } = params;
  const safeDur = Math.max(1, Math.round(durationTicks));
  const samples: OverUnderTriggerSample[] = [];
  const hasWindow =
    typeof windowSeconds === "number" &&
    windowSeconds > 0 &&
    epochs &&
    epochs.length === digits.length &&
    epochs.length > 0;
  const cutoffEpoch = hasWindow
    ? epochs[epochs.length - 1] - windowSeconds
    : -Infinity;
  let samplesAnalyzed = 0;

  for (let i = 0; i < digits.length; i++) {
    if (hasWindow && epochs[i] < cutoffEpoch) continue;
    samplesAnalyzed++;
  }

  for (let i = 2; i < digits.length - safeDur; i++) {
    if (hasWindow && epochs[i] < cutoffEpoch) continue;
    const d1 = digits[i - 2];
    const d2 = digits[i - 1];
    const d3 = digits[i];
    const triggered =
      botId === "OVER_0"
        ? matchesOver0Triple(d1, d2, d3) !== null
        : matchesUnder9Triple(d1, d2, d3) !== null;

    if (!triggered) continue;

    const exitDigit = digits[i + safeDur];
    const won = botId === "OVER_0" ? exitDigit > 0 : exitDigit < 9;
    samples.push({
      index: i,
      epoch: epochs?.[i],
      d1,
      d2,
      d3,
      exitDigit,
      won,
    });
  }

  const totalTriggers = samples.length;
  const wins = samples.filter((s) => s.won).length;
  const losses = totalTriggers - wins;
  const winRatePct =
    totalTriggers > 0
      ? Number(((wins / totalTriggers) * 100).toFixed(1))
      : 0;
  const edgePct =
    totalTriggers > 0
      ? Number((winRatePct - BASELINE_HIT_PCT).toFixed(1))
      : 0;

  return {
    symbol,
    botId,
    durationTicks: safeDur,
    samplesAnalyzed,
    totalTriggers,
    wins,
    losses,
    winRatePct,
    baselinePct: BASELINE_HIT_PCT,
    edgePct,
    recentTriggers: samples.slice(-10).reverse(),
  };
}

function buildBotEval(params: {
  botId: OverUnderBotId;
  snap: MarketSnapshot;
  d1: number | null;
  d2: number | null;
  d3: number | null;
}): OverUnderBotEval {
  const { botId, snap, d1, d2, d3 } = params;
  const isOver0 = botId === "OVER_0";
  const barrierDigit = isOver0 ? 0 : 9;
  const { w30, w50, w100 } = snap.digits.windows;

  const barrierPct30 = Number(((w30.freq[barrierDigit] ?? 0.1) * 100).toFixed(1));
  const barrierPct50 = Number(((w50.freq[barrierDigit] ?? 0.1) * 100).toFixed(1));
  const barrierPct100 = Number(((w100.freq[barrierDigit] ?? 0.1) * 100).toFixed(1));

  const hitRate30 = Number(
    ((isOver0 ? w30.overHitRate[0] : w30.underHitRate[9]) * 100).toFixed(1)
  );
  const hitRate50 = Number(
    ((isOver0 ? w50.overHitRate[0] : w50.underHitRate[9]) * 100).toFixed(1)
  );
  const hitRate100 = Number(
    ((isOver0 ? w100.overHitRate[0] : w100.underHitRate[9]) * 100).toFixed(1)
  );
  const edgePct50 = Number((hitRate50 - BASELINE_HIT_PCT).toFixed(1));

  const { checks, triggerState } = isOver0
    ? evaluateOver0Checks(d1, d2, d3)
    : evaluateUnder9Checks(d1, d2, d3);

  const recentTriggerCount = countRecentTriggers(snap.digits.recentDigits, botId);

  // Score (0–100) weighted around low barrier-digit incidence + consistent hit rate + live trigger state
  let score = 50;
  const reasonsEn: string[] = [];
  const reasonsSi: string[] = [];

  // 1. Barrier digit frequency vs 10% baseline (w50 & w100)
  const weightedBarrier = barrierPct30 * 0.25 + barrierPct50 * 0.45 + barrierPct100 * 0.3;
  if (weightedBarrier <= 5.5) {
    score += 24;
    reasonsEn.push(
      `Digit ${barrierDigit} is very cold (${barrierPct50}% in 50t, ${barrierPct100}% in 100t)`
    );
    reasonsSi.push(
      `අංක ${barrierDigit} ඉතා අඩුය (50t හි ${barrierPct50}%, 100t හි ${barrierPct100}%)`
    );
  } else if (weightedBarrier <= 8.5) {
    score += 14;
    reasonsEn.push(
      `Digit ${barrierDigit} below 10% avg (${barrierPct50}% in 50t)`
    );
    reasonsSi.push(
      `අංක ${barrierDigit} 10% සාමාන්‍යයට වඩා අඩුය (${barrierPct50}%)`
    );
  } else if (weightedBarrier >= 13.5) {
    score -= 22;
    reasonsEn.push(
      `Avoid: Digit ${barrierDigit} is hot (${barrierPct50}% in 50t)`
    );
    reasonsSi.push(
      `අවදානම: අංක ${barrierDigit} වැඩියි (${barrierPct50}%)`
    );
  } else if (weightedBarrier >= 11.5) {
    score -= 10;
    reasonsEn.push(
      `Digit ${barrierDigit} slightly elevated (${barrierPct50}% in 50t)`
    );
    reasonsSi.push(
      `අංක ${barrierDigit} තරමක් වැඩියි (${barrierPct50}%)`
    );
  }

  // 2. Hit rate consistency across w30, w50, w100
  const allWindowsAbove90 =
    hitRate30 >= BASELINE_HIT_PCT &&
    hitRate50 >= BASELINE_HIT_PCT &&
    hitRate100 >= BASELINE_HIT_PCT;
  if (allWindowsAbove90) {
    score += 10;
    reasonsEn.push("Hit rate >= 90% across 30t, 50t, and 100t windows");
    reasonsSi.push("30t, 50t සහ 100t සියල්ලේම Hit rate ≥ 90%");
  }

  // 3. Recent pattern repeat activity
  if (snap.digits.repeatRate >= 0.09) {
    score += 4;
    reasonsEn.push(
      `Active digit repeats (${(snap.digits.repeatRate * 100).toFixed(1)}%) help trigger ${isOver0 ? "over 0.xml" : "under 9 .xml"}`
    );
  }

  // 4. Live trigger state boost
  if (triggerState === "TRIGGER_READY") {
    score += 12;
    reasonsEn.unshift(
      `Exact ${isOver0 ? "over 0.xml" : "under 9 .xml"} trigger ACTIVE now: [${d1}, ${d2}, ${d3}]`
    );
    reasonsSi.unshift(
      `${isOver0 ? "over 0.xml" : "under 9 .xml"} trigger එක දැන් සක්‍රීයයි: [${d1}, ${d2}, ${d3}]`
    );
  } else if (triggerState === "ARMED_PAIR") {
    score += 6;
    reasonsEn.unshift(
      `Armed pair [${d2}, ${d3}] — next tick ${isOver0 ? "< 3" : "> 7"} triggers buy`
    );
    reasonsSi.unshift(
      `යුගලය [${d2}, ${d3}] සූදානම් — ඊළඟ tick ${isOver0 ? "< 3" : "> 7"} නම් buy`
    );
  }

  const clampedScore = Math.max(5, Math.min(99, Math.round(score)));
  const suitability: OverUnderSuitability =
    clampedScore >= 68 ? "FAVORABLE" : clampedScore <= 42 ? "AVOID" : "NEUTRAL";

  if (reasonsEn.length === 0) {
    reasonsEn.push(
      `Near 90% random baseline (digit ${barrierDigit}: ${barrierPct50}% in 50t)`
    );
    reasonsSi.push(
      `90% සාමාන්‍යයට ආසන්නයි (අංක ${barrierDigit}: ${barrierPct50}%)`
    );
  }

  return {
    botId,
    fileName: isOver0 ? "over 0.xml" : "under 9 .xml",
    contractType: isOver0 ? "DIGITOVER" : "DIGITUNDER",
    prediction: barrierDigit,
    durationTicks: 5,
    defaultStakeUsd: 0.35,
    barrierPct30,
    barrierPct50,
    barrierPct100,
    hitRate30,
    hitRate50,
    hitRate100,
    edgePct50,
    checks,
    triggerState,
    recentTriggerCount,
    score: clampedScore,
    suitability,
    reasonsEn,
    reasonsSi,
  };
}

export interface AutoTradeEligibilityInput {
  symbol: string;
  botId: OverUnderBotId;
  /** Last 10-minute backtest result for this bot */
  backtest10m: OverUnderBacktestResult;
  /** Barrier digit frequency (%) in the exact last 30 ticks (0 for OVER_0, 9 for UNDER_9) */
  barrierPct30: number;
  /** Minimum triggers required in last 10 min (default 1) */
  minTriggers10m?: number;
  /** Barrier frequency must be strictly less than this % (default 10) */
  maxBarrierPct30Exclusive?: number;
  /** Toggle for the last-30-tick barrier < 10% filter (default true) */
  enforceBarrierFilter?: boolean;
  /** Trigger state from live [d1, d2, d3] */
  triggerState?: OverUnderTriggerState;
  /** Optional rule: require exact XML trigger right now before buying */
  requireLiveTrigger?: boolean;
}

export interface AutoTradeEligibilityResult {
  symbol: string;
  botId: OverUnderBotId;
  eligible: boolean;
  reasonCode:
    | "ELIGIBLE"
    | "NO_TRIGGERS_10M"
    | "TOO_FEW_TRIGGERS_10M"
    | "NOT_100_PCT_WIN_10M"
    | "BARRIER_TOO_HIGH_30T"
    | "WAITING_FOR_XML_TRIGGER";
  reasonEn: string;
  reasonSi: string;
}

/**
 * Evaluate whether a market + bot pair satisfies the strict Demo Auto-Trade gates:
 * 1) Last 10 minutes: totalTriggers >= minTriggers10m AND losses === 0 (100% win rate)
 * 2) Last 30 ticks: barrier digit (0 for Over 0, 9 for Under 9) frequency strictly < 10%
 * 3) Optionally: live exact XML trigger active right now
 */
export function evaluateAutoTradeEligibility(
  input: AutoTradeEligibilityInput
): AutoTradeEligibilityResult {
  const {
    symbol,
    botId,
    backtest10m,
    barrierPct30,
    minTriggers10m = 1,
    maxBarrierPct30Exclusive = 10,
    enforceBarrierFilter = true,
    triggerState,
    requireLiveTrigger = false,
  } = input;
  const barrierDigit = botId === "OVER_0" ? 0 : 9;
  const safeMin = Math.max(1, Math.round(minTriggers10m));

  if (backtest10m.totalTriggers === 0) {
    return {
      symbol,
      botId,
      eligible: false,
      reasonCode: "NO_TRIGGERS_10M",
      reasonEn: "0 triggers in last 10m",
      reasonSi: "අවසන් මි.10 තුළ trigger නැත",
    };
  }

  if (backtest10m.totalTriggers < safeMin) {
    return {
      symbol,
      botId,
      eligible: false,
      reasonCode: "TOO_FEW_TRIGGERS_10M",
      reasonEn: `${backtest10m.totalTriggers} trigger(s) < min ${safeMin} in 10m`,
      reasonSi: `Triggers ${backtest10m.totalTriggers} < අවම ${safeMin}`,
    };
  }

  if (backtest10m.losses > 0 || backtest10m.winRatePct < 100) {
    return {
      symbol,
      botId,
      eligible: false,
      reasonCode: "NOT_100_PCT_WIN_10M",
      reasonEn: `${backtest10m.winRatePct}% (${backtest10m.wins}W/${backtest10m.losses}L) in 10m — not 100%`,
      reasonSi: `${backtest10m.winRatePct}% (${backtest10m.wins}W/${backtest10m.losses}L) — 100% නොවේ`,
    };
  }

  if (enforceBarrierFilter && barrierPct30 >= maxBarrierPct30Exclusive) {
    return {
      symbol,
      botId,
      eligible: false,
      reasonCode: "BARRIER_TOO_HIGH_30T",
      reasonEn: `d=${barrierDigit} is ${barrierPct30.toFixed(1)}% in 30t (>= ${maxBarrierPct30Exclusive}%)`,
      reasonSi: `30t හි d=${barrierDigit} = ${barrierPct30.toFixed(1)}% (≥ ${maxBarrierPct30Exclusive}%)`,
    };
  }

  if (requireLiveTrigger && triggerState !== "TRIGGER_READY") {
    return {
      symbol,
      botId,
      eligible: false,
      reasonCode: "WAITING_FOR_XML_TRIGGER",
      reasonEn: `Passed 10m/30t gates — waiting for live XML trigger`,
      reasonSi: `10m/30t සම්පූර්ණයි — live trigger එනතුරු`,
    };
  }

  return {
    symbol,
    botId,
    eligible: true,
    reasonCode: "ELIGIBLE",
    reasonEn: enforceBarrierFilter
      ? `100% (${backtest10m.wins}W/0L) in 10m · d=${barrierDigit} is ${barrierPct30.toFixed(1)}% in 30t`
      : `100% (${backtest10m.wins}W/0L) in 10m · 30t <10% filter OFF`,
    reasonSi: enforceBarrierFilter
      ? `100% (${backtest10m.wins}W/0L) · 30t හි d=${barrierDigit} = ${barrierPct30.toFixed(1)}%`
      : `100% (${backtest10m.wins}W/0L) · 30t <10% filter OFF`,
  };
}

export function analyzeOverUnderMarketsFromSnapshots(
  snapshots: readonly MarketSnapshot[]
): OverUnderMarketSignal[] {
  const results: OverUnderMarketSignal[] = [];

  for (const snap of snapshots) {
    const ouMeta = OVER_UNDER_MARKET_MAP[snap.symbol];
    if (!ouMeta) continue;
    const rd = snap.digits.recentDigits;
    const len = rd.length;
    const d1 = len >= 3 ? rd[len - 3] : null;
    const d2 = len >= 2 ? rd[len - 2] : null;
    const d3 = len >= 1 ? rd[len - 1] : null;

    const over0 = buildBotEval({ botId: "OVER_0", snap, d1, d2, d3 });
    const under9 = buildBotEval({ botId: "UNDER_9", snap, d1, d2, d3 });

    const bestScore = Math.max(over0.score, under9.score);
    let recommendedBot: OverUnderBotId | "NONE" = "NONE";
    if (bestScore >= 55) {
      if (over0.triggerState === "TRIGGER_READY" && under9.triggerState !== "TRIGGER_READY") {
        recommendedBot = "OVER_0";
      } else if (under9.triggerState === "TRIGGER_READY" && over0.triggerState !== "TRIGGER_READY") {
        recommendedBot = "UNDER_9";
      } else {
        recommendedBot = over0.score >= under9.score ? "OVER_0" : "UNDER_9";
      }
    }

    results.push({
      symbol: snap.symbol,
      marketName: ouMeta.name,
      marketNameSi: ouMeta.nameSi,
      group: ouMeta.group,
      lastPrice: snap.price.lastPrice,
      lastDigit: snap.digits.lastDigit,
      tickCount: snap.tickCount,
      entropy: snap.digits.distributionEntropy,
      repeatRatePct: Number((snap.digits.repeatRate * 100).toFixed(1)),
      recentDigits: [...rd],
      freq30: toPctMap(snap.digits.windows.w30),
      freq50: toPctMap(snap.digits.windows.w50),
      freq100: toPctMap(snap.digits.windows.w100),
      over0,
      under9,
      recommendedBot,
      bestScore,
    });
  }

  return results.sort((a, b) => {
    const aTrig =
      a.over0.triggerState === "TRIGGER_READY" ||
      a.under9.triggerState === "TRIGGER_READY"
        ? 2
        : a.over0.triggerState === "ARMED_PAIR" ||
            a.under9.triggerState === "ARMED_PAIR"
          ? 1
          : 0;
    const bTrig =
      b.over0.triggerState === "TRIGGER_READY" ||
      b.under9.triggerState === "TRIGGER_READY"
        ? 2
        : b.over0.triggerState === "ARMED_PAIR" ||
            b.under9.triggerState === "ARMED_PAIR"
          ? 1
          : 0;
    if (bTrig !== aTrig) return bTrig - aTrig;
    return b.bestScore - a.bestScore;
  });
}

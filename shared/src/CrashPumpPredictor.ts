import type { MarketSnapshot } from "./types";

export type TrendRegime = "STRONG_BULLISH" | "STRONG_BEARISH" | "ACCUMULATION_SQUEEZE" | "NEUTRAL_CHOP";

export interface MacroSRContext {
  supportLevel: number;
  resistanceLevel: number;
  macroAtr?: number;
}

export interface CrashPumpPrediction {
  symbol: string;
  timestamp: number;
  regime: TrendRegime;
  probabilityDrop: number;   // 0 - 100%
  probabilityPump: number;   // 0 - 100%
  warningLevel: "SAFE" | "ELEVATED" | "CRITICAL_DUMP_RISK" | "HIGH_PUMP_CHANCE";
  reasonsEn: string[];
  reasonsSi: string[];
}

/**
 * Predicts sudden breakdown (Dump/Crash) or breakout (Pump/Rally)
 * using historical price distribution, multi-EMA velocity, Bollinger Band squeeze,
 * ADX volatility trend exhaustion, and optional multi-year macro S/R levels.
 */
export function predictCrashOrPump(
  snapshot: MarketSnapshot,
  macroContext?: MacroSRContext
): CrashPumpPrediction {
  const { price, symbol } = snapshot;
  const reasonsEn: string[] = [];
  const reasonsSi: string[] = [];

  let dropScore = 15;
  let pumpScore = 15;

  // 1. Bollinger Band Squeeze (Narrow width precedes explosive breakout)
  const isSqueeze = price.bbWidth < 0.0035;
  if (isSqueeze) {
    dropScore += 15;
    pumpScore += 15;
    reasonsEn.push("Bollinger Band severe squeeze detected (high probability volatility breakout imminent).");
    reasonsSi.push("Bollinger කලාප අධික ලෙස හිරවීමක් (Squeeze) දක්නට ලැබේ (ක්ෂණික Breakout අවදානමක්).");
  }

  // 2. EMA Alignment & Momentum Slope
  if (price.emaAlignment === "BEARISH") {
    dropScore += 25;
    if (price.lrAngle < -5) {
      dropScore += 15;
      reasonsEn.push(`Strong downward linear regression slope (${price.lrAngle.toFixed(1)}°).`);
      reasonsSi.push(`ප්‍රබල පහළට නැඹුරු මිල කෝණය (${price.lrAngle.toFixed(1)}°).`);
    }
  } else if (price.emaAlignment === "BULLISH") {
    pumpScore += 25;
    if (price.lrAngle > 5) {
      pumpScore += 15;
      reasonsEn.push(`Strong upward linear regression slope (${price.lrAngle.toFixed(1)}°).`);
      reasonsSi.push(`ප්‍රබල ඉහළට නැඹුරු මිල කෝණය (${price.lrAngle.toFixed(1)}°).`);
    }
  }

  // 3. RSI Exhaustion / Extreme Pressure
  if (price.rsi >= 75) {
    dropScore += 20; // Overbought exhaustion reversal risk
    reasonsEn.push(`RSI severely overbought (${price.rsi.toFixed(1)}) — high risk of sharp downward correction.`);
    reasonsSi.push(`RSI අගය අධික මිලදී ගැනීම් කලාපයේ (${price.rsi.toFixed(1)}) — ක්ෂණික පහත වැටීමේ අවදානමක්.`);
  } else if (price.rsi <= 25) {
    pumpScore += 20; // Oversold bounce risk
    reasonsEn.push(`RSI severely oversold (${price.rsi.toFixed(1)}) — high potential for sharp bullish bounce.`);
    reasonsSi.push(`RSI අගය අධික විකිණුම් කලාපයේ (${price.rsi.toFixed(1)}) — ක්ෂණික ඉහළ යෑමේ හැකියාවක්.`);
  }

  // 4. Recent Volatility Spikes
  if (price.spikeCount60 >= 2) {
    dropScore += 15;
    reasonsEn.push(`Cluster of erratic price spikes (${price.spikeCount60} in last 60 ticks) signaling liquidity gaps.`);
    reasonsSi.push(`අවසන් ටික් 60 තුළ මිල පැනීම් (${price.spikeCount60}) — අස්ථායී වෙළඳපොල තත්ත්වයක්.`);
  }

  // 5. Optional Multi-Year Macro Support / Resistance Proximity
  if (macroContext && macroContext.resistanceLevel > macroContext.supportLevel) {
    const span = macroContext.resistanceLevel - macroContext.supportLevel;
    const pos = (price.lastPrice - macroContext.supportLevel) / span;
    if (pos >= 0.92) {
      dropScore += 12;
      reasonsEn.push(`Price testing macro multi-timeframe resistance (${macroContext.resistanceLevel.toFixed(2)}).`);
      reasonsSi.push(`මිල දිගුකාලීන ප්‍රතිරෝධී මට්ටම (${macroContext.resistanceLevel.toFixed(2)}) අසල පවතී.`);
    } else if (pos <= 0.08) {
      pumpScore += 12;
      reasonsEn.push(`Price testing macro multi-timeframe support (${macroContext.supportLevel.toFixed(2)}).`);
      reasonsSi.push(`මිල දිගුකාලීන ආධාරක මට්ටම (${macroContext.supportLevel.toFixed(2)}) අසල පවතී.`);
    }
  }

  const finalDrop = Math.min(95, Math.max(5, dropScore));
  const finalPump = Math.min(95, Math.max(5, pumpScore));

  let warningLevel: CrashPumpPrediction["warningLevel"] = "SAFE";
  if (finalDrop >= 70) warningLevel = "CRITICAL_DUMP_RISK";
  else if (finalPump >= 70) warningLevel = "HIGH_PUMP_CHANCE";
  else if (finalDrop >= 50 || finalPump >= 50) warningLevel = "ELEVATED";

  let regime: TrendRegime = "NEUTRAL_CHOP";
  if (isSqueeze) regime = "ACCUMULATION_SQUEEZE";
  else if (price.emaAlignment === "BULLISH" && price.adx >= 25) regime = "STRONG_BULLISH";
  else if (price.emaAlignment === "BEARISH" && price.adx >= 25) regime = "STRONG_BEARISH";

  return {
    symbol,
    timestamp: Date.now(),
    regime,
    probabilityDrop: finalDrop,
    probabilityPump: finalPump,
    warningLevel,
    reasonsEn,
    reasonsSi,
  };
}

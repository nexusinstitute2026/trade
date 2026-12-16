import { computePriceMetrics } from "./PriceMetrics";
import { MARKET_MAP, MARKETS } from "./symbols";
import type { MarketMeta, MarketSnapshot, PriceState, TickPoint } from "./types";

export type RiseFallTimeframe = "10t" | "5m" | "15m" | "30m" | "1h" | "custom";
export type DurationUnit = "t" | "m" | "h";

export interface CustomDurationSpec {
  durationValue: number;
  durationUnit: DurationUnit;
}

export interface CandlePlan {
  granularitySec: number;
  lookaheadSteps: number;
  candleCount: number;
  labelEn: string;
  labelSi: string;
}

export interface HigherTimeframePlan {
  granularitySec: number;
  candleCount: number;
  labelEn: string;
  labelSi: string;
}

export interface HigherTimeframeContext {
  htfLabelEn: string;
  htfLabelSi: string;
  htfEmaAlignment: PriceState["emaAlignment"];
  htfAboveEma50: boolean;
}

export function resolveHigherTimeframe(
  durationValue: number,
  durationUnit: DurationUnit
): HigherTimeframePlan {
  if (durationUnit === "t") {
    return {
      granularitySec: 900,
      candleCount: 70,
      labelEn: "15m HTF",
      labelSi: "මි.15 HTF",
    };
  }
  const totalMinutes =
    durationUnit === "h" ? durationValue * 60 : durationValue;
  if (totalMinutes < 15) {
    return {
      granularitySec: 900,
      candleCount: 70,
      labelEn: "15m HTF",
      labelSi: "මි.15 HTF",
    };
  }
  if (totalMinutes < 60) {
    return {
      granularitySec: 3600,
      candleCount: 70,
      labelEn: "1h HTF",
      labelSi: "පැ.1 HTF",
    };
  }
  return {
    granularitySec: 14400,
    candleCount: 70,
    labelEn: "4h HTF",
    labelSi: "පැ.4 HTF",
  };
}

export function resolveCandlePlan(
  durationValue: number,
  durationUnit: DurationUnit
): CandlePlan {
  const safeVal = Math.max(1, durationValue);
  if (durationUnit === "t") {
    const ticks = Math.min(1000, Math.round(safeVal));
    return {
      granularitySec: 0,
      lookaheadSteps: ticks,
      candleCount: 0,
      labelEn: `${ticks} Ticks`,
      labelSi: `ටික් ${ticks}`,
    };
  }
  if (durationUnit === "h") {
    const hours = Math.min(24, safeVal);
    if (Number.isInteger(hours)) {
      return {
        granularitySec: 3600,
        lookaheadSteps: hours,
        candleCount: 90,
        labelEn: hours === 1 ? "1 Hour" : `${hours} Hours`,
        labelSi: `පැය ${hours}`,
      };
    }
    const steps30m = Math.max(1, Math.round(hours * 2));
    return {
      granularitySec: 1800,
      lookaheadSteps: steps30m,
      candleCount: 90,
      labelEn: `${hours} Hours`,
      labelSi: `පැය ${hours}`,
    };
  }

  const mins = Math.min(1440, Math.round(safeVal));
  if (mins >= 60 && mins % 60 === 0) {
    return {
      granularitySec: 3600,
      lookaheadSteps: mins / 60,
      candleCount: 90,
      labelEn: `${mins} Minutes`,
      labelSi: `මිනිත්තු ${mins}`,
    };
  }
  if (mins >= 15 && mins % 15 === 0) {
    return {
      granularitySec: 900,
      lookaheadSteps: mins / 15,
      candleCount: 90,
      labelEn: `${mins} Minutes`,
      labelSi: `මිනිත්තු ${mins}`,
    };
  }
  if (mins >= 5 && mins % 5 === 0) {
    return {
      granularitySec: 300,
      lookaheadSteps: mins / 5,
      candleCount: 90,
      labelEn: `${mins} Minutes`,
      labelSi: `මිනිත්තු ${mins}`,
    };
  }
  return {
    granularitySec: 60,
    lookaheadSteps: mins,
    candleCount: 90,
    labelEn: `${mins} Minutes`,
    labelSi: `මිනිත්තු ${mins}`,
  };
}

export interface RiseFallTimeframeConfig {
  id: RiseFallTimeframe;
  labelEn: string;
  labelSi: string;
  durationValue: number;
  durationUnit: "t" | "m" | "h";
  granularitySec: number;
  candleCount: number;
}

export const RISE_FALL_TIMEFRAMES: RiseFallTimeframeConfig[] = [
  {
    id: "10t",
    labelEn: "10 Ticks",
    labelSi: "ටික් 10",
    durationValue: 10,
    durationUnit: "t",
    granularitySec: 0,
    candleCount: 0,
  },
  {
    id: "5m",
    labelEn: "5 Minutes",
    labelSi: "මිනිත්තු 5",
    durationValue: 5,
    durationUnit: "m",
    granularitySec: 60,
    candleCount: 90,
  },
  {
    id: "15m",
    labelEn: "15 Minutes",
    labelSi: "මිනිත්තු 15",
    durationValue: 15,
    durationUnit: "m",
    granularitySec: 300,
    candleCount: 90,
  },
  {
    id: "30m",
    labelEn: "30 Minutes",
    labelSi: "මිනිත්තු 30",
    durationValue: 30,
    durationUnit: "m",
    granularitySec: 900,
    candleCount: 90,
  },
  {
    id: "1h",
    labelEn: "1 Hour",
    labelSi: "පැය 1",
    durationValue: 1,
    durationUnit: "h",
    granularitySec: 3600,
    candleCount: 90,
  },
];

export interface RiseFallCandle {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type RiseFallDirection = "RISE" | "FALL" | "NEUTRAL";
export type RiseFallStrength = "STRONG_SIGNAL" | "MODERATE_SIGNAL" | "WAIT";

export interface RiseFallMarketSignal {
  symbol: string;
  marketName: string;
  marketNameSi: string;
  group: MarketMeta["group"];
  timeframe: RiseFallTimeframe;
  durationValue: number;
  durationUnit: "t" | "m" | "h";
  direction: RiseFallDirection;
  contractType: "CALL" | "PUT";
  /**
   * Displayed confidence estimate, shrunk toward 50 and capped at 60
   * (see confidenceFromIndicatorScore). This is NOT a measured win
   * probability: the underlying score is additive indicator points, and
   * observed Rise/Fall win rates are roughly 44-53%. Calibrating this
   * number from a paper-trade journal is future work.
   */
  confidence: number;
  /**
   * Raw additive indicator score (10-90) for the chosen direction.
   * Used for ranking and gating thresholds so behavior is unchanged by
   * the confidence display mapping. Never display this as a percentage.
   */
  indicatorScore: number;
  signalStrength10: number; // 1..10 indicator rating (from indicatorScore)
  riseScore: number;
  fallScore: number;
  strength: RiseFallStrength;
  lastPrice: number;
  sampleCount: number;
  emaAlignment: PriceState["emaAlignment"];
  macdSlope: PriceState["macdSlope"];
  macdHistogram: number;
  adx: number;
  rsi: number;
  lrAngle: number;
  bbPosition: PriceState["bbPosition"];
  bbWidth: number;
  regime: PriceState["regime"];
  spikeCount: number;
  rsiTrapWarning: boolean;
  volatilitySkipped: boolean;
  nearSR: boolean;
  mtfConfirmed: boolean | null;
  htfSummary?: string;
  recentSeries: number[];
  recentUpperBand: number[];
  recentMiddleBand: number[];
  recentLowerBand: number[];
  reasonsEn: string[];
  reasonsSi: string[];
  warningsEn: string[];
  warningsSi: string[];
}

/** Hard cap for displayed Rise/Fall confidence. */
export const RISE_FALL_CONFIDENCE_CAP = 60;

/**
 * Map the raw additive indicator score (10-90) to a displayed confidence
 * estimate by shrinking it toward 50: 50 + (score - 50) * 0.25, capped
 * at 60 (score 90 -> 60, 76 -> 57, 62 -> 53, 50 -> 50).
 *
 * The raw score is points for EMA/MACD/RSI/ADX/MTF agreement, not a
 * measured win probability, so showing it directly as a percentage
 * (e.g. "82%") implied a proven edge that paper results do not support.
 * The mapping is monotonic, so signal ranking is preserved; gating
 * thresholds use indicatorScore directly. This estimate is still
 * uncalibrated — real calibration needs out-of-sample paper results.
 */
export function confidenceFromIndicatorScore(indicatorScore: number): number {
  const shrunk = 50 + (indicatorScore - 50) * 0.25;
  return Math.max(40, Math.min(RISE_FALL_CONFIDENCE_CAP, Math.round(shrunk)));
}

export function buildHtfContextFromCandles(
  meta: MarketMeta,
  htfCandles: readonly RiseFallCandle[],
  htfPlan: HigherTimeframePlan
): HigherTimeframeContext | undefined {
  if (htfCandles.length < 20) return undefined;
  const ticks: TickPoint[] = htfCandles.map((c) => ({
    symbol: meta.symbol,
    quote: c.close,
    epoch: c.epoch,
    pipSize: meta.defaultPipSize,
    lastDigit: 0,
  }));
  const htfPrice = computePriceMetrics(meta.symbol, ticks);
  return {
    htfLabelEn: htfPlan.labelEn,
    htfLabelSi: htfPlan.labelSi,
    htfEmaAlignment: htfPrice.emaAlignment,
    htfAboveEma50: htfPrice.lastPrice >= htfPrice.ema50,
  };
}

export function evaluateRiseFallFromPrice(
  meta: MarketMeta,
  price: PriceState,
  timeframe: RiseFallTimeframe,
  customDuration?: CustomDurationSpec,
  htfContext?: HigherTimeframeContext
): RiseFallMarketSignal {
  const tfCfg =
    RISE_FALL_TIMEFRAMES.find((t) => t.id === timeframe) ??
    RISE_FALL_TIMEFRAMES[0];
  const resolvedDurationValue =
    customDuration?.durationValue ?? tfCfg.durationValue;
  const resolvedDurationUnit =
    customDuration?.durationUnit ?? tfCfg.durationUnit;

  let riseScore = 22;
  let fallScore = 22;

  const riseReasonsEn: string[] = [];
  const riseReasonsSi: string[] = [];
  const fallReasonsEn: string[] = [];
  const fallReasonsSi: string[] = [];
  const warningsEn: string[] = [];
  const warningsSi: string[] = [];

  // 1. Multi-EMA Trend Stack (EMA 9 / 21 / 50)
  if (price.emaAlignment === "BULLISH") {
    riseScore += 24;
    riseReasonsEn.push("EMA 9 > 21 > 50 aligned bullishly");
    riseReasonsSi.push("EMA 9 > 21 > 50 ඉහළ ප්‍රවණතාවයක පෙළගැසී ඇත");
    if (price.lastPrice > price.ema9) riseScore += 5;
  } else if (price.emaAlignment === "BEARISH") {
    fallScore += 24;
    fallReasonsEn.push("EMA 9 < 21 < 50 aligned bearishly");
    fallReasonsSi.push("EMA 9 < 21 < 50 පහළ ප්‍රවණතාවයක පෙළගැසී ඇත");
    if (price.lastPrice < price.ema9) fallScore += 5;
  } else {
    if (price.lastPrice > price.ema21) riseScore += 6;
    else if (price.lastPrice < price.ema21) fallScore += 6;
  }

  // 2. MACD Slope & Histogram Momentum
  if (price.macdSlope === "UP") {
    riseScore += price.macdHistogram > 0 ? 16 : 10;
    riseReasonsEn.push(
      price.macdHistogram > 0
        ? "MACD line & positive histogram expanding upward"
        : "MACD momentum turning upward"
    );
    riseReasonsSi.push("MACD ගම්‍යතාවය ඉහළට හැරී ඇත");
  } else if (price.macdSlope === "DOWN") {
    fallScore += price.macdHistogram < 0 ? 16 : 10;
    fallReasonsEn.push(
      price.macdHistogram < 0
        ? "MACD line & negative histogram accelerating downward"
        : "MACD momentum turning downward"
    );
    fallReasonsSi.push("MACD ගම්‍යතාවය පහළට හැරී ඇත");
  }

  // 3. Linear Regression Slope Angle
  if (price.lrAngle >= 4) {
    riseScore += 12;
    riseReasonsEn.push(`Strong upward slope (+${price.lrAngle.toFixed(1)}°)`);
    riseReasonsSi.push(`ප්‍රබල ඉහළ බෑවුම (+${price.lrAngle.toFixed(1)}°)`);
  } else if (price.lrAngle >= 1.5) {
    riseScore += 6;
  } else if (price.lrAngle <= -4) {
    fallScore += 12;
    fallReasonsEn.push(`Strong downward slope (${price.lrAngle.toFixed(1)}°)`);
    fallReasonsSi.push(`ප්‍රබල පහළ බෑවුම (${price.lrAngle.toFixed(1)}°)`);
  } else if (price.lrAngle <= -1.5) {
    fallScore += 6;
  }

  // 4. ADX Trend Strength vs Sideways Chop Filter
  if (price.adx >= 26) {
    // ADX measures trend strength, not direction: credit (and explain)
    // only the side the other indicators already favor. Pushing this
    // reason into both lists made the UI claim ADX supported whichever
    // direction was displayed.
    const adxFavorsRise = riseScore >= fallScore;
    if (adxFavorsRise) riseScore += 10;
    else fallScore += 10;
    const msgEn = `ADX ${price.adx.toFixed(1)} confirms strong directional trend`;
    const msgSi = `ADX ${price.adx.toFixed(1)} මඟින් ප්‍රබල දිශානති ප්‍රවණතාව තහවුරු වේ`;
    if (adxFavorsRise) {
      riseReasonsEn.push(msgEn);
      riseReasonsSi.push(msgSi);
    } else {
      fallReasonsEn.push(msgEn);
      fallReasonsSi.push(msgSi);
    }
  } else if (price.adx >= 20) {
    if (riseScore >= fallScore) riseScore += 5;
    else fallScore += 5;
  } else if (price.regime === "SIDEWAYS_CHOPPY" || price.adx < 16) {
    riseScore -= 14;
    fallScore -= 14;
    warningsEn.push(
      `Low trend strength (ADX ${price.adx.toFixed(1)}, ${price.regime}) — choppy whipsaw risk`
    );
    warningsSi.push(
      `ප්‍රවණතා ශක්තිය අඩුයි (ADX ${price.adx.toFixed(1)}) — sideways වෙළඳපොල උගුල් අවදානම`
    );
  }

  // Capture pure trend bias before RSI Trap / Volatility / MTF penalties
  const trendDiff = Math.abs(riseScore - fallScore);
  const tentativeDir: RiseFallDirection =
    trendDiff >= 8
      ? riseScore > fallScore
        ? "RISE"
        : "FALL"
      : price.emaAlignment === "BULLISH"
        ? "RISE"
        : price.emaAlignment === "BEARISH"
          ? "FALL"
          : "NEUTRAL";

  // 5. Strict RSI Overbought (>65) / Oversold (<35) Pullback Trap Filter
  // Healthy zone for RISE is RSI 46-64, for FALL 36-54. In the neutral
  // overlap (46-54) RSI favors neither direction, so each side gets
  // half credit (+6) instead of both gaining the full +12. That keeps
  // the rise/fall difference (and therefore direction) exactly as
  // before, but stops the overlap inflating the top indicatorScore by
  // 6 points toward the 56/62/76 gating thresholds.
  const rsiNeutralOverlap = price.rsi >= 46 && price.rsi <= 54;
  const rsiHealthyPoints = rsiNeutralOverlap ? 6 : 12;
  let riseRsiTrap = false;
  let fallRsiTrap = false;
  if (price.rsi >= 46 && price.rsi <= 64) {
    riseScore += rsiHealthyPoints;
    riseReasonsEn.push(
      rsiNeutralOverlap
        ? `Neutral RSI (${price.rsi.toFixed(1)}) — favors neither direction`
        : `Healthy RSI (${price.rsi.toFixed(1)}) with clean headroom below 65`
    );
    riseReasonsSi.push(
      rsiNeutralOverlap
        ? `RSI (${price.rsi.toFixed(1)}) මධ්‍යස්ථයි — දිශාවක් තෝරා නැත`
        : `RSI (${price.rsi.toFixed(1)}) සෞඛ්‍ය සම්පන්න මට්ටමක පවතී`
    );
  } else if (price.rsi > 65) {
    riseRsiTrap = true;
    riseScore -= price.rsi > 70 ? 26 : 16;
  }

  if (price.rsi <= 54 && price.rsi >= 36) {
    fallScore += rsiHealthyPoints;
    fallReasonsEn.push(
      rsiNeutralOverlap
        ? `Neutral RSI (${price.rsi.toFixed(1)}) — favors neither direction`
        : `Healthy RSI (${price.rsi.toFixed(1)}) with clean headroom above 35`
    );
    fallReasonsSi.push(
      rsiNeutralOverlap
        ? `RSI (${price.rsi.toFixed(1)}) මධ්‍යස්ථයි — දිශාවක් තෝරා නැත`
        : `RSI (${price.rsi.toFixed(1)}) පහළ යෑමට සුදුසු මට්ටමක පවතී`
    );
  } else if (price.rsi < 35) {
    fallRsiTrap = true;
    fallScore -= price.rsi < 30 ? 26 : 16;
  }

  // 6. Category-Specific & Volatility Expansion (ATR/BB) Filters
  let volatilitySkipped = false;
  if (price.bbWidth > 0.018 || price.spikeCount60 >= 3) {
    volatilitySkipped = true;
    riseScore -= 22;
    fallScore -= 22;
    warningsEn.push(
      `Extreme volatility detected (BB ${(price.bbWidth * 100).toFixed(2)}%, ${price.spikeCount60} spikes) — signal skipped`
    );
    warningsSi.push(
      `වෙළඳපොල අධික ලෙස අස්ථාවරයි (BB ${(price.bbWidth * 100).toFixed(2)}%) — ආරක්ෂාව සඳහා මඟහරින්න`
    );
  }

  if (meta.group === "JUMP") {
    if (
      price.bbWidth > 0.011 ||
      price.spikeCount60 >= 2 ||
      price.bbPosition === "OUTSIDE"
    ) {
      volatilitySkipped = true;
      riseScore -= 18;
      fallScore -= 18;
      warningsEn.push(
        "Jump Index volatility spike/expansion — high risk of sudden opposite jump"
      );
      warningsSi.push(
        "Jump Index හි හදිසි පැනීම් අවදානම වැඩියි — පරිස්සම් වන්න"
      );
    }
  } else if (meta.group === "BOOM_CRASH") {
    if (meta.symbol.startsWith("BOOM")) {
      fallScore -= 14;
      warningsEn.push(
        "BOOM Index has asymmetric upward spikes — FALL trades carry spike-against risk"
      );
      warningsSi.push(
        "BOOM Index වල හදිසි ඉහළ පැනීම් ඇති බැවින් FALL අවදානම් සහගතයි"
      );
    } else if (meta.symbol.startsWith("CRASH")) {
      riseScore -= 14;
      warningsEn.push(
        "CRASH Index has asymmetric downward drops — RISE trades carry sudden-drop risk"
      );
      warningsSi.push(
        "CRASH Index වල හදිසි පහළ වැටීම් ඇති බැවින් RISE අවදානම් සහගතයි"
      );
    }
  }

  let rsiTrapWarning = false;
  if (tentativeDir === "RISE" && riseRsiTrap) {
    rsiTrapWarning = true;
    warningsEn.push(
      `⚠️ Overbought (RSI ${price.rsi.toFixed(1)} > 65) — Wait for pullback before entering RISE`
    );
    warningsSi.push(
      `⚠️ Overbought (RSI ${price.rsi.toFixed(1)} > 65) — Pullback එකක් එනකම් ඉන්න`
    );
  } else if (tentativeDir === "FALL" && fallRsiTrap) {
    rsiTrapWarning = true;
    warningsEn.push(
      `⚠️ Oversold (RSI ${price.rsi.toFixed(1)} < 35) — Wait for bounce before entering FALL`
    );
    warningsSi.push(
      `⚠️ Oversold (RSI ${price.rsi.toFixed(1)} < 35) — Bounce එකක් එනකම් ඉන්න`
    );
  }

  // 7. Multi-Timeframe (MTF) EMA 50 Confirmation
  let mtfConfirmed: boolean | null = null;
  let htfSummary: string | undefined;
  if (htfContext && tentativeDir !== "NEUTRAL") {
    htfSummary = `${htfContext.htfLabelEn}: ${htfContext.htfEmaAlignment}`;
    mtfConfirmed =
      tentativeDir === "RISE"
        ? htfContext.htfEmaAlignment === "BULLISH" || htfContext.htfAboveEma50
        : htfContext.htfEmaAlignment === "BEARISH" ||
          !htfContext.htfAboveEma50;

    if (mtfConfirmed) {
      if (tentativeDir === "RISE") riseScore += 8;
      else fallScore += 8;
      const mtfMsgEn = `MTF Confirmed: ${htfContext.htfLabelEn} EMA50 supports ${tentativeDir}`;
      const mtfMsgSi = `MTF තහවුරුයි: ${htfContext.htfLabelSi} EMA50 එකම දිශාවට පවතී`;
      // Only the supported direction gets this reason; adding it to both
      // lists let a FALL signal display "supports RISE" (and vice versa)
      // if the final direction flipped after later penalties.
      if (tentativeDir === "RISE") {
        riseReasonsEn.push(mtfMsgEn);
        riseReasonsSi.push(mtfMsgSi);
      } else {
        fallReasonsEn.push(mtfMsgEn);
        fallReasonsSi.push(mtfMsgSi);
      }
    } else {
      if (tentativeDir === "RISE") riseScore -= 16;
      else fallScore -= 16;
      warningsEn.push(
        `⚠️ MTF Conflict: ${htfContext.htfLabelEn} EMA50 opposes ${tentativeDir}`
      );
      warningsSi.push(
        `⚠️ ඉහළ කාල රාමුව (${htfContext.htfLabelSi}) මෙම දිශාවට විරුද්ධයි`
      );
    }
  }

  let clampedRise = Math.min(90, Math.max(10, Math.round(riseScore)));
  let clampedFall = Math.min(90, Math.max(10, Math.round(fallScore)));
  if (rsiTrapWarning || volatilitySkipped) {
    clampedRise = Math.min(68, clampedRise);
    clampedFall = Math.min(68, clampedFall);
  }

  const diff = Math.abs(clampedRise - clampedFall);
  const topScore = Math.max(clampedRise, clampedFall);

  let direction: RiseFallDirection = "NEUTRAL";
  if (!volatilitySkipped && diff >= 10 && topScore >= 56) {
    direction = clampedRise > clampedFall ? "RISE" : "FALL";
  }

  // Raw indicator score drives ranking/gating (unchanged behavior);
  // displayed confidence is the shrunk, capped estimate derived from it.
  const indicatorScore =
    direction === "NEUTRAL" ? Math.min(58, topScore) : topScore;
  const confidence = confidenceFromIndicatorScore(indicatorScore);
  const signalStrength10 = Math.max(
    1,
    Math.min(10, Math.round(indicatorScore / 9))
  );

  // Strict Strong Signal gating: requires no RSI trap, no volatility skip, and MTF agreement (when available)
  const canBeStrong =
    direction !== "NEUTRAL" &&
    indicatorScore >= 76 &&
    !rsiTrapWarning &&
    !volatilitySkipped &&
    mtfConfirmed !== false;

  const strength: RiseFallStrength =
    direction === "NEUTRAL" || indicatorScore < 62 || volatilitySkipped
      ? "WAIT"
      : canBeStrong
        ? "STRONG_SIGNAL"
        : "MODERATE_SIGNAL";

  const reasonsEn =
    direction === "RISE"
      ? riseReasonsEn
      : direction === "FALL"
        ? fallReasonsEn
        : ["Mixed / risky setup — wait for cleaner directional confirmation"];
  const reasonsSi =
    direction === "RISE"
      ? riseReasonsSi
      : direction === "FALL"
        ? fallReasonsSi
        : [
            "සංඥා මිශ්‍රයි හෝ අවදානම් සහගතයි — පැහැදිලි දිශාවක් එනතුරු රැඳෙන්න",
          ];

  const recent = price.recentPrices;
  const recentHigh = recent.length > 0 ? Math.max(...recent) : price.lastPrice;
  const recentLow = recent.length > 0 ? Math.min(...recent) : price.lastPrice;
  const range = recentHigh - recentLow;
  const posInRange =
    range > 0 ? (price.lastPrice - recentLow) / range : 0.5;
  const nearSR =
    direction === "RISE"
      ? posInRange >= 0.9 ||
        price.bbPosition === "UPPER_TOUCH" ||
        price.bbPosition === "OUTSIDE"
      : direction === "FALL"
        ? posInRange <= 0.1 ||
          price.bbPosition === "LOWER_TOUCH" ||
          price.bbPosition === "OUTSIDE"
        : false;

  return {
    symbol: meta.symbol,
    marketName: meta.name,
    marketNameSi: meta.nameSi,
    group: meta.group,
    timeframe: customDuration ? "custom" : tfCfg.id,
    durationValue: resolvedDurationValue,
    durationUnit: resolvedDurationUnit,
    direction,
    contractType: direction === "FALL" ? "PUT" : "CALL",
    confidence,
    indicatorScore,
    signalStrength10,
    riseScore: clampedRise,
    fallScore: clampedFall,
    strength,
    lastPrice: price.lastPrice,
    sampleCount: price.tickCount,
    emaAlignment: price.emaAlignment,
    macdSlope: price.macdSlope,
    macdHistogram: price.macdHistogram,
    adx: price.adx,
    rsi: price.rsi,
    lrAngle: price.lrAngle,
    bbPosition: price.bbPosition,
    bbWidth: price.bbWidth,
    regime: price.regime,
    spikeCount: price.spikeCount60,
    rsiTrapWarning,
    volatilitySkipped,
    nearSR,
    mtfConfirmed,
    htfSummary,
    recentSeries: price.recentPrices,
    recentUpperBand: price.recentUpperBand,
    recentMiddleBand: price.recentMiddleBand,
    recentLowerBand: price.recentLowerBand,
    reasonsEn,
    reasonsSi,
    warningsEn,
    warningsSi,
  };
}

export function evaluateRiseFallFromCandles(
  meta: MarketMeta,
  candles: readonly RiseFallCandle[],
  timeframe: RiseFallTimeframe,
  customDuration?: CustomDurationSpec,
  htfContext?: HigherTimeframeContext
): RiseFallMarketSignal {
  const ticks: TickPoint[] = candles.map((c) => ({
    symbol: meta.symbol,
    quote: c.close,
    epoch: c.epoch,
    pipSize: meta.defaultPipSize,
    lastDigit: 0,
  }));
  const priceState = computePriceMetrics(meta.symbol, ticks);
  return evaluateRiseFallFromPrice(
    meta,
    priceState,
    timeframe,
    customDuration,
    htfContext
  );
}

export function analyzeRiseFallMarketsFromSnapshots(
  snapshots: readonly MarketSnapshot[],
  customDuration?: CustomDurationSpec,
  htfMap?: Map<string, HigherTimeframeContext>
): RiseFallMarketSignal[] {
  const signals: RiseFallMarketSignal[] = [];
  for (const snap of snapshots) {
    const meta = MARKET_MAP[snap.symbol] ?? {
      symbol: snap.symbol,
      name: snap.name,
      nameSi: snap.nameSi,
      group: snap.group,
      defaultPipSize: 2,
    };
    signals.push(
      evaluateRiseFallFromPrice(
        meta,
        snap.price,
        customDuration ? "custom" : "10t",
        customDuration,
        htfMap?.get(snap.symbol)
      )
    );
  }
  return rankRiseFallSignals(signals);
}

export function rankRiseFallSignals(
  signals: readonly RiseFallMarketSignal[]
): RiseFallMarketSignal[] {
  return [...signals].sort((a, b) => {
    const aActive = a.direction !== "NEUTRAL" && !a.volatilitySkipped ? 1 : 0;
    const bActive = b.direction !== "NEUTRAL" && !b.volatilitySkipped ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    // MTF-conflict signals rank below confirmed/unchecked ones, so a
    // "Conflict" card cannot sit at #1 above MTF-confirmed signals.
    const aConflict = a.mtfConfirmed === false ? 1 : 0;
    const bConflict = b.mtfConfirmed === false ? 1 : 0;
    if (aConflict !== bConflict) return aConflict - bConflict;
    if (a.strength !== b.strength) {
      const rank = { STRONG_SIGNAL: 3, MODERATE_SIGNAL: 2, WAIT: 1 };
      return rank[b.strength] - rank[a.strength];
    }
    // Rank by raw indicator score (confidence is a shrunk display value;
    // fall back to it for signals serialized before indicatorScore existed).
    return (b.indicatorScore ?? b.confidence) - (a.indicatorScore ?? a.confidence);
  });
}

export interface HistoricalPatternMatchSample {
  epoch: number;
  entryPrice: number;
  exitPrice: number;
  changePct: number;
  won: boolean;
}

export interface HistoricalPatternStats {
  symbol: string;
  direction: RiseFallDirection;
  durationLabel: string;
  samplesAnalyzed: number;
  matchedOccurrences: number;
  wins: number;
  losses: number;
  winRatePct: number;
  avgMovePct: number;
  recentMatches: HistoricalPatternMatchSample[];
}

export function findHistoricalRiseFallMatches(params: {
  targetSignal: RiseFallMarketSignal;
  meta: MarketMeta;
  series: readonly { epoch: number; close: number }[];
  lookaheadSteps: number;
  durationLabel: string;
}): HistoricalPatternStats {
  const { targetSignal, meta, series, lookaheadSteps, durationLabel } = params;
  const safeLookahead = Math.max(1, Math.round(lookaheadSteps));
  const minWindow = 55;

  if (
    targetSignal.direction === "NEUTRAL" ||
    series.length < minWindow + safeLookahead + 1
  ) {
    return {
      symbol: meta.symbol,
      direction: targetSignal.direction,
      durationLabel,
      samplesAnalyzed: series.length,
      matchedOccurrences: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      avgMovePct: 0,
      recentMatches: [],
    };
  }

  const step = Math.max(2, Math.min(safeLookahead, 5));
  const samples: HistoricalPatternMatchSample[] = [];
  let moveSum = 0;

  for (let i = minWindow; i < series.length - safeLookahead; i += step) {
    const windowSlice = series.slice(Math.max(0, i - 70), i + 1);
    const ticks: TickPoint[] = windowSlice.map((p) => ({
      symbol: meta.symbol,
      quote: p.close,
      epoch: p.epoch,
      pipSize: meta.defaultPipSize,
      lastDigit: 0,
    }));
    const price = computePriceMetrics(meta.symbol, ticks);
    const evalSig = evaluateRiseFallFromPrice(
      meta,
      price,
      targetSignal.timeframe
    );

    const directionMatch = evalSig.direction === targetSignal.direction;
    const trendMatch =
      evalSig.emaAlignment === targetSignal.emaAlignment ||
      evalSig.indicatorScore >= 64;

    if (directionMatch && trendMatch) {
      const entryPrice = series[i].close;
      const exitPrice = series[i + safeLookahead].close;
      const changePct =
        entryPrice !== 0 ? ((exitPrice - entryPrice) / entryPrice) * 100 : 0;
      const won =
        targetSignal.direction === "RISE"
          ? exitPrice > entryPrice
          : exitPrice < entryPrice;

      moveSum += changePct;
      samples.push({
        epoch: series[i].epoch,
        entryPrice,
        exitPrice,
        changePct: Number(changePct.toFixed(3)),
        won,
      });
    }
  }

  const wins = samples.filter((s) => s.won).length;
  const losses = samples.length - wins;
  return {
    symbol: meta.symbol,
    direction: targetSignal.direction,
    durationLabel,
    samplesAnalyzed: series.length,
    matchedOccurrences: samples.length,
    wins,
    losses,
    winRatePct:
      samples.length > 0
        ? Number(((wins / samples.length) * 100).toFixed(1))
        : 0,
    avgMovePct:
      samples.length > 0 ? Number((moveSum / samples.length).toFixed(3)) : 0,
    recentMatches: samples.slice(-10).reverse(),
  };
}

export { MARKETS as ALL_RISE_FALL_MARKETS };

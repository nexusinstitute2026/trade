import type { PriceState, TickPoint } from "./types";

function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const result = new Array<number>(values.length);
  result[0] = values[0];
  for (let i = 1; i < values.length; i++) {
    result[i] = values[i] * k + result[i - 1] * (1 - k);
  }
  return result;
}

function computeRsi(values: number[], period = 14): number {
  if (values.length < period + 1) return 50;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/**
 * Tick-level ADX(14) adapted from directional movement of consecutive tick moves.
 */
function computeAdx(values: number[], period = 14): number {
  if (values.length < period * 2 + 2) return 18;
  const trList: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];

  for (let i = 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    trList.push(Math.abs(diff) || 1e-9);
    plusDm.push(diff > 0 ? diff : 0);
    minusDm.push(diff < 0 ? Math.abs(diff) : 0);
  }

  let smoothTr = trList.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothPlus = plusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinus = minusDm.slice(0, period).reduce((a, b) => a + b, 0);

  const dxValues: number[] = [];
  for (let i = period; i < trList.length; i++) {
    smoothTr = smoothTr - smoothTr / period + trList[i];
    smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
    smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];

    const plusDi = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const minusDi = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    const sum = plusDi + minusDi;
    const dx = sum > 0 ? (Math.abs(plusDi - minusDi) / sum) * 100 : 0;
    dxValues.push(dx);
  }

  if (dxValues.length === 0) return 18;
  const recentDx = dxValues.slice(-period);
  return recentDx.reduce((a, b) => a + b, 0) / recentDx.length;
}

function computeBollinger(
  values: number[],
  period = 20,
  numStd = 2
): {
  upper: number[];
  middle: number[];
  lower: number[];
  lastUpper: number;
  lastMiddle: number;
  lastLower: number;
  bbWidth: number;
} {
  if (values.length === 0) {
    return {
      upper: [],
      middle: [],
      lower: [],
      lastUpper: 0,
      lastMiddle: 0,
      lastLower: 0,
      bbWidth: 0,
    };
  }
  const upper: number[] = [];
  const middle: number[] = [];
  const lower: number[] = [];

  for (let i = 0; i < values.length; i++) {
    const start = Math.max(0, i - period + 1);
    const slice = values.slice(start, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance =
      slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / slice.length;
    const std = Math.sqrt(variance);
    middle.push(mean);
    upper.push(mean + numStd * std);
    lower.push(mean - numStd * std);
  }

  const lastUpper = upper[upper.length - 1];
  const lastMiddle = middle[middle.length - 1];
  const lastLower = lower[lower.length - 1];
  const bbWidth = lastMiddle !== 0 ? (lastUpper - lastLower) / lastMiddle : 0;

  return { upper, middle, lower, lastUpper, lastMiddle, lastLower, bbWidth };
}

function computeLinearRegressionAngle(values: number[]): number {
  const n = values.length;
  if (n < 5) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  const base = values[0] || 1;

  for (let i = 0; i < n; i++) {
    // Normalize y as percentage change * 1000 so angle is scale-independent across indices
    const y = ((values[i] - base) / base) * 1000;
    sumX += i;
    sumY += y;
    sumXY += i * y;
    sumXX += i * i;
  }

  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return 0;
  const slope = (n * sumXY - sumX * sumY) / denom;
  return (Math.atan(slope) * 180) / Math.PI;
}

export function computePriceMetrics(
  symbol: string,
  ticks: readonly TickPoint[]
): PriceState {
  const quotes = ticks.map((t) => t.quote);
  const tickCount = quotes.length;
  const lastPrice = tickCount > 0 ? quotes[tickCount - 1] : 0;

  if (tickCount < 5) {
    return {
      symbol,
      lastPrice,
      tickCount,
      ema9: lastPrice,
      ema21: lastPrice,
      ema50: lastPrice,
      emaAlignment: "MIXED",
      macd: 0,
      macdSignal: 0,
      macdHistogram: 0,
      macdSlope: "FLAT",
      adx: 0,
      rsi: 50,
      bbUpper: lastPrice,
      bbMiddle: lastPrice,
      bbLower: lastPrice,
      bbPosition: "INSIDE",
      bbWidth: 0,
      returnStdDev: 0,
      spikeCount60: 0,
      lrAngle: 0,
      regime: "STABLE_RANGE",
      recentPrices: quotes.slice(-50),
      recentUpperBand: quotes.slice(-50),
      recentMiddleBand: quotes.slice(-50),
      recentLowerBand: quotes.slice(-50),
    };
  }

  const ema9Series = computeEmaSeries(quotes, 9);
  const ema21Series = computeEmaSeries(quotes, 21);
  const ema50Series = computeEmaSeries(quotes, 50);

  const ema9 = ema9Series[ema9Series.length - 1];
  const ema21 = ema21Series[ema21Series.length - 1];
  const ema50 = ema50Series[ema50Series.length - 1];

  let emaAlignment: PriceState["emaAlignment"] = "MIXED";
  if (ema9 > ema21 && ema21 > ema50) emaAlignment = "BULLISH";
  else if (ema9 < ema21 && ema21 < ema50) emaAlignment = "BEARISH";

  // MACD (12, 26, 9)
  const ema12 = computeEmaSeries(quotes, 12);
  const ema26 = computeEmaSeries(quotes, 26);
  const macdLine = ema12.map((v, idx) => v - ema26[idx]);
  const signalLine = computeEmaSeries(macdLine, 9);
  const macd = macdLine[macdLine.length - 1];
  const macdSignal = signalLine[signalLine.length - 1];
  const macdHistogram = macd - macdSignal;
  const prevMacd =
    macdLine.length >= 3 ? macdLine[macdLine.length - 3] : macdLine[0];
  const macdDelta = macd - prevMacd;
  const threshold = Math.max(Math.abs(lastPrice) * 1e-6, 1e-7);
  const macdSlope: PriceState["macdSlope"] =
    macdDelta > threshold ? "UP" : macdDelta < -threshold ? "DOWN" : "FLAT";

  const adx = computeAdx(quotes, 14);
  const rsi = computeRsi(quotes, 14);
  const bb = computeBollinger(quotes, 20, 2);

  let bbPosition: PriceState["bbPosition"] = "INSIDE";
  const bandRange = bb.lastUpper - bb.lastLower;
  const edgeMargin = bandRange * 0.08;
  if (lastPrice > bb.lastUpper || lastPrice < bb.lastLower) {
    bbPosition = "OUTSIDE";
  } else if (lastPrice >= bb.lastUpper - edgeMargin) {
    bbPosition = "UPPER_TOUCH";
  } else if (lastPrice <= bb.lastLower + edgeMargin) {
    bbPosition = "LOWER_TOUCH";
  }

  // Rolling tick returns & spike detection (> 2.5 SD in last 60 ticks)
  const returns: number[] = [];
  for (let i = 1; i < quotes.length; i++) {
    const prev = quotes[i - 1] || 1;
    returns.push((quotes[i] - prev) / prev);
  }
  const returnMean =
    returns.reduce((a, b) => a + b, 0) / Math.max(1, returns.length);
  const returnVar =
    returns.reduce((acc, r) => acc + (r - returnMean) ** 2, 0) /
    Math.max(1, returns.length);
  const returnStdDev = Math.sqrt(returnVar);

  const last60Returns = returns.slice(-60);
  let spikeCount60 = 0;
  if (returnStdDev > 0) {
    for (const r of last60Returns) {
      if (Math.abs(r - returnMean) > 2.5 * returnStdDev) {
        spikeCount60++;
      }
    }
  }

  const lrAngle = computeLinearRegressionAngle(quotes.slice(-50));

  let regime: PriceState["regime"] = "SIDEWAYS_CHOPPY";
  if (spikeCount60 >= 3 || bbPosition === "OUTSIDE") {
    regime = "VOLATILE";
  } else if (emaAlignment === "BULLISH" && adx >= 24 && lrAngle > 2) {
    regime = "STRONG_UPTREND";
  } else if (emaAlignment === "BEARISH" && adx >= 24 && lrAngle < -2) {
    regime = "STRONG_DOWNTREND";
  } else if (
    bbPosition === "INSIDE" &&
    spikeCount60 === 0 &&
    adx < 22 &&
    Math.abs(lrAngle) <= 4
  ) {
    regime = "STABLE_RANGE";
  }

  return {
    symbol,
    lastPrice,
    tickCount,
    ema9,
    ema21,
    ema50,
    emaAlignment,
    macd,
    macdSignal,
    macdHistogram,
    macdSlope,
    adx,
    rsi,
    bbUpper: bb.lastUpper,
    bbMiddle: bb.lastMiddle,
    bbLower: bb.lastLower,
    bbPosition,
    bbWidth: bb.bbWidth,
    returnStdDev,
    spikeCount60,
    lrAngle,
    regime,
    recentPrices: quotes.slice(-50),
    recentUpperBand: bb.upper.slice(-50),
    recentMiddleBand: bb.middle.slice(-50),
    recentLowerBand: bb.lower.slice(-50),
  };
}

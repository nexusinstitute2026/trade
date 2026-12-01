import type { DigitState, DigitWindow, TickPoint } from "./types";

function computeWindow(digits: readonly number[], windowSize: number): DigitWindow {
  const slice = digits.slice(-windowSize);
  const sampleCount = slice.length;
  const counts: Record<number, number> = {
    0: 0,
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    8: 0,
    9: 0,
  };

  let evenCount = 0;
  let oddCount = 0;

  for (const d of slice) {
    if (d >= 0 && d <= 9) {
      counts[d] = (counts[d] ?? 0) + 1;
      if (d % 2 === 0) evenCount++;
      else oddCount++;
    }
  }

  const freq: Record<number, number> = {};
  let hottestDigit = 0;
  let hottestPct = -1;
  let coldestDigit = 0;
  let coldestPct = 2;

  for (let d = 0; d <= 9; d++) {
    const pct = sampleCount > 0 ? counts[d] / sampleCount : 0.1;
    freq[d] = pct;
    if (pct > hottestPct) {
      hottestPct = pct;
      hottestDigit = d;
    }
    if (pct < coldestPct) {
      coldestPct = pct;
      coldestDigit = d;
    }
  }

  const evenPct = sampleCount > 0 ? evenCount / sampleCount : 0.5;
  const oddPct = sampleCount > 0 ? oddCount / sampleCount : 0.5;
  const parityImbalance = Math.abs(evenPct - 0.5) * 2;

  const over0 = freq[1] + freq[2] + freq[3] + freq[4] + freq[5] + freq[6] + freq[7] + freq[8] + freq[9];
  const over1 = freq[2] + freq[3] + freq[4] + freq[5] + freq[6] + freq[7] + freq[8] + freq[9];
  const over2 = freq[3] + freq[4] + freq[5] + freq[6] + freq[7] + freq[8] + freq[9];
  const over3 = freq[4] + freq[5] + freq[6] + freq[7] + freq[8] + freq[9];

  const under6 = freq[0] + freq[1] + freq[2] + freq[3] + freq[4] + freq[5];
  const under7 = freq[0] + freq[1] + freq[2] + freq[3] + freq[4] + freq[5] + freq[6];
  const under8 = freq[0] + freq[1] + freq[2] + freq[3] + freq[4] + freq[5] + freq[6] + freq[7];
  const under9 = freq[0] + freq[1] + freq[2] + freq[3] + freq[4] + freq[5] + freq[6] + freq[7] + freq[8];

  const low12 = freq[1] + freq[2];
  const high89 = freq[8] + freq[9];

  return {
    windowSize,
    sampleCount,
    freq,
    counts,
    hottestDigit,
    hottestPct,
    coldestDigit,
    coldestPct,
    evenPct,
    oddPct,
    parityImbalance,
    overHitRate: {
      0: over0,
      1: over1,
      2: over2,
      3: over3,
    },
    underHitRate: {
      6: under6,
      7: under7,
      8: under8,
      9: under9,
    },
    tailCompare: {
      low12,
      high89,
    },
  };
}

function computeNormalizedEntropy(freq: Record<number, number>): number {
  let entropy = 0;
  for (let d = 0; d <= 9; d++) {
    const p = freq[d] ?? 0;
    if (p > 0) {
      entropy -= p * Math.log2(p);
    }
  }
  const maxEntropy = Math.log2(10);
  return maxEntropy > 0 ? Math.min(1, Math.max(0, entropy / maxEntropy)) : 1;
}

export function computeDigitMetrics(
  symbol: string,
  ticks: readonly TickPoint[]
): DigitState {
  const digits = ticks.map((t) => t.lastDigit);
  const lastDigit = digits.length > 0 ? digits[digits.length - 1] : 0;

  const w30 = computeWindow(digits, 30);
  const w50 = computeWindow(digits, 50);
  const w100 = computeWindow(digits, 100);

  // Consecutive parity streak from the newest tick backwards
  let parityLength = 0;
  const lastParity: "EVEN" | "ODD" = lastDigit % 2 === 0 ? "EVEN" : "ODD";
  for (let i = digits.length - 1; i >= 0; i--) {
    const p = digits[i] % 2 === 0 ? "EVEN" : "ODD";
    if (p === lastParity) parityLength++;
    else break;
  }

  // Consecutive identical digit streak from newest tick backwards
  let digitStreakLen = 0;
  for (let i = digits.length - 1; i >= 0; i--) {
    if (digits[i] === lastDigit) digitStreakLen++;
    else break;
  }

  // Repeat rate in last 60 ticks
  const last60 = digits.slice(-60);
  let repeats = 0;
  for (let i = 1; i < last60.length; i++) {
    if (last60[i] === last60[i - 1]) repeats++;
  }
  const repeatRate = last60.length > 1 ? repeats / (last60.length - 1) : 0;

  // Triple repeat rate in last 100 ticks
  const last100 = digits.slice(-100);
  let tripleRepeats = 0;
  for (let i = 2; i < last100.length; i++) {
    if (last100[i] === last100[i - 1] && last100[i - 1] === last100[i - 2]) {
      tripleRepeats++;
    }
  }
  const tripleRepeatRate =
    last100.length > 2 ? tripleRepeats / (last100.length - 2) : 0;

  const distributionEntropy = computeNormalizedEntropy(w50.freq);

  return {
    symbol,
    lastDigit,
    recentDigits: digits.slice(-30),
    windows: { w30, w50, w100 },
    consecutiveParityStreak: {
      parity: lastParity,
      length: parityLength,
    },
    consecutiveDigitStreak: {
      digit: lastDigit,
      length: digitStreakLen,
    },
    repeatRate,
    tripleRepeatRate,
    distributionEntropy,
  };
}

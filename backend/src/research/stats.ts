import {
  CONTRACT_EST_PAYOUT_PROFIT_MULT,
  OVER_UNDER_CONTRACTS,
  type OverUnderContractName,
} from "@profithub/shared";

// Lanczos approximation coefficients (g = 7, n = 9) for double-precision lgamma
const LANCZOS_G = 7;
const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];
const LOG_SQRT_2PI = 0.5 * Math.log(2 * Math.PI);

// Exact log(n!) cache for small integers n = 0..256 to eliminate rounding on small N
const SMALL_FACT_MAX = 256;
const LOG_FACT_TABLE = new Float64Array(SMALL_FACT_MAX + 1);
for (let i = 1; i <= SMALL_FACT_MAX; i++) {
  LOG_FACT_TABLE[i] = LOG_FACT_TABLE[i - 1] + Math.log(i);
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Natural logarithm of the Gamma function ln(Gamma(z)).
 * Exact to ~1e-15 relative accuracy across small and very large inputs.
 */
export function lgamma(z: number): number {
  if (!Number.isFinite(z)) return Number.POSITIVE_INFINITY;
  if (z <= 0 && Number.isInteger(z)) return Number.POSITIVE_INFINITY;
  if (z === 1 || z === 2) return 0;
  if (Number.isInteger(z) && z > 0 && z - 1 <= SMALL_FACT_MAX) {
    return LOG_FACT_TABLE[z - 1];
  }
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  }
  const zm1 = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i] / (zm1 + i);
  }
  const t = zm1 + LANCZOS_G + 0.5;
  return LOG_SQRT_2PI + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

function logFactorial(n: number): number {
  if (n <= SMALL_FACT_MAX && Number.isInteger(n) && n >= 0) {
    return LOG_FACT_TABLE[n];
  }
  return lgamma(n + 1);
}

/**
 * Natural log of the Binomial(n, p) PMF at k.
 */
export function logBinomialPmf(k: number, n: number, p: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0 || k < 0 || k > n) {
    return Number.NEGATIVE_INFINITY;
  }
  if (p <= 0) return k === 0 ? 0 : Number.NEGATIVE_INFINITY;
  if (p >= 1) return k === n ? 0 : Number.NEGATIVE_INFINITY;

  return (
    logFactorial(n) -
    logFactorial(k) -
    logFactorial(n - k) +
    k * Math.log(p) +
    (n - k) * Math.log1p(-p)
  );
}

export function binomialPmf(k: number, n: number, p: number): number {
  const lp = logBinomialPmf(k, n, p);
  return lp === Number.NEGATIVE_INFINITY ? 0 : Math.exp(lp);
}

/**
 * Normal-approximation z-score for observed wins out of trades against pNull.
 */
export function zScore(wins: number, trades: number, pNull: number): number {
  if (trades <= 0 || !Number.isFinite(pNull) || pNull <= 0 || pNull >= 1) {
    return 0;
  }
  const pHat = wins / trades;
  const se = Math.sqrt((pNull * (1 - pNull)) / trades);
  if (se <= 0 || !Number.isFinite(se)) return 0;
  return (pHat - pNull) / se;
}

/**
 * Sum Binomial(n, p) PMF from kStart down to 0, stopping early once terms become
 * negligible (< 1e-17 * runningSum). Precondition: kStart <= mode so PMF decreases as k -> 0.
 */
function sumLowerTailDown(kStart: number, n: number, p: number): number {
  if (kStart < 0) return 0;
  if (kStart >= n) return 1;
  const logP0 = logBinomialPmf(kStart, n, p);
  if (logP0 < -745) return 0;

  const oddsInv = (1 - p) / p;
  let term = 1.0;
  let sum = 1.0;
  for (let k = kStart; k > 0; k--) {
    // P(k-1) / P(k) = k / (n - k + 1) * ((1 - p) / p)
    if ((k & 511) === 0) {
      const lp = logBinomialPmf(k - 1, n, p);
      term = Math.exp(lp - logP0);
    } else {
      term *= (k / (n - k + 1)) * oddsInv;
    }
    sum += term;
    if (term <= sum * 1e-17) break;
  }
  return clamp01(Math.exp(logP0) * sum);
}

/**
 * Sum Binomial(n, p) PMF from kStart up to n, stopping early once terms become
 * negligible (< 1e-17 * runningSum). Precondition: kStart >= mode so PMF decreases as k -> n.
 */
function sumUpperTailUp(kStart: number, n: number, p: number): number {
  if (kStart <= 0) return 1;
  if (kStart > n) return 0;
  const logP0 = logBinomialPmf(kStart, n, p);
  if (logP0 < -745) return 0;

  const odds = p / (1 - p);
  let term = 1.0;
  let sum = 1.0;
  for (let k = kStart; k < n; k++) {
    // P(k+1) / P(k) = (n - k) / (k + 1) * (p / (1 - p))
    if ((k & 511) === 0) {
      const lp = logBinomialPmf(k + 1, n, p);
      term = Math.exp(lp - logP0);
    } else {
      term *= ((n - k) / (k + 1)) * odds;
    }
    sum += term;
    if (term <= sum * 1e-17) break;
  }
  return clamp01(Math.exp(logP0) * sum);
}

/**
 * Exact one-sided binomial superiority p-value: P(X >= wins | X ~ Binomial(trades, pNull)).
 * Uses lower-tail complement when wins <= trades * pNull and direct upper-tail sum when wins > trades * pNull.
 */
export function binomialOneSidedGreaterOrEqual(
  wins: number,
  trades: number,
  pNull: number
): number {
  if (trades <= 0) return 1;
  const w = Math.round(wins);
  if (w <= 0) return 1;
  if (w > trades) return 0;
  if (pNull <= 0) return 0;
  if (pNull >= 1) return 1;

  if (w <= trades * pNull) {
    return clamp01(1 - sumLowerTailDown(w - 1, trades, pNull));
  }
  return sumUpperTailUp(w, trades, pNull);
}

/**
 * Exact two-sided binomial p-value:
 * p_two = clamp(sum_{k: P(X=k) <= P(X=W) * (1 + 1e-12)} P(X=k), 0, 1).
 * Runs in O(sqrt(N)) even for N = 10,000,000 via unimodal binary search + tail truncation.
 */
export function binomialTwoSided(
  wins: number,
  trades: number,
  pNull: number
): number {
  if (trades <= 0) return 1;
  const w = Math.round(wins);
  if (w < 0 || w > trades) return 0;
  if (pNull <= 0) return w === 0 ? 1 : 0;
  if (pNull >= 1) return w === trades ? 1 : 0;

  const logPW = logBinomialPmf(w, trades, pNull);
  const threshLogP = logPW + Math.log1p(1e-12);

  // Mode of Binomial(n, p)
  const mode = Math.min(trades, Math.max(0, Math.floor((trades + 1) * pNull)));
  if (logBinomialPmf(mode, trades, pNull) <= threshLogP) {
    return 1;
  }

  let kLeft: number;
  let kRight: number;

  if (w < mode) {
    // Expand right from w in case adjacent values tie within tolerance
    kLeft = w;
    while (
      kLeft + 1 < mode &&
      logBinomialPmf(kLeft + 1, trades, pNull) <= threshLogP
    ) {
      kLeft++;
    }
    // Binary search in [mode, trades] for smallest k with logP(k) <= threshLogP
    let lo = mode;
    let hi = trades;
    while (lo < hi) {
      const mid = lo + ((hi - lo) >> 1);
      if (logBinomialPmf(mid, trades, pNull) <= threshLogP) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    kRight = lo;
    // Check if kRight could actually exceed trades (if even P(trades) > threshLogP)
    if (logBinomialPmf(kRight, trades, pNull) > threshLogP) {
      kRight = trades + 1;
    }
  } else {
    // w > mode
    kRight = w;
    while (
      kRight - 1 > mode &&
      logBinomialPmf(kRight - 1, trades, pNull) <= threshLogP
    ) {
      kRight--;
    }
    // Binary search in [0, mode] for largest k with logP(k) <= threshLogP
    let lo = 0;
    let hi = mode;
    while (lo < hi) {
      const mid = lo + ((hi - lo + 1) >> 1);
      if (logBinomialPmf(mid, trades, pNull) <= threshLogP) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    kLeft = lo;
    if (logBinomialPmf(kLeft, trades, pNull) > threshLogP) {
      kLeft = -1;
    }
  }

  const leftSum = kLeft >= 0 ? sumLowerTailDown(kLeft, trades, pNull) : 0;
  const rightSum = kRight <= trades ? sumUpperTailUp(kRight, trades, pNull) : 0;
  return clamp01(leftSum + rightSum);
}

/**
 * Bonferroni adjusted p-value: min(1, p * m).
 */
export function bonferroni(p: number, m: number): number {
  const safeM = Math.max(1, m);
  return clamp01(Math.max(0, p) * safeM);
}

/**
 * Benjamini-Hochberg FDR adjusted q-values preserving input order.
 */
export function benjaminiHochberg(pValues: readonly number[]): number[] {
  const k = pValues.length;
  if (k === 0) return [];

  const indexed = pValues.map((p, idx) => ({
    idx,
    p: clamp01(p),
  }));
  indexed.sort((a, b) => a.p - b.p);

  const qSorted = new Float64Array(k);
  let minSoFar = 1.0;
  for (let i = k - 1; i >= 0; i--) {
    const rank = i + 1;
    const rawQ = (indexed[i].p * k) / rank;
    if (rawQ < minSoFar) minSoFar = rawQ;
    qSorted[i] = clamp01(minSoFar);
  }

  const out = new Array<number>(k);
  for (let i = 0; i < k; i++) {
    out[indexed[i].idx] = qSorted[i];
  }
  return out;
}

export interface ContractProbabilitySpec {
  p0: number;
  pBe: number;
  profitMult: number;
}

export function getContractBreakEvenProb(
  contract: OverUnderContractName
): ContractProbabilitySpec {
  const spec = OVER_UNDER_CONTRACTS[contract];
  const profitMult = CONTRACT_EST_PAYOUT_PROFIT_MULT[contract];
  const p0 = spec.baselineWinPct / 100;
  const pBe = 1 / (1 + profitMult);
  return { p0, pBe, profitMult };
}

export interface SplitStats {
  trades: number;
  wins: number;
  winPct: number;
  tradesPerDay: number;
  p0: number;
  pBe: number;
  profitMult: number;
  pnlUsd: number;
  zBase: number;
  pOneBase: number;
  pTwoBase: number;
  zBe: number;
  pOneBe: number;
  pTwoBe: number;
}

export function evaluateSplitStats(
  wins: number,
  trades: number,
  contract: OverUnderContractName,
  daysInSplit: number
): SplitStats {
  const { p0, pBe, profitMult } = getContractBreakEvenProb(contract);
  const safeTrades = Math.max(0, Math.round(trades));
  const safeWins = Math.max(0, Math.min(safeTrades, Math.round(wins)));
  const losses = safeTrades - safeWins;

  const winPct = safeTrades > 0 ? (safeWins / safeTrades) * 100 : 0;
  const tradesPerDay = daysInSplit > 0 ? safeTrades / daysInSplit : 0;
  const pnlUsd = safeWins * profitMult - losses;

  return {
    trades: safeTrades,
    wins: safeWins,
    winPct,
    tradesPerDay,
    p0,
    pBe,
    profitMult,
    pnlUsd,
    zBase: zScore(safeWins, safeTrades, p0),
    pOneBase: binomialOneSidedGreaterOrEqual(safeWins, safeTrades, p0),
    pTwoBase: binomialTwoSided(safeWins, safeTrades, p0),
    zBe: zScore(safeWins, safeTrades, pBe),
    pOneBe: binomialOneSidedGreaterOrEqual(safeWins, safeTrades, pBe),
    pTwoBe: binomialTwoSided(safeWins, safeTrades, pBe),
  };
}

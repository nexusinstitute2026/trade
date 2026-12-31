import {
  ALL_OVER_UNDER_CONTRACT_NAMES,
  CONTRACT_EST_PAYOUT_PROFIT_MULT,
  evaluateOverUnderOutcome,
  evaluateRuleOnTicks,
  OVER_UNDER_CONTRACTS,
  OVER_UNDER_MARKETS,
  parseTradingRule,
  type OverUnderContractName,
} from "@profithub/shared";
import {
  benjaminiHochberg,
  binomialOneSidedGreaterOrEqual,
  binomialPmf,
  binomialTwoSided,
  bonferroni,
  evaluateSplitStats,
  getContractBreakEvenProb,
  zScore,
} from "../src/research/stats";
import {
  computeSplitRanges,
  DEFAULT_DATA_90DAY_DIR,
  HOLDOUT_DAYS,
  listAvailableMarkets,
  loadMarketDataset,
  reconstructEpochs,
  SECONDS_PER_DAY,
  TRAIN_DAYS,
  VAL_DAYS,
  type MarketDataset,
} from "../src/research/datasetLoader";
import {
  ATOMIC_CLAUSE_POOL,
  buildAtomicBitmasks,
  buildOutcomeBitmasks,
  evaluateFrozenHoldoutRule,
  evaluateRuleDirectInRange,
  evaluateRuleNonOverlapping,
  getContractDurationIndex,
  popcnt32,
  scoreMaskEveryTick,
  scoreMaskNonOverlapping,
  searchMarketTrainAndVal,
  selectFrozenHoldoutShortlist,
} from "../src/research/bitsetSearch";

/**
 * Exact brute-force Binomial(n, p) PMF via Pascal's triangle in Float64
 * for small n (n <= 40) as an independent reference implementation.
 */
function bruteForceBinomialPmfs(n: number, p: number): number[] {
  const comb: number[][] = [];
  for (let i = 0; i <= n; i++) {
    comb[i] = new Array<number>(i + 1).fill(1);
    for (let j = 1; j < i; j++) {
      comb[i][j] = comb[i - 1][j - 1] + comb[i - 1][j];
    }
  }
  const pmfs = new Array<number>(n + 1);
  for (let k = 0; k <= n; k++) {
    pmfs[k] = comb[n][k] * Math.pow(p, k) * Math.pow(1 - p, n - k);
  }
  return pmfs;
}

function bruteForceOneSidedGe(w: number, n: number, p: number): number {
  const pmfs = bruteForceBinomialPmfs(n, p);
  let sum = 0;
  for (let k = Math.max(0, w); k <= n; k++) {
    sum += pmfs[k];
  }
  return Math.min(1, Math.max(0, sum));
}

function bruteForceTwoSided(w: number, n: number, p: number): number {
  const pmfs = bruteForceBinomialPmfs(n, p);
  const threshold = pmfs[w] * (1 + 1e-12);
  let sum = 0;
  for (let k = 0; k <= n; k++) {
    if (pmfs[k] <= threshold) {
      sum += pmfs[k];
    }
  }
  return Math.min(1, Math.max(0, sum));
}

function isBitSet(mask: Uint32Array, idx: number): boolean {
  return ((mask[idx >>> 5] >>> (idx & 31)) & 1) !== 0;
}

describe("Research Stats, 90-Day Loader, Bitset Search & RuleAnalyzer Parity", () => {
  describe("1. stats.ts exact math, multiple-testing correction & contract break-even", () => {
    test("binomialOneSidedGreaterOrEqual and binomialTwoSided match brute-force Pascal PMF sums for small N", () => {
      const testCases: Array<{ n: number; p: number; wList: number[] }> = [
        { n: 1, p: 0.6, wList: [0, 1] },
        { n: 10, p: 0.6, wList: [0, 2, 5, 6, 7, 9, 10] }, // covers W <= N*p (6) and W > N*p
        { n: 18, p: 0.7, wList: [0, 8, 12, 13, 15, 18] }, // N*p = 12.6
        { n: 25, p: 0.8, wList: [0, 15, 19, 20, 21, 24, 25] }, // N*p = 20
        { n: 30, p: 0.9, wList: [0, 22, 27, 28, 29, 30] }, // N*p = 27
      ];

      for (const { n, p, wList } of testCases) {
        for (const w of wList) {
          const expectedOne = bruteForceOneSidedGe(w, n, p);
          const actualOne = binomialOneSidedGreaterOrEqual(w, n, p);
          expect(actualOne).toBeCloseTo(expectedOne, 11);
          expect(actualOne).toBeGreaterThanOrEqual(0);
          expect(actualOne).toBeLessThanOrEqual(1);

          const expectedTwo = bruteForceTwoSided(w, n, p);
          const actualTwo = binomialTwoSided(w, n, p);
          expect(actualTwo).toBeCloseTo(expectedTwo, 11);
          expect(actualTwo).toBeGreaterThanOrEqual(0);
          expect(actualTwo).toBeLessThanOrEqual(1);
        }
      }

      // Check PMF sanity and edge inputs
      expect(binomialPmf(0, 10, 0)).toBe(1);
      expect(binomialPmf(1, 10, 0)).toBe(0);
      expect(binomialPmf(10, 10, 1)).toBe(1);
      expect(binomialOneSidedGreaterOrEqual(0, 10, 0.7)).toBe(1);
      expect(binomialOneSidedGreaterOrEqual(11, 10, 0.7)).toBe(0);
      expect(binomialOneSidedGreaterOrEqual(5, 0, 0.7)).toBe(1);
      expect(binomialTwoSided(0, 10, 0)).toBe(1);
      expect(binomialTwoSided(10, 10, 1)).toBe(1);
      expect(binomialTwoSided(-1, 10, 0.7)).toBe(0);
    });

    test("binomialOneSidedGreaterOrEqual & binomialTwoSided remain stable and sub-10ms for N = 1,000,000+", () => {
      const largeCases = [
        { n: 1_000_000, w: 600_000, p: 0.6 }, // exactly at mean
        { n: 1_000_000, w: 602_500, p: 0.6 }, // +5.1 sigma
        { n: 1_000_000, w: 598_000, p: 0.6 }, // -4.1 sigma (lower-tail complement)
        { n: 2_500_000, w: 2_252_000, p: 0.9 }, // high p
      ];

      // Warm up JIT once
      binomialOneSidedGreaterOrEqual(600_500, 1_000_000, 0.6);
      binomialTwoSided(600_500, 1_000_000, 0.6);

      for (const { n, w, p } of largeCases) {
        const t0 = performance.now();
        const pOne = binomialOneSidedGreaterOrEqual(w, n, p);
        const pTwo = binomialTwoSided(w, n, p);
        const elapsedMs = performance.now() - t0;

        expect(Number.isFinite(pOne)).toBe(true);
        expect(Number.isFinite(pTwo)).toBe(true);
        expect(pOne).toBeGreaterThanOrEqual(0);
        expect(pOne).toBeLessThanOrEqual(1);
        expect(pTwo).toBeGreaterThanOrEqual(0);
        expect(pTwo).toBeLessThanOrEqual(1);
        if (w > n * p) {
          expect(pTwo).toBeGreaterThanOrEqual(pOne * 0.99);
        } else if (w < n * p) {
          // Lower-tail event: pTwo ~ 2 * P(X <= w), whereas pOne = P(X >= w) is near 1
          expect(pOne).toBeGreaterThan(0.5);
          expect(pTwo).toBeLessThan(0.5);
        }
        expect(elapsedMs).toBeLessThan(10);
      }

      // Extreme tail on N = 1,000,000 should not overflow/NaN and should be strictly tiny
      const pExtreme = binomialOneSidedGreaterOrEqual(610_000, 1_000_000, 0.6);
      expect(Number.isFinite(pExtreme)).toBe(true);
      expect(pExtreme).toBeGreaterThanOrEqual(0);
      expect(pExtreme).toBeLessThan(1e-20);
    });

    test("bonferroni clamps at [0, 1] and benjaminiHochberg preserves order, bounds, and monotonicity", () => {
      expect(bonferroni(0.01, 3)).toBeCloseTo(0.03, 12);
      expect(bonferroni(0.01, 200)).toBe(1);
      expect(bonferroni(0.5, 0)).toBe(0.5);
      expect(bonferroni(-0.2, 10)).toBe(0);

      expect(benjaminiHochberg([])).toEqual([]);

      const rawP = [0.04, 0.001, 0.3, 0.015, 0.015, 0.8];
      const q = benjaminiHochberg(rawP);
      expect(q).toHaveLength(rawP.length);

      // Hand-computed sorted p: [0.001 (r1), 0.015 (r2), 0.015 (r3), 0.04 (r4), 0.3 (r5), 0.8 (r6)]
      // Raw p*6/r: [0.006, 0.045, 0.030, 0.060, 0.360, 0.800]
      // Cumulative min from right: [0.006, 0.030, 0.030, 0.060, 0.360, 0.800]
      expect(q[1]).toBeCloseTo(0.006, 12);
      expect(q[3]).toBeCloseTo(0.03, 12);
      expect(q[4]).toBeCloseTo(0.03, 12);
      expect(q[0]).toBeCloseTo(0.06, 12);
      expect(q[2]).toBeCloseTo(0.36, 12);
      expect(q[5]).toBeCloseTo(0.8, 12);

      // Monotonicity wrt raw p and [0, 1] bounds
      const pairs = rawP.map((p, idx) => ({ p, q: q[idx] })).sort((a, b) => a.p - b.p);
      for (let i = 0; i < pairs.length; i++) {
        expect(pairs[i].q).toBeGreaterThanOrEqual(0);
        expect(pairs[i].q).toBeLessThanOrEqual(1);
        expect(pairs[i].q).toBeGreaterThanOrEqual(pairs[i].p - 1e-15);
        if (i > 0) {
          expect(pairs[i].q).toBeGreaterThanOrEqual(pairs[i - 1].q - 1e-15);
        }
      }
    });

    test.each(ALL_OVER_UNDER_CONTRACT_NAMES)(
      "getContractBreakEvenProb & evaluateSplitStats match CONTRACT_EST_PAYOUT_PROFIT_MULT for %s",
      (contract: OverUnderContractName) => {
        const expectedMult = CONTRACT_EST_PAYOUT_PROFIT_MULT[contract];
        const expectedP0 = OVER_UNDER_CONTRACTS[contract].baselineWinPct / 100;
        const expectedPBe = 1 / (1 + expectedMult);

        const probSpec = getContractBreakEvenProb(contract);
        expect(probSpec.profitMult).toBe(expectedMult);
        expect(probSpec.p0).toBeCloseTo(expectedP0, 12);
        expect(probSpec.pBe).toBeCloseTo(expectedPBe, 12);
        expect(probSpec.pBe).toBeGreaterThan(probSpec.p0);

        const trades = 200;
        const wins = 165;
        const losses = trades - wins;
        const stats = evaluateSplitStats(wins, trades, contract, 20);

        expect(stats.trades).toBe(trades);
        expect(stats.wins).toBe(wins);
        expect(stats.winPct).toBeCloseTo((wins / trades) * 100, 12);
        expect(stats.tradesPerDay).toBeCloseTo(trades / 20, 12);
        expect(stats.pnlUsd).toBeCloseTo(wins * expectedMult - losses, 12);
        expect(stats.zBase).toBeCloseTo(zScore(wins, trades, expectedP0), 12);
        expect(stats.zBe).toBeCloseTo(zScore(wins, trades, expectedPBe), 12);
        expect(stats.pOneBase).toBeCloseTo(
          binomialOneSidedGreaterOrEqual(wins, trades, expectedP0),
          12
        );
        expect(stats.pOneBe).toBeCloseTo(
          binomialOneSidedGreaterOrEqual(wins, trades, expectedPBe),
          12
        );

        // Zero-trade edge case
        const zeroStats = evaluateSplitStats(0, 0, contract, 20);
        expect(zeroStats.pnlUsd).toBe(0);
        expect(zeroStats.zBase).toBe(0);
        expect(zeroStats.zBe).toBe(0);
        expect(zeroStats.pOneBase).toBe(1);
        expect(zeroStats.pOneBe).toBe(1);
      }
    );
  });

  describe("2. datasetLoader.ts epoch reconstruction, 3-way splits & real 19-market invariants", () => {
    test("reconstructEpochs handles multiple gaps accurately and rejects invalid gap specs", () => {
      const startEpoch = 1_790_000_000;
      const stepSeconds = 2;
      const ticks = 30;
      const gaps: Array<[number, number]> = [
        [10, 5], // +3s delta at i >= 10
        [20, 10], // +8s delta at i >= 20 (total +11s)
      ];

      const epochs = reconstructEpochs(ticks, startEpoch, stepSeconds, gaps, false);
      expect(epochs).toHaveLength(ticks);

      for (let i = 0; i < ticks; i++) {
        let expected = startEpoch + i * stepSeconds;
        if (i >= 10) expected += 5 - stepSeconds;
        if (i >= 20) expected += 10 - stepSeconds;
        expect(epochs[i]).toBe(expected);
        if (i > 0) {
          expect(epochs[i]).toBeGreaterThan(epochs[i - 1]);
        }
      }

      // Specific spot checks around gap indices
      expect(epochs[9]).toBe(startEpoch + 18);
      expect(epochs[10]).toBe(startEpoch + 23);
      expect(epochs[19]).toBe(startEpoch + 41);
      expect(epochs[20]).toBe(startEpoch + 51);

      // Validation errors
      expect(() =>
        reconstructEpochs(30, startEpoch, 2, [[20, 5], [10, 5]], false)
      ).toThrow(/non-decreasing/i);
      expect(() =>
        reconstructEpochs(30, startEpoch, 2, [[30, 5]], false)
      ).toThrow(/out of bounds/i);
      expect(() =>
        reconstructEpochs(30, startEpoch, 2, [], true)
      ).toThrow(/90-day range/i);
    });

    test.each([1, 5] as const)(
      "computeSplitRanges enforces non-overlapping chronological split boundaries for dur=%i",
      (dur) => {
        // Construct a 90-day dataset with step=1800s (4320 ticks) plus two gaps near boundaries
        const startEpoch = 1_790_457_791;
        const step = 1800; // 48 ticks/day
        const ticks = 90 * 48; // 4320 ticks
        const gaps: Array<[number, number]> = [
          [TRAIN_DAYS * 48 - 2, 3600], // gap right before T_val_start
          [(TRAIN_DAYS + VAL_DAYS) * 48 - 1, 2400], // gap right before T_test_start
        ];
        const epochs = reconstructEpochs(ticks, startEpoch, step, gaps, true);
        const splits = computeSplitRanges(epochs, startEpoch, dur);

        expect(splits.durationTicks).toBe(dur);
        expect(splits.valStartEpoch).toBe(startEpoch + TRAIN_DAYS * SECONDS_PER_DAY);
        expect(splits.testStartEpoch).toBe(
          startEpoch + (TRAIN_DAYS + VAL_DAYS) * SECONDS_PER_DAY
        );

        // Strictly ordered and non-overlapping entry indices
        expect(splits.train.count).toBeGreaterThan(0);
        expect(splits.val.count).toBeGreaterThan(0);
        expect(splits.test.count).toBeGreaterThan(0);
        expect(splits.train.endIdx).toBeLessThan(splits.val.startIdx);
        expect(splits.val.endIdx).toBeLessThan(splits.test.startIdx);

        // No settlement digit at i + dur crosses into next split
        for (let i = splits.train.startIdx; i <= splits.train.endIdx; i++) {
          expect(epochs[i]).toBeGreaterThanOrEqual(splits.trainStartEpoch);
          expect(epochs[i + dur]).toBeLessThan(splits.valStartEpoch);
        }
        // Very next tick after train.endIdx must cross or hit T_val_start at i + dur
        expect(epochs[splits.train.endIdx + 1 + dur]).toBeGreaterThanOrEqual(
          splits.valStartEpoch
        );

        for (let i = splits.val.startIdx; i <= splits.val.endIdx; i++) {
          expect(epochs[i]).toBeGreaterThanOrEqual(splits.valStartEpoch);
          expect(epochs[i + dur]).toBeLessThan(splits.testStartEpoch);
        }
        expect(epochs[splits.val.endIdx + 1 + dur]).toBeGreaterThanOrEqual(
          splits.testStartEpoch
        );

        for (let i = splits.test.startIdx; i <= splits.test.endIdx; i++) {
          expect(epochs[i]).toBeGreaterThanOrEqual(splits.testStartEpoch);
          expect(i + dur).toBeLessThan(ticks);
        }
        expect(splits.test.endIdx).toBe(ticks - 1 - dur);
      }
    );

    test("listAvailableMarkets finds all 19 markets and loadMarketDataset('R_10') satisfies 90-day invariants", () => {
      const available = listAvailableMarkets(DEFAULT_DATA_90DAY_DIR);
      const canonical = OVER_UNDER_MARKETS.map((m) => m.symbol);

      expect(available).toHaveLength(19);
      expect(available).toEqual(canonical);

      expect(listAvailableMarkets(DEFAULT_DATA_90DAY_DIR, ["r_10", "1HZ10V"])).toEqual([
        "R_10",
        "1HZ10V",
      ]);
      expect(() =>
        listAvailableMarkets(DEFAULT_DATA_90DAY_DIR, ["UNKNOWN_MKT"])
      ).toThrow(/not found/i);

      const r10 = loadMarketDataset("R_10", DEFAULT_DATA_90DAY_DIR);
      expect(r10.symbol).toBe("R_10");
      expect(r10.meta.ticks).toBe(3_886_604);
      expect(r10.meta.step_seconds).toBe(2);
      expect(r10.digits).toBeInstanceOf(Uint8Array);
      expect(r10.epochs).toBeInstanceOf(Uint32Array);
      expect(r10.digits.length).toBe(r10.meta.ticks);
      expect(r10.epochs.length).toBe(r10.meta.ticks);

      // Verify digits in 0..9 and monotonically increasing epochs across 90-day span
      for (let i = 0; i < r10.digits.length; i++) {
        const d = r10.digits[i];
        if (d > 9) {
          throw new Error(`Invalid digit ${d} at index ${i}`);
        }
        if (i > 0 && r10.epochs[i] <= r10.epochs[i - 1]) {
          throw new Error(
            `Non-monotonic epoch at ${i}: ${r10.epochs[i - 1]} -> ${r10.epochs[i]}`
          );
        }
      }

      const spanSeconds = r10.epochs[r10.epochs.length - 1] - r10.epochs[0];
      expect(spanSeconds).toBeGreaterThanOrEqual(89 * SECONDS_PER_DAY);
      expect(spanSeconds).toBeLessThanOrEqual(91 * SECONDS_PER_DAY);
    });
  });

  describe("3. bitsetSearch.ts clause grammar, conflict keys, warmup zeroing & RuleAnalyzer parity", () => {
    test("all 183 atoms in ATOMIC_CLAUSE_POOL parse cleanly via parseTradingRule and have expected conflictKeys", () => {
      expect(ATOMIC_CLAUSE_POOL).toHaveLength(183);

      const seenTexts = new Set<string>();
      const countByKind = new Map<string, number>();

      for (const atom of ATOMIC_CLAUSE_POOL) {
        expect(seenTexts.has(atom.ruleText)).toBe(false);
        seenTexts.add(atom.ruleText);
        countByKind.set(atom.kind, (countByKind.get(atom.kind) ?? 0) + 1);

        const parsed = parseTradingRule({
          market: "R_10",
          contract: "Over2",
          ruleText: atom.ruleText,
        });
        expect(parsed.valid).toBe(true);
        expect(parsed.parseErrors).toEqual([]);
        expect(parsed.clauses).toHaveLength(1);
        expect(parsed.requiredTicks).toBe(atom.requiredTicks);
        expect(parsed.clauses[0].kind).toBe(atom.kind);
      }

      expect(countByKind.get("DIGIT_EQ_OFFSET")).toBe(5);
      expect(countByKind.get("DIGIT_AT_OFFSET")).toBe(60);
      expect(countByKind.get("DIGIT_PARITY")).toBe(8);
      expect(countByKind.get("DIGIT_SUM_MOD10")).toBe(10);
      expect(countByKind.get("WINDOW_DIGIT_REGIME")).toBe(70);
      expect(countByKind.get("HOUR_UTC")).toBe(24);
      expect(countByKind.get("SECOND_RANGE")).toBe(6);

      // Verify conflict keys for mutually exclusive groups
      const hourKeys = new Set(
        ATOMIC_CLAUSE_POOL.filter((a) => a.kind === "HOUR_UTC").map(
          (a) => a.conflictKey
        )
      );
      expect(Array.from(hourKeys)).toEqual(["hour_utc"]);

      const secKeys = new Set(
        ATOMIC_CLAUSE_POOL.filter((a) => a.kind === "SECOND_RANGE").map(
          (a) => a.conflictKey
        )
      );
      expect(Array.from(secKeys)).toEqual(["second_range"]);

      // DIGIT_AT_OFFSET and DIGIT_PARITY share pos_k for k=0..3
      for (let k = 0; k <= 3; k++) {
        const atClause = ATOMIC_CLAUSE_POOL.find(
          (a) => a.kind === "DIGIT_AT_OFFSET" && a.ruleText === `d[-${k}]=5`
        );
        const parityClause = ATOMIC_CLAUSE_POOL.find(
          (a) => a.kind === "DIGIT_PARITY" && a.ruleText === `d[-${k}] even`
        );
        expect(atClause?.conflictKey).toBe(`pos_${k}`);
        expect(parityClause?.conflictKey).toBe(`pos_${k}`);
      }
    });

    test("100% tick-by-tick warmup zeroing and parity across all 183 atoms & all 16 outcome masks vs @profithub/shared", () => {
      // Craft a deterministic 1,100-tick series that exercises:
      // - warmup ticks 0..999
      // - all digits 0..9, zero/low/high regimes at 30t/100t/1000t
      // - all 24 UTC hours and all 6 10-second buckets
      const ticks = 1100;
      const digits = new Uint8Array(ticks);
      const epochs = new Uint32Array(ticks);
      const baseEpoch = Math.floor(Date.UTC(2026, 9, 1, 0, 0, 0) / 1000);

      let seed = 1337;
      for (let i = 0; i < ticks; i++) {
        if (i < 120) {
          // Force strong concentration of digit 3 and absence of digit 9 in early window
          digits[i] = i % 5 === 0 ? 3 : (i % 8) + 1;
          if (digits[i] === 9) digits[i] = 0;
        } else if (i >= 1000 && i < 1050) {
          // Force high cluster of digit 7
          digits[i] = i % 2 === 0 ? 7 : 2;
        } else {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          digits[i] = seed % 10;
        }
        // Step epochs to sweep across UTC hours (0..23) and seconds (0..59)
        epochs[i] = baseEpoch + i * 137;
      }

      const atomicMasks = buildAtomicBitmasks(digits, epochs);
      const outcomeMasks = buildOutcomeBitmasks(digits);

      const digitsArr = Array.from(digits);
      const epochsArr = Array.from(epochs);

      // 1) Verify every single one of the 183 atomic bitmasks against evaluateRuleOnTicks()
      //    at warmup boundaries + dense tick sample across all 7 clause kinds
      const checkIndicesSet = new Set<number>();
      for (let i = 0; i <= 35; i++) checkIndicesSet.add(i);
      for (let i = 95; i <= 105; i++) checkIndicesSet.add(i);
      for (let i = 995; i <= 1005; i++) checkIndicesSet.add(i);
      for (let i = 0; i < ticks; i += 17) checkIndicesSet.add(i);
      checkIndicesSet.add(ticks - 1);
      const checkIndices = Array.from(checkIndicesSet).sort((a, b) => a - b);

      for (const atom of ATOMIC_CLAUSE_POOL) {
        const mask = atomicMasks[atom.index];
        const parsed = parseTradingRule({
          market: "R_10",
          contract: "Over0",
          ruleText: atom.ruleText,
        });

        // Strict per-clause warmup zeroing for ALL i < requiredTicks - 1
        for (let i = 0; i < atom.requiredTicks - 1; i++) {
          if (isBitSet(mask, i)) {
            throw new Error(
              `Warmup violation for "${atom.ruleText}": bit ${i} is 1 (< ${atom.requiredTicks - 1})`
            );
          }
        }

        // Exact parity with RuleAnalyzer.evaluateRuleOnTicks
        for (const idx of checkIndices) {
          const bitVal = isBitSet(mask, idx);
          const sliceStart = Math.max(0, idx + 1 - parsed.requiredTicks);
          const res = evaluateRuleOnTicks(
            parsed,
            digitsArr.slice(sliceStart, idx + 1),
            epochsArr.slice(sliceStart, idx + 1)
          );
          if (res.matched !== bitVal) {
            throw new Error(
              `Atom parity mismatch for "${atom.ruleText}" at idx=${idx}: bitmask=${bitVal}, evaluateRuleOnTicks=${res.matched}`
            );
          }
        }
      }

      // 2) Full tick-by-tick parity (all 1,100 ticks) for representative atoms of all 7 clause kinds
      const representativeClauses = [
        "d0==d[-4]",
        "d[-5]=7",
        "d[-3] odd",
        "(d0+d1)%10=5",
        "9s in 30t zero",
        "3s in 100t high",
        "7s in 1000t low",
        "hourUTC=12",
        "second 20-29",
      ];
      for (const ruleText of representativeClauses) {
        const atom = ATOMIC_CLAUSE_POOL.find((a) => a.ruleText === ruleText);
        expect(atom).toBeDefined();
        const mask = atomicMasks[atom!.index];
        const parsed = parseTradingRule({
          market: "R_10",
          contract: "Over3",
          ruleText,
        });

        for (let i = 0; i < ticks; i++) {
          const sliceStart = Math.max(0, i + 1 - parsed.requiredTicks);
          const res = evaluateRuleOnTicks(
            parsed,
            digitsArr.slice(sliceStart, i + 1),
            epochsArr.slice(sliceStart, i + 1)
          );
          expect(isBitSet(mask, i)).toBe(res.matched);
        }
      }

      // 3) Outcome bitmask parity across all 8 contracts × 2 durations (1t & 5t)
      for (const contract of ALL_OVER_UNDER_CONTRACT_NAMES) {
        const spec = OVER_UNDER_CONTRACTS[contract];
        for (const dur of [1, 5] as const) {
          const outMask = outcomeMasks[getContractDurationIndex(contract, dur)];
          for (let i = 0; i < ticks; i++) {
            const expected =
              i + dur < ticks
                ? evaluateOverUnderOutcome(
                    spec.contractType,
                    spec.barrier,
                    digits[i + dur]
                  )
                : false;
            expect(isBitSet(outMask, i)).toBe(expected);
          }
        }
      }
    });

    test("non-overlapping scoring enforces >= dur spacing and matches bitmask & direct evaluators", () => {
      const ticks = 400;
      const digits = new Uint8Array(ticks);
      const epochs = new Uint32Array(ticks);
      const baseEpoch = Math.floor(Date.UTC(2026, 9, 1, 8, 0, 0) / 1000);

      for (let i = 0; i < ticks; i++) {
        // Digits 0..8 only so 9s in 100t low (count <= 6) is true after warmup;
        // cluster triggers in hourUTC=8 for i in [99..199]
        digits[i] = (i * 3) % 9;
        epochs[i] = baseEpoch + (i < 200 ? i * 10 : 3600 + i * 10);
      }

      const ruleText = "hourUTC=8 & 9s in 100t low";
      const parsed = parseTradingRule({
        market: "R_10",
        contract: "Over2",
        ruleText,
      });
      expect(parsed.valid).toBe(true);

      const atomicMasks = buildAtomicBitmasks(digits, epochs);
      const outcomeMasks = buildOutcomeBitmasks(digits);

      const atomHour = ATOMIC_CLAUSE_POOL.find((a) => a.ruleText === "hourUTC=8")!;
      const atomRegime = ATOMIC_CLAUSE_POOL.find(
        (a) => a.ruleText === "9s in 100t low"
      )!;
      const combinedMask = new Uint32Array(atomicMasks[0].length);
      for (let w = 0; w < combinedMask.length; w++) {
        combinedMask[w] =
          atomicMasks[atomHour.index][w] & atomicMasks[atomRegime.index][w];
      }

      const startIdx = 0;
      const endIdx = ticks - 6;
      const out1 = outcomeMasks[getContractDurationIndex("Over2", 1)];
      const out5 = outcomeMasks[getContractDurationIndex("Over2", 5)];

      const et5 = scoreMaskEveryTick(combinedMask, out5, startIdx, endIdx);
      const no5 = scoreMaskNonOverlapping(combinedMask, out5, startIdx, endIdx, 5);
      const no1 = scoreMaskNonOverlapping(combinedMask, out1, startIdx, endIdx, 1);
      const et1 = scoreMaskEveryTick(combinedMask, out1, startIdx, endIdx);

      // Consecutive trigger cluster in hourUTC=8 means dur=5 non-overlapping is strictly fewer trades
      expect(et5.trades).toBeGreaterThan(50);
      expect(no5.trades).toBeLessThan(et5.trades);
      expect(no1).toEqual(et1);

      // Verify exact agreement between bitmask scorer and direct evaluator
      const direct5 = evaluateRuleDirectInRange({
        digits,
        epochs,
        startIdx,
        endIdx,
        dur: 5,
        parsedRule: parsed,
        collectTriggers: true,
      });
      expect(direct5.everyTickTrades).toBe(et5.trades);
      expect(direct5.everyTickWins).toBe(et5.wins);
      expect(direct5.nonOverlappingTrades).toBe(no5.trades);
      expect(direct5.nonOverlappingWins).toBe(no5.wins);

      // Verify manual non-overlapping simulation over collected triggerIndices
      let manualTrades = 0;
      let manualWins = 0;
      let nextAllowed = 0;
      let prevSelectedIdx = -100;
      for (const idx of direct5.triggerIndices) {
        if (idx >= nextAllowed) {
          expect(idx - prevSelectedIdx).toBeGreaterThanOrEqual(5);
          prevSelectedIdx = idx;
          manualTrades++;
          if (evaluateOverUnderOutcome("DIGITOVER", 2, digits[idx + 5])) {
            manualWins++;
          }
          nextAllowed = idx + 5;
        }
      }
      expect(manualTrades).toBe(no5.trades);
      expect(manualWins).toBe(no5.wins);

      // Verify evaluateRuleNonOverlapping wrapper matches
      const wrapperRes = evaluateRuleNonOverlapping(
        digits,
        epochs,
        startIdx,
        endIdx,
        5,
        "Over2",
        ruleText,
        1
      );
      expect(wrapperRes.nonOverlapping.trades).toBe(no5.trades);
      expect(wrapperRes.nonOverlapping.wins).toBe(no5.wins);
      expect(wrapperRes.everyTick.trades).toBe(et5.trades);
      expect(wrapperRes.everyTick.wins).toBe(et5.wins);
    });

    test("end-to-end searchMarketTrainAndVal & selectFrozenHoldoutShortlist respect conflictKeys and Holdout isolation", () => {
      // Build a synthetic 90-day dataset (step=1800s -> 4320 ticks) with a planted Train/Val pattern
      const startEpoch = 1_790_457_791;
      const step = 1800;
      const ticks = 90 * 48; // 4320 ticks
      const digits = new Uint8Array(ticks);
      const epochs = reconstructEpochs(ticks, startEpoch, step, [], true);

      let seed = 98765;
      for (let i = 0; i < ticks; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        digits[i] = seed % 10;
      }

      // Plant a pattern in Train+Val only: whenever d[-1]=4, d0=9 (wins Over3 at 1t)
      const valEndEpoch = startEpoch + (TRAIN_DAYS + VAL_DAYS) * SECONDS_PER_DAY;
      for (let i = 1; i < ticks - 5; i++) {
        if (epochs[i] < valEndEpoch && digits[i - 1] === 4) {
          digits[i] = 9;
        }
      }

      const syntheticDataset: MarketDataset = {
        symbol: "R_10",
        meta: {
          symbol: "R_10",
          start_epoch: startEpoch,
          step_seconds: step,
          pip_size: 3,
          ticks,
          gaps: [],
          digit_parts: 1,
          chunk_size: ticks,
        },
        digits,
        epochs,
      };

      const searchRes = searchMarketTrainAndVal(syntheticDataset, {
        contracts: ["Over3", "Under6"],
        durations: [1, 5],
        minTrainTrades: 15,
        minPrefixTrainTrades: 30,
        promotePerBucket: 10,
      });

      expect(searchRes.market).toBe("R_10");
      expect(searchRes.mSearch).toBeGreaterThan(0);
      expect(searchRes.mVal).toBe(searchRes.valCandidates.length);
      expect(searchRes.valCandidates.length).toBeGreaterThan(0);

      // Verify zero conflicting conflictKeys in any discovered multi-clause candidate
      const poolByText = new Map(ATOMIC_CLAUSE_POOL.map((a) => [a.ruleText, a]));
      for (const cand of searchRes.valCandidates) {
        const parsed = parseTradingRule({
          market: cand.market,
          contract: cand.contract,
          ruleText: cand.ruleText,
        });
        expect(parsed.valid).toBe(true);

        const keys = cand.clauseIndices.map(
          (idx) => ATOMIC_CLAUSE_POOL[idx].conflictKey
        );
        expect(new Set(keys).size).toBe(keys.length);
        expect(cand.clauseCount).toBe(cand.clauseIndices.length);
        for (const cl of parsed.clauses) {
          expect(poolByText.has(cl.raw)).toBe(true);
        }
      }

      // Select frozen shortlist from Validation only
      const shortlist = selectFrozenHoldoutShortlist(searchRes.valCandidates, {
        maxShortlist: 5,
        minValTrades: 5,
      });
      expect(shortlist.length).toBeGreaterThan(0);
      expect(shortlist.length).toBeLessThanOrEqual(5);
      // Verify deterministic sort by valNonOverlapping.zBe desc
      for (let i = 1; i < shortlist.length; i++) {
        expect(shortlist[i - 1].valNonOverlapping.zBe).toBeGreaterThanOrEqual(
          shortlist[i].valNonOverlapping.zBe
        );
      }

      // popcnt32 sanity
      expect(popcnt32(0)).toBe(0);
      expect(popcnt32(0xffffffff)).toBe(32);
      expect(popcnt32(0xaaaaaaaa)).toBe(16);
    });

    test("real-data R_10 parity check via evaluateFrozenHoldoutRule yields 0 mismatches across 1t & 5t multi-clause rules", () => {
      const r10 = loadMarketDataset("R_10", DEFAULT_DATA_90DAY_DIR);

      const testCandidates: Array<{
        market: string;
        contract: OverUnderContractName;
        durationTicks: 1 | 5;
        ruleText: string;
      }> = [
        {
          market: "R_10",
          contract: "Over2",
          durationTicks: 1,
          ruleText: "0s in 1000t low & d[-5]=3 & hourUTC=14 & second 20-29",
        },
        {
          market: "R_10",
          contract: "Under7",
          durationTicks: 5,
          ruleText: "0s in 1000t low & d[-5]=3 & hourUTC=14 & second 20-29",
        },
        {
          market: "R_10",
          contract: "Over3",
          durationTicks: 1,
          ruleText: "(d0+d1)%10=4 & 5s in 30t zero & d[-2] even",
        },
        {
          market: "R_10",
          contract: "Under6",
          durationTicks: 5,
          ruleText: "d0==d[-3] & 2s in 100t high & hourUTC=8",
        },
      ];

      for (const cand of testCandidates) {
        const res = evaluateFrozenHoldoutRule(r10, cand);

        expect(res.parsed.valid).toBe(true);
        expect(res.parityMismatches).toBe(0);
        expect(res.parityErrorSamples).toEqual([]);
        expect(res.parityCheckedTicks).toBeGreaterThan(200);
        expect(res.parityTriggerTicksChecked).toBe(
          res.holdoutEveryTick.trades
        );
        expect(res.holdoutNonOverlapping.trades).toBeLessThanOrEqual(
          res.holdoutEveryTick.trades
        );
        expect(res.holdoutNonOverlapping.tradesPerDay).toBeCloseTo(
          res.holdoutNonOverlapping.trades / HOLDOUT_DAYS,
          12
        );
        expect(res.trainPlusValNonOverlapping.trades).toBeGreaterThan(0);
      }
    });
  });
});

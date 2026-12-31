import {
  ALL_OVER_UNDER_CONTRACT_NAMES,
  evaluateOverUnderOutcome,
  evaluateRuleOnTicks,
  OVER_UNDER_CONTRACTS,
  parseTradingRule,
  type OverUnderContractName,
  type ParsedTradingRule,
  type RuleClause,
} from "@profithub/shared";
import {
  computeSplitRanges,
  HOLDOUT_DAYS,
  TRAIN_DAYS,
  VAL_DAYS,
  type MarketDataset,
  type MarketSplitRanges,
  type SplitRange,
} from "./datasetLoader";
import { evaluateSplitStats, type SplitStats } from "./stats";

// 16-bit population count LUT
const POPCNT16 = new Uint8Array(65536);
for (let i = 1; i < 65536; i++) {
  POPCNT16[i] = POPCNT16[i >>> 1] + (i & 1);
}

export function popcnt32(v: number): number {
  return POPCNT16[v & 0xffff] + POPCNT16[(v >>> 16) & 0xffff];
}

export interface AtomicClauseDef {
  index: number;
  ruleText: string;
  kind: RuleClause["kind"];
  conflictKey: string;
  requiredTicks: number;
  clause: RuleClause;
}

function createAtomicClausePool(): AtomicClauseDef[] {
  const pool: AtomicClauseDef[] = [];
  const push = (
    ruleText: string,
    kind: RuleClause["kind"],
    conflictKey: string,
    requiredTicks: number,
    clause: RuleClause
  ) => {
    pool.push({
      index: pool.length,
      ruleText,
      kind,
      conflictKey,
      requiredTicks,
      clause,
    });
  };

  // 1. DIGIT_EQ_OFFSET: d0==d[-k] (k = 1..5) -> 5
  for (let k = 1; k <= 5; k++) {
    const raw = `d0==d[-${k}]`;
    push(raw, "DIGIT_EQ_OFFSET", `eq_${k}`, k + 1, {
      kind: "DIGIT_EQ_OFFSET",
      raw,
      offset: k,
    });
  }

  // 2. DIGIT_AT_OFFSET: d[-k]=x (k = 0..5, x = 0..9) -> 60
  for (let k = 0; k <= 5; k++) {
    for (let x = 0; x <= 9; x++) {
      const raw = `d[-${k}]=${x}`;
      push(raw, "DIGIT_AT_OFFSET", `pos_${k}`, k + 1, {
        kind: "DIGIT_AT_OFFSET",
        raw,
        offset: k,
        digit: x,
      });
    }
  }

  // 3. DIGIT_PARITY: d[-k] even|odd (k = 0..3) -> 8 (shares pos_${k})
  for (let k = 0; k <= 3; k++) {
    for (const parity of ["even", "odd"] as const) {
      const raw = `d[-${k}] ${parity}`;
      push(raw, "DIGIT_PARITY", `pos_${k}`, k + 1, {
        kind: "DIGIT_PARITY",
        raw,
        offset: k,
        parity,
      });
    }
  }

  // 4. DIGIT_SUM_MOD10: (d0+d1)%10=r (r = 0..9) -> 10
  for (let r = 0; r <= 9; r++) {
    const raw = `(d0+d1)%10=${r}`;
    push(raw, "DIGIT_SUM_MOD10", "sum_0_1", 2, {
      kind: "DIGIT_SUM_MOD10",
      raw,
      offsets: [0, 1],
      remainder: r,
    });
  }

  // 5. WINDOW_DIGIT_REGIME -> 70
  const windowSpecs: Array<{ w: number; regimes: Array<"zero" | "low" | "high"> }> = [
    { w: 30, regimes: ["zero", "low", "high"] },
    { w: 100, regimes: ["low", "high"] },
    { w: 1000, regimes: ["low", "high"] },
  ];
  for (const { w, regimes } of windowSpecs) {
    for (let d = 0; d <= 9; d++) {
      for (const regime of regimes) {
        const raw = `${d}s in ${w}t ${regime}`;
        push(raw, "WINDOW_DIGIT_REGIME", `win_${d}_${w}`, w, {
          kind: "WINDOW_DIGIT_REGIME",
          raw,
          digit: d,
          windowTicks: w,
          regime,
        });
      }
    }
  }

  // 6. HOUR_UTC: hourUTC=H (H = 0..23) -> 24
  for (let h = 0; h <= 23; h++) {
    const raw = `hourUTC=${h}`;
    push(raw, "HOUR_UTC", "hour_utc", 1, {
      kind: "HOUR_UTC",
      raw,
      hour: h,
    });
  }

  // 7. SECOND_RANGE: 10s buckets 0-9 .. 50-59 -> 6
  for (let b = 0; b < 6; b++) {
    const minSecond = b * 10;
    const maxSecond = minSecond + 9;
    const raw = `second ${minSecond}-${maxSecond}`;
    push(raw, "SECOND_RANGE", "second_range", 1, {
      kind: "SECOND_RANGE",
      raw,
      minSecond,
      maxSecond,
    });
  }

  return pool;
}

export const ATOMIC_CLAUSE_POOL: readonly AtomicClauseDef[] =
  createAtomicClausePool();

export function getAtomicClausePool(): readonly AtomicClauseDef[] {
  return ATOMIC_CLAUSE_POOL;
}

// Fast lookup indices into ATOMIC_CLAUSE_POOL
const EQ_OFFSET_BASE = 0; // 0..4 for k=1..5
const AT_OFFSET_BASE = 5; // 5..64 for k=0..5, x=0..9 -> base + k*10 + x
const PARITY_BASE = 65; // 65..72 for k=0..3, even=0, odd=1 -> base + k*2 + p
const SUM_MOD10_BASE = 73; // 73..82 for r=0..9
const WIN30_BASE = 83; // 83..112: d=0..9 * 3 + (zero=0, low=1, high=2)
const WIN100_BASE = 113; // 113..132: d=0..9 * 2 + (low=0, high=1)
const WIN1000_BASE = 133; // 133..152: d=0..9 * 2 + (low=0, high=1)
const HOUR_BASE = 153; // 153..176: h=0..23
const SECOND_BASE = 177; // 177..182: b=0..5

export function buildCanonicalRuleText(
  clauses: readonly AtomicClauseDef[]
): string {
  return [...clauses]
    .map((c) => c.ruleText)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .join(" & ");
}

/**
 * Builds 183 bitmasks (`Uint32Array`) over ticks `[0 .. digits.length - 1]`.
 * Guarantees per-clause warmup zeroing: bits `i < clause.requiredTicks - 1` are 0.
 */
export function buildAtomicBitmasks(
  digits: Uint8Array,
  epochs: Uint32Array
): Uint32Array[] {
  const ticks = digits.length;
  if (epochs.length !== ticks) {
    throw new Error(
      `buildAtomicBitmasks length mismatch: digits=${ticks}, epochs=${epochs.length}`
    );
  }
  const words = (ticks + 31) >>> 5;
  const masks = Array.from(
    { length: ATOMIC_CLAUSE_POOL.length },
    () => new Uint32Array(words)
  );

  // Pass 1: all non-window clauses (eq, at, sum, hour, second)
  for (let i = 0; i < ticks; i++) {
    const w = i >>> 5;
    const b = 1 << (i & 31);
    const d0 = digits[i];

    // d[-0]=d0
    masks[AT_OFFSET_BASE + d0][w] |= b;

    if (i >= 1) {
      const d1 = digits[i - 1];
      masks[AT_OFFSET_BASE + 10 + d1][w] |= b;
      if (d0 === d1) masks[EQ_OFFSET_BASE][w] |= b;
      masks[SUM_MOD10_BASE + ((d0 + d1) % 10)][w] |= b;

      if (i >= 2) {
        const d2 = digits[i - 2];
        masks[AT_OFFSET_BASE + 20 + d2][w] |= b;
        if (d0 === d2) masks[EQ_OFFSET_BASE + 1][w] |= b;

        if (i >= 3) {
          const d3 = digits[i - 3];
          masks[AT_OFFSET_BASE + 30 + d3][w] |= b;
          if (d0 === d3) masks[EQ_OFFSET_BASE + 2][w] |= b;

          if (i >= 4) {
            const d4 = digits[i - 4];
            masks[AT_OFFSET_BASE + 40 + d4][w] |= b;
            if (d0 === d4) masks[EQ_OFFSET_BASE + 3][w] |= b;

            if (i >= 5) {
              const d5 = digits[i - 5];
              masks[AT_OFFSET_BASE + 50 + d5][w] |= b;
              if (d0 === d5) masks[EQ_OFFSET_BASE + 4][w] |= b;
            }
          }
        }
      }
    }

    const ep = epochs[i];
    const hour = ((ep % 86400) / 3600) | 0;
    const secBucket = ((ep % 60) / 10) | 0;
    masks[HOUR_BASE + hour][w] |= b;
    masks[SECOND_BASE + secBucket][w] |= b;
  }

  // Derive DIGIT_PARITY (k = 0..3) via bitwise OR of DIGIT_AT_OFFSET masks (preserves warmup!)
  for (let k = 0; k <= 3; k++) {
    const atBase = AT_OFFSET_BASE + k * 10;
    const evenMask = masks[PARITY_BASE + k * 2];
    const oddMask = masks[PARITY_BASE + k * 2 + 1];
    const a0 = masks[atBase];
    const a2 = masks[atBase + 2];
    const a4 = masks[atBase + 4];
    const a6 = masks[atBase + 6];
    const a8 = masks[atBase + 8];
    const a1 = masks[atBase + 1];
    const a3 = masks[atBase + 3];
    const a5 = masks[atBase + 5];
    const a7 = masks[atBase + 7];
    const a9 = masks[atBase + 9];
    for (let w = 0; w < words; w++) {
      evenMask[w] = a0[w] | a2[w] | a4[w] | a6[w] | a8[w];
      oddMask[w] = a1[w] | a3[w] | a5[w] | a7[w] | a9[w];
    }
  }

  // Pass 2: WINDOW_DIGIT_REGIME using scalar rolling counts per digit d = 0..9
  for (let d = 0; d <= 9; d++) {
    const m30z = masks[WIN30_BASE + d * 3];
    const m30l = masks[WIN30_BASE + d * 3 + 1];
    const m30h = masks[WIN30_BASE + d * 3 + 2];
    const m100l = masks[WIN100_BASE + d * 2];
    const m100h = masks[WIN100_BASE + d * 2 + 1];
    const m1000l = masks[WIN1000_BASE + d * 2];
    const m1000h = masks[WIN1000_BASE + d * 2 + 1];

    let c30 = 0;
    let c100 = 0;
    let c1000 = 0;

    for (let i = 0; i < ticks; i++) {
      if (digits[i] === d) {
        c30++;
        c100++;
        c1000++;
      }
      if (i >= 30 && digits[i - 30] === d) c30--;
      if (i >= 100 && digits[i - 100] === d) c100--;
      if (i >= 1000 && digits[i - 1000] === d) c1000--;

      if (i >= 29) {
        const w = i >>> 5;
        const b = 1 << (i & 31);
        if (c30 === 0) m30z[w] |= b;
        if (c30 <= 1) m30l[w] |= b;
        if (c30 >= 6) m30h[w] |= b;

        if (i >= 99) {
          if (c100 <= 6) m100l[w] |= b;
          if (c100 >= 14) m100h[w] |= b;

          if (i >= 999) {
            if (c1000 <= 86) m1000l[w] |= b;
            if (c1000 >= 114) m1000h[w] |= b;
          }
        }
      }
    }
  }

  return masks;
}

/**
 * Builds 16 outcome bitmasks (8 contracts × 2 durations {1, 5}).
 * Index = contractIdx * 2 + (dur === 5 ? 1 : 0).
 */
export function buildOutcomeBitmasks(digits: Uint8Array): Uint32Array[] {
  const ticks = digits.length;
  const words = (ticks + 31) >>> 5;
  const masks = Array.from({ length: 16 }, () => new Uint32Array(words));

  // Precompute 8-bit contract win flags for exitDigit 0..9
  const exitFlags = new Uint8Array(10);
  for (let d = 0; d <= 9; d++) {
    let flags = 0;
    for (let c = 0; c < ALL_OVER_UNDER_CONTRACT_NAMES.length; c++) {
      const spec = OVER_UNDER_CONTRACTS[ALL_OVER_UNDER_CONTRACT_NAMES[c]];
      if (evaluateOverUnderOutcome(spec.contractType, spec.barrier, d)) {
        flags |= 1 << c;
      }
    }
    exitFlags[d] = flags;
  }

  for (let i = 0; i < ticks - 1; i++) {
    const w = i >>> 5;
    const b = 1 << (i & 31);
    const f1 = exitFlags[digits[i + 1]];
    if (f1 !== 0) {
      if (f1 & 1) masks[0][w] |= b;
      if (f1 & 2) masks[2][w] |= b;
      if (f1 & 4) masks[4][w] |= b;
      if (f1 & 8) masks[6][w] |= b;
      if (f1 & 16) masks[8][w] |= b;
      if (f1 & 32) masks[10][w] |= b;
      if (f1 & 64) masks[12][w] |= b;
      if (f1 & 128) masks[14][w] |= b;
    }
    if (i + 5 < ticks) {
      const f5 = exitFlags[digits[i + 5]];
      if (f5 !== 0) {
        if (f5 & 1) masks[1][w] |= b;
        if (f5 & 2) masks[3][w] |= b;
        if (f5 & 4) masks[5][w] |= b;
        if (f5 & 8) masks[7][w] |= b;
        if (f5 & 16) masks[9][w] |= b;
        if (f5 & 32) masks[11][w] |= b;
        if (f5 & 64) masks[13][w] |= b;
        if (f5 & 128) masks[15][w] |= b;
      }
    }
  }

  return masks;
}

export function getContractDurationIndex(
  contract: OverUnderContractName,
  dur: 1 | 5
): number {
  const cIdx = ALL_OVER_UNDER_CONTRACT_NAMES.indexOf(contract);
  if (cIdx < 0) throw new Error(`Unknown contract: ${contract}`);
  return cIdx * 2 + (dur === 5 ? 1 : 0);
}

/**
 * Counts every-tick trades & wins for a pre-masked bitset over `[startIdx, endIdx]`.
 */
export function scoreMaskEveryTick(
  mask: Uint32Array,
  outcomeMask: Uint32Array,
  startIdx: number,
  endIdx: number
): { trades: number; wins: number } {
  if (endIdx < startIdx) return { trades: 0, wins: 0 };
  const startWord = startIdx >>> 5;
  const endWord = endIdx >>> 5;
  const startMask = (~0 << (startIdx & 31)) | 0;
  const endMask = (0xffffffff >>> (31 - (endIdx & 31))) | 0;

  let trades = 0;
  let wins = 0;

  if (startWord === endWord) {
    const v = mask[startWord] & startMask & endMask;
    if (v !== 0) {
      trades = popcnt32(v);
      wins = popcnt32(v & outcomeMask[startWord]);
    }
    return { trades, wins };
  }

  const vFirst = mask[startWord] & startMask;
  if (vFirst !== 0) {
    trades += popcnt32(vFirst);
    wins += popcnt32(vFirst & outcomeMask[startWord]);
  }
  for (let w = startWord + 1; w < endWord; w++) {
    const v = mask[w];
    if (v !== 0) {
      trades += popcnt32(v);
      wins += popcnt32(v & outcomeMask[w]);
    }
  }
  const vLast = mask[endWord] & endMask;
  if (vLast !== 0) {
    trades += popcnt32(vLast);
    wins += popcnt32(vLast & outcomeMask[endWord]);
  }
  return { trades, wins };
}

/**
 * Fast bit-scan non-overlapping execution scorer (`nextAllowedIdx = i + dur`).
 * Mirrors live `Custom · AI Rules Trader` single-position-per-rule behavior.
 */
export function scoreMaskNonOverlapping(
  mask: Uint32Array,
  outcomeMask: Uint32Array,
  startIdx: number,
  endIdx: number,
  dur: 1 | 5
): { trades: number; wins: number } {
  if (endIdx < startIdx) return { trades: 0, wins: 0 };
  if (dur === 1) {
    return scoreMaskEveryTick(mask, outcomeMask, startIdx, endIdx);
  }

  let trades = 0;
  let wins = 0;
  let nextIdx = startIdx;
  const endWord = endIdx >>> 5;
  const endMask = (0xffffffff >>> (31 - (endIdx & 31))) | 0;

  let w = nextIdx >>> 5;
  while (w <= endWord) {
    let word = mask[w];
    if (word !== 0) {
      if (w === nextIdx >>> 5) {
        const minBit = nextIdx & 31;
        if (minBit > 0) word &= (~0 << minBit) | 0;
      }
      if (w === endWord) {
        word &= endMask;
      }
      while (word !== 0) {
        const lsb = word & -word;
        const bit = 31 - Math.clz32(lsb);
        const idx = (w << 5) + bit;
        if (idx >= nextIdx) {
          trades++;
          if ((outcomeMask[w] & lsb) !== 0) wins++;
          nextIdx = idx + dur;
          const targetWord = nextIdx >>> 5;
          if (targetWord > w) {
            w = targetWord - 1;
            break;
          }
        }
        word ^= lsb;
      }
    }
    w++;
  }

  return { trades, wins };
}

function isRegimeSatisfied(
  count: number,
  windowTicks: number,
  regime: "zero" | "low" | "high"
): boolean {
  if (regime === "zero") return count === 0;
  if (regime === "low") {
    if (windowTicks === 30) return count <= 1;
    if (windowTicks === 100) return count <= 6;
    if (windowTicks === 1000) return count <= 86;
    return count / windowTicks <= 0.06;
  }
  if (windowTicks === 30) return count >= 6;
  if (windowTicks === 100) return count >= 14;
  if (windowTicks === 1000) return count >= 114;
  return count / windowTicks >= 0.14;
}

/**
 * Evaluates a `ParsedTradingRule` directly on `digits` and `epochs` over `[startIdx, endIdx]`
 * without needing to build all 183 bitmasks. Returns both non-overlapping and every-tick
 * counts, and optionally collects trigger indices.
 */
export function evaluateRuleDirectInRange(params: {
  digits: Uint8Array;
  epochs: Uint32Array;
  startIdx: number;
  endIdx: number;
  dur: 1 | 5;
  parsedRule: ParsedTradingRule;
  collectTriggers?: boolean;
}): {
  everyTickTrades: number;
  everyTickWins: number;
  nonOverlappingTrades: number;
  nonOverlappingWins: number;
  triggerIndices: number[];
} {
  const {
    digits,
    epochs,
    startIdx,
    endIdx,
    dur,
    parsedRule,
    collectTriggers = false,
  } = params;

  if (!parsedRule.valid || endIdx < startIdx) {
    return {
      everyTickTrades: 0,
      everyTickWins: 0,
      nonOverlappingTrades: 0,
      nonOverlappingWins: 0,
      triggerIndices: [],
    };
  }

  const reqStart = Math.max(startIdx, parsedRule.requiredTicks - 1);
  if (endIdx < reqStart) {
    return {
      everyTickTrades: 0,
      everyTickWins: 0,
      nonOverlappingTrades: 0,
      nonOverlappingWins: 0,
      triggerIndices: [],
    };
  }

  const windowClauses = parsedRule.clauses.filter(
    (c): c is Extract<RuleClause, { kind: "WINDOW_DIGIT_REGIME" }> =>
      c.kind === "WINDOW_DIGIT_REGIME"
  );
  const nonWindowClauses = parsedRule.clauses.filter(
    (c) => c.kind !== "WINDOW_DIGIT_REGIME"
  );

  // Precompute initial rolling counts for each WINDOW_DIGIT_REGIME clause at reqStart - 1
  const winCounts = new Int32Array(windowClauses.length);
  for (let cIdx = 0; cIdx < windowClauses.length; cIdx++) {
    const wc = windowClauses[cIdx];
    const from = Math.max(0, reqStart - wc.windowTicks);
    let cnt = 0;
    for (let j = from; j < reqStart; j++) {
      if (digits[j] === wc.digit) cnt++;
    }
    winCounts[cIdx] = cnt;
  }

  let everyTickTrades = 0;
  let everyTickWins = 0;
  let nonOverlappingTrades = 0;
  let nonOverlappingWins = 0;
  let nextAllowedIdx = reqStart;
  const triggerIndices: number[] = [];

  for (let i = reqStart; i <= endIdx; i++) {
    // Advance rolling window counts to include index i and drop i - W
    for (let cIdx = 0; cIdx < windowClauses.length; cIdx++) {
      const wc = windowClauses[cIdx];
      if (digits[i] === wc.digit) winCounts[cIdx]++;
      const dropIdx = i - wc.windowTicks;
      if (dropIdx >= 0 && digits[dropIdx] === wc.digit) winCounts[cIdx]--;
    }

    let matched = true;
    for (let cIdx = 0; cIdx < windowClauses.length; cIdx++) {
      const wc = windowClauses[cIdx];
      if (!isRegimeSatisfied(winCounts[cIdx], wc.windowTicks, wc.regime)) {
        matched = false;
        break;
      }
    }

    if (matched && nonWindowClauses.length > 0) {
      const d0 = digits[i];
      for (let cIdx = 0; cIdx < nonWindowClauses.length; cIdx++) {
        const cl = nonWindowClauses[cIdx];
        switch (cl.kind) {
          case "DIGIT_EQ_OFFSET":
            if (d0 !== digits[i - cl.offset]) matched = false;
            break;
          case "DIGIT_AT_OFFSET":
            if (digits[i - cl.offset] !== cl.digit) matched = false;
            break;
          case "DIGIT_PARITY": {
            const isEven = (digits[i - cl.offset] & 1) === 0;
            if ((cl.parity === "even") !== isEven) matched = false;
            break;
          }
          case "DIGIT_SUM_MOD10": {
            const sumMod =
              (digits[i - cl.offsets[0]] + digits[i - cl.offsets[1]]) % 10;
            if (sumMod !== cl.remainder) matched = false;
            break;
          }
          case "HOUR_UTC": {
            const h = ((epochs[i] % 86400) / 3600) | 0;
            if (h !== cl.hour) matched = false;
            break;
          }
          case "SECOND_RANGE": {
            const sec = epochs[i] % 60;
            if (sec < cl.minSecond || sec > cl.maxSecond) matched = false;
            break;
          }
        }
        if (!matched) break;
      }
    }

    if (!matched) continue;

    if (collectTriggers) {
      triggerIndices.push(i);
    }
    const exitDigit = digits[i + dur];
    const won = evaluateOverUnderOutcome(
      parsedRule.contractType,
      parsedRule.barrier,
      exitDigit
    );

    everyTickTrades++;
    if (won) everyTickWins++;

    if (i >= nextAllowedIdx) {
      nonOverlappingTrades++;
      if (won) nonOverlappingWins++;
      nextAllowedIdx = i + dur;
    }
  }

  return {
    everyTickTrades,
    everyTickWins,
    nonOverlappingTrades,
    nonOverlappingWins,
    triggerIndices,
  };
}

/**
 * Convenience wrapper matching `evaluateRuleNonOverlapping` for a single contract/duration.
 */
export function evaluateRuleNonOverlapping(
  digits: Uint8Array,
  epochs: Uint32Array,
  startIdx: number,
  endIdx: number,
  dur: 1 | 5,
  contract: OverUnderContractName,
  ruleTextOrParsed: string | ParsedTradingRule,
  daysInSplit: number
): {
  nonOverlapping: SplitStats;
  everyTick: SplitStats;
  triggerIndices: number[];
} {
  const parsed =
    typeof ruleTextOrParsed === "string"
      ? parseTradingRule({
          market: "1HZ10V",
          contract,
          ruleText: ruleTextOrParsed,
        })
      : ruleTextOrParsed;

  const res = evaluateRuleDirectInRange({
    digits,
    epochs,
    startIdx,
    endIdx,
    dur,
    parsedRule: parsed,
    collectTriggers: false,
  });

  return {
    nonOverlapping: evaluateSplitStats(
      res.nonOverlappingWins,
      res.nonOverlappingTrades,
      contract,
      daysInSplit
    ),
    everyTick: evaluateSplitStats(
      res.everyTickWins,
      res.everyTickTrades,
      contract,
      daysInSplit
    ),
    triggerIndices: res.triggerIndices,
  };
}

export type CandidateStage = 1 | 2 | 3;

export interface TrainValCandidate {
  market: string;
  contract: OverUnderContractName;
  durationTicks: 1 | 5;
  ruleText: string;
  clauseIndices: number[];
  clauseCount: number;
  requiredTicks: number;
  stage: CandidateStage;
  trainNonOverlapping: SplitStats;
  trainEveryTick: SplitStats;
  valNonOverlapping: SplitStats;
  valEveryTick: SplitStats;
}

export interface MarketSearchOptions {
  minTrainTrades?: number;
  maxTrainTradeRatio?: number;
  topEveryTickStageB?: number;
  topAtomsStageC?: number;
  topPrefixesStageC?: number;
  minPrefixTrainTrades?: number;
  topEveryTickStageC?: number;
  promotePerBucket?: number;
  contracts?: readonly OverUnderContractName[];
  durations?: readonly (1 | 5)[];
}

export interface MarketSearchResult {
  market: string;
  ticks: number;
  mSearch: number;
  mVal: number;
  split1: MarketSplitRanges;
  split5: MarketSplitRanges;
  valCandidates: TrainValCandidate[];
  durationMs: number;
}

interface FastRankedEntry {
  clauseIndices: number[];
  ruleText: string;
  requiredTicks: number;
  stage: CandidateStage;
  everyTickTrades: number;
  everyTickWins: number;
  zBe: number;
}

function compareFastEntries(a: FastRankedEntry, b: FastRankedEntry): number {
  if (b.zBe !== a.zBe) return b.zBe - a.zBe;
  if (b.everyTickTrades !== a.everyTickTrades) {
    return b.everyTickTrades - a.everyTickTrades;
  }
  return a.ruleText < b.ruleText ? -1 : a.ruleText > b.ruleText ? 1 : 0;
}

class TopKCollector<T> {
  private items: T[] = [];
  constructor(
    private readonly limit: number,
    private readonly comparator: (a: T, b: T) => number
  ) {}

  push(item: T): void {
    this.items.push(item);
    if (this.items.length >= this.limit * 2 + 16) {
      this.items.sort(this.comparator);
      this.items.length = this.limit;
    }
  }

  getSorted(): T[] {
    this.items.sort(this.comparator);
    if (this.items.length > this.limit) {
      this.items.length = this.limit;
    }
    return this.items;
  }
}

function fastZScore(wins: number, trades: number, pNull: number): number {
  if (trades <= 0) return 0;
  return (wins / trades - pNull) / Math.sqrt((pNull * (1 - pNull)) / trades);
}

interface NonOverlappingTrainCandidate {
  clauseIndices: number[];
  ruleText: string;
  requiredTicks: number;
  stage: CandidateStage;
  trainNonOverlapping: SplitStats;
  trainEveryTick: SplitStats;
}

function compareTrainNonOverlapping(
  a: NonOverlappingTrainCandidate,
  b: NonOverlappingTrainCandidate
): number {
  if (b.trainNonOverlapping.zBe !== a.trainNonOverlapping.zBe) {
    return b.trainNonOverlapping.zBe - a.trainNonOverlapping.zBe;
  }
  if (b.trainNonOverlapping.trades !== a.trainNonOverlapping.trades) {
    return b.trainNonOverlapping.trades - a.trainNonOverlapping.trades;
  }
  return a.ruleText < b.ruleText ? -1 : a.ruleText > b.ruleText ? 1 : 0;
}

function intersectMasksInRange(
  a: Uint32Array,
  b: Uint32Array,
  out: Uint32Array,
  startIdx: number,
  endIdx: number
): number {
  if (endIdx < startIdx) return 0;
  const startWord = startIdx >>> 5;
  const endWord = endIdx >>> 5;
  const startMask = (~0 << (startIdx & 31)) | 0;
  const endMask = (0xffffffff >>> (31 - (endIdx & 31))) | 0;

  let count = 0;
  if (startWord === endWord) {
    const v = a[startWord] & b[startWord] & startMask & endMask;
    out[startWord] = v;
    return v === 0 ? 0 : popcnt32(v);
  }

  const vFirst = a[startWord] & b[startWord] & startMask;
  out[startWord] = vFirst;
  if (vFirst !== 0) count += popcnt32(vFirst);

  for (let w = startWord + 1; w < endWord; w++) {
    const v = a[w] & b[w];
    out[w] = v;
    if (v !== 0) count += popcnt32(v);
  }

  const vLast = a[endWord] & b[endWord] & endMask;
  out[endWord] = vLast;
  if (vLast !== 0) count += popcnt32(vLast);
  return count;
}

function countTailExcludedBits(
  mask: Uint32Array,
  fromIdx: number,
  toIdx: number
): number {
  let dropped = 0;
  for (let i = fromIdx; i <= toIdx; i++) {
    if (((mask[i >>> 5] >>> (i & 31)) & 1) !== 0) dropped++;
  }
  return dropped;
}

function buildMaskFromClauses(
  atomicMasks: readonly Uint32Array[],
  clauseIndices: readonly number[],
  out: Uint32Array,
  startIdx: number,
  endIdx: number
): void {
  if (endIdx < startIdx || clauseIndices.length === 0) return;
  const startWord = startIdx >>> 5;
  const endWord = endIdx >>> 5;
  const startMask = (~0 << (startIdx & 31)) | 0;
  const endMask = (0xffffffff >>> (31 - (endIdx & 31))) | 0;

  const m0 = atomicMasks[clauseIndices[0]];
  const m1 = clauseIndices.length >= 2 ? atomicMasks[clauseIndices[1]] : null;
  const m2 = clauseIndices.length >= 3 ? atomicMasks[clauseIndices[2]] : null;

  for (let w = startWord; w <= endWord; w++) {
    let v = m0[w];
    if (m1) v &= m1[w];
    if (m2) v &= m2[w];
    if (w === startWord) v &= startMask;
    if (w === endWord) v &= endMask;
    out[w] = v;
  }
}

/**
 * Runs Stage A, B, C search on Train (Days 1..45) and promotes top R candidates
 * per `(contract, duration)` to Validation (Days 46..70).
 * Strictly NEVER touches Days 71..90 Holdout.
 */
export function searchMarketTrainAndVal(
  marketData: MarketDataset,
  options: MarketSearchOptions = {}
): MarketSearchResult {
  const tStart = Date.now();
  const {
    minTrainTrades = 35,
    maxTrainTradeRatio = 0.5,
    topEveryTickStageB = 60,
    topAtomsStageC = 24,
    topPrefixesStageC = 20,
    minPrefixTrainTrades = 80,
    topEveryTickStageC = 60,
    promotePerBucket = 25,
    contracts = ALL_OVER_UNDER_CONTRACT_NAMES,
    durations = [1, 5] as const,
  } = options;

  const { symbol: market, digits, epochs, meta } = marketData;
  const ticks = digits.length;

  const split1 = computeSplitRanges(epochs, meta.start_epoch, 1);
  const split5 = computeSplitRanges(epochs, meta.start_epoch, 5);

  const atomicMasks = buildAtomicBitmasks(digits, epochs);
  const outcomeMasks = buildOutcomeBitmasks(digits);

  // Build active (contract, duration) buckets
  interface BucketMeta {
    cdIdx: number;
    contract: OverUnderContractName;
    dur: 1 | 5;
    outIdx: number;
    outMask: Uint32Array;
    trainRange: SplitRange;
    valRange: SplitRange;
    pBe: number;
    maxTrainTrades: number;
  }

  const buckets: BucketMeta[] = [];
  for (const contract of contracts) {
    const { pBe } = evaluateSplitStats(0, 0, contract, TRAIN_DAYS);
    for (const dur of durations) {
      const split = dur === 1 ? split1 : split5;
      const outIdx = getContractDurationIndex(contract, dur);
      buckets.push({
        cdIdx: buckets.length,
        contract,
        dur,
        outIdx,
        outMask: outcomeMasks[outIdx],
        trainRange: split.train,
        valRange: split.val,
        pBe,
        maxTrainTrades: Math.floor(split.train.count * maxTrainTradeRatio),
      });
    }
  }

  const numBuckets = buckets.length;
  const pool = ATOMIC_CLAUSE_POOL;
  const numAtoms = pool.length;
  const words = (ticks + 31) >>> 5;
  const scratchAB = new Uint32Array(words);
  const scratchABC = new Uint32Array(words);

  // Shared train word boundaries (split1.train covers split5.train + up to 4 ticks)
  const train1Start = split1.train.startIdx;
  const train1End = split1.train.endIdx;
  const train5End = split5.train.endIdx;
  const hasTrain1 = split1.train.count > 0;
  const hasTrain5 = split5.train.count > 0;

  let mSearch = 0;

  // Per-bucket Stage A/B/C non-overlapping Train candidates
  const stageACandidates: NonOverlappingTrainCandidate[][] = Array.from(
    { length: numBuckets },
    () => []
  );
  const stageBCandidates: NonOverlappingTrainCandidate[][] = Array.from(
    { length: numBuckets },
    () => []
  );
  const stageCCandidates: NonOverlappingTrainCandidate[][] = Array.from(
    { length: numBuckets },
    () => []
  );

  // ---------------- Stage A: 1-clause ----------------
  for (let aIdx = 0; aIdx < numAtoms; aIdx++) {
    const atom = pool[aIdx];
    const maskA = atomicMasks[aIdx];

    for (let b = 0; b < numBuckets; b++) {
      const bucket = buckets[b];
      mSearch++;
      if (bucket.trainRange.count === 0) continue;

      const et = scoreMaskEveryTick(
        maskA,
        bucket.outMask,
        bucket.trainRange.startIdx,
        bucket.trainRange.endIdx
      );
      if (et.trades < minTrainTrades || et.trades > bucket.maxTrainTrades) {
        continue;
      }

      const no =
        bucket.dur === 1
          ? et
          : scoreMaskNonOverlapping(
              maskA,
              bucket.outMask,
              bucket.trainRange.startIdx,
              bucket.trainRange.endIdx,
              bucket.dur
            );
      if (no.trades < minTrainTrades) continue;

      stageACandidates[b].push({
        clauseIndices: [aIdx],
        ruleText: atom.ruleText,
        requiredTicks: atom.requiredTicks,
        stage: 1,
        trainNonOverlapping: evaluateSplitStats(
          no.wins,
          no.trades,
          bucket.contract,
          TRAIN_DAYS
        ),
        trainEveryTick: evaluateSplitStats(
          et.wins,
          et.trades,
          bucket.contract,
          TRAIN_DAYS
        ),
      });
    }
  }

  // ---------------- Stage B: All compatible 2-clause pairs ----------------
  const stageBCollectors = Array.from(
    { length: numBuckets },
    () => new TopKCollector<FastRankedEntry>(topEveryTickStageB, compareFastEntries)
  );

  const pairStartWord = train1Start >>> 5;
  const pairEndWord5 = hasTrain5 ? train5End >>> 5 : -1;
  const pairEndWord1 = hasTrain1 ? train1End >>> 5 : -1;
  const pairStartMask = (~0 << (train1Start & 31)) | 0;
  const pairEndMask1 = hasTrain1
    ? (0xffffffff >>> (31 - (train1End & 31))) | 0
    : 0;
  const pairEndMask5 = hasTrain5
    ? (0xffffffff >>> (31 - (train5End & 31))) | 0
    : 0;

  // Map bucket index -> dur index (0 for dur=1, 1 for dur=5)
  const bucketDur1List: BucketMeta[] = [];
  const bucketDur5List: BucketMeta[] = [];
  for (const b of buckets) {
    if (b.dur === 1) bucketDur1List.push(b);
    else bucketDur5List.push(b);
  }

  for (let i = 0; i < numAtoms; i++) {
    const atomA = pool[i];
    const maskA = atomicMasks[i];

    for (let j = i + 1; j < numAtoms; j++) {
      const atomB = pool[j];
      if (atomA.conflictKey === atomB.conflictKey) continue;

      mSearch += numBuckets;
      if (!hasTrain1) continue;

      const maskB = atomicMasks[j];
      const trades1 = intersectMasksInRange(
        maskA,
        maskB,
        scratchAB,
        train1Start,
        train1End
      );
      if (trades1 < minTrainTrades) continue;

      const trades5 = hasTrain5
        ? trades1 -
          (train1End > train5End
            ? countTailExcludedBits(scratchAB, train5End + 1, train1End)
            : 0)
        : 0;

      const needDur1 =
        bucketDur1List.length > 0 &&
        trades1 >= minTrainTrades &&
        trades1 <= bucketDur1List[0].maxTrainTrades;
      const needDur5 =
        hasTrain5 &&
        bucketDur5List.length > 0 &&
        trades5 >= minTrainTrades &&
        trades5 <= bucketDur5List[0].maxTrainTrades;

      if (!needDur1 && !needDur5) continue;

      // Accumulate wins across active buckets in a single cache-hot pass
      const winsArr = new Int32Array(numBuckets);
      const activeDur1 = needDur1 ? bucketDur1List : [];
      const activeDur5 = needDur5 ? bucketDur5List : [];
      const d1Len = activeDur1.length;
      const d5Len = activeDur5.length;

      // Fast interior loop over words <= min(pairEndWord5, pairEndWord1) - 1
      const commonEndWord = needDur5
        ? Math.min(pairEndWord5, pairEndWord1) - 1
        : pairEndWord1 - 1;

      if (pairStartWord <= commonEndWord) {
        for (let w = pairStartWord; w <= commonEndWord; w++) {
          const v = scratchAB[w];
          if (v === 0) continue;
          for (let k = 0; k < d1Len; k++) {
            const bm = activeDur1[k];
            const hit = v & bm.outMask[w];
            if (hit !== 0) winsArr[bm.cdIdx] += popcnt32(hit);
          }
          for (let k = 0; k < d5Len; k++) {
            const bm = activeDur5[k];
            const hit = v & bm.outMask[w];
            if (hit !== 0) winsArr[bm.cdIdx] += popcnt32(hit);
          }
        }
      }

      // Handle final boundary words separately for dur1 and dur5
      const tailStart1 = Math.max(pairStartWord, commonEndWord + 1);
      for (let w = tailStart1; w <= pairEndWord1; w++) {
        let v = scratchAB[w];
        if (w === pairStartWord) v &= pairStartMask;
        if (w === pairEndWord1) v &= pairEndMask1;
        if (v === 0) continue;
        for (let k = 0; k < d1Len; k++) {
          const bm = activeDur1[k];
          const hit = v & bm.outMask[w];
          if (hit !== 0) winsArr[bm.cdIdx] += popcnt32(hit);
        }
      }

      if (needDur5) {
        const tailStart5 = Math.max(pairStartWord, commonEndWord + 1);
        for (let w = tailStart5; w <= pairEndWord5; w++) {
          let v = scratchAB[w];
          if (w === pairStartWord) v &= pairStartMask;
          if (w === pairEndWord5) v &= pairEndMask5;
          if (v === 0) continue;
          for (let k = 0; k < d5Len; k++) {
            const bm = activeDur5[k];
            const hit = v & bm.outMask[w];
            if (hit !== 0) winsArr[bm.cdIdx] += popcnt32(hit);
          }
        }
      }

      const ruleText = buildCanonicalRuleText([atomA, atomB]);
      const reqTicks = Math.max(atomA.requiredTicks, atomB.requiredTicks);

      for (let k = 0; k < d1Len; k++) {
        const bm = activeDur1[k];
        const w = winsArr[bm.cdIdx];
        stageBCollectors[bm.cdIdx].push({
          clauseIndices: [i, j],
          ruleText,
          requiredTicks: reqTicks,
          stage: 2,
          everyTickTrades: trades1,
          everyTickWins: w,
          zBe: fastZScore(w, trades1, bm.pBe),
        });
      }
      for (let k = 0; k < d5Len; k++) {
        const bm = activeDur5[k];
        const w = winsArr[bm.cdIdx];
        stageBCollectors[bm.cdIdx].push({
          clauseIndices: [i, j],
          ruleText,
          requiredTicks: reqTicks,
          stage: 2,
          everyTickTrades: trades5,
          everyTickWins: w,
          zBe: fastZScore(w, trades5, bm.pBe),
        });
      }
    }
  }

  // Re-score top 60 every-tick Stage B pairs per bucket non-overlappingly on Train
  for (let b = 0; b < numBuckets; b++) {
    const bm = buckets[b];
    const topB = stageBCollectors[b].getSorted();
    for (const entry of topB) {
      let noTrades = entry.everyTickTrades;
      let noWins = entry.everyTickWins;
      if (bm.dur === 5) {
        buildMaskFromClauses(
          atomicMasks,
          entry.clauseIndices,
          scratchAB,
          bm.trainRange.startIdx,
          bm.trainRange.endIdx
        );
        const no = scoreMaskNonOverlapping(
          scratchAB,
          bm.outMask,
          bm.trainRange.startIdx,
          bm.trainRange.endIdx,
          bm.dur
        );
        noTrades = no.trades;
        noWins = no.wins;
      }
      if (noTrades < minTrainTrades) continue;

      stageBCandidates[b].push({
        clauseIndices: entry.clauseIndices,
        ruleText: entry.ruleText,
        requiredTicks: entry.requiredTicks,
        stage: 2,
        trainNonOverlapping: evaluateSplitStats(
          noWins,
          noTrades,
          bm.contract,
          TRAIN_DAYS
        ),
        trainEveryTick: evaluateSplitStats(
          entry.everyTickWins,
          entry.everyTickTrades,
          bm.contract,
          TRAIN_DAYS
        ),
      });
    }
  }

  // ---------------- Stage C: 3-clause (C1 Top-Atom Triples + C2 Prefix Expansion) ----------------
  const stageCCollectors = Array.from(
    { length: numBuckets },
    () => new TopKCollector<FastRankedEntry>(topEveryTickStageC, compareFastEntries)
  );
  const seenTriplesByBucket = Array.from(
    { length: numBuckets },
    () => new Set<number>()
  );

  // Build C1 atom sets per bucket & C2 prefix groups separately for exact Stage C1 + C2 semantics
  const c1PairMap = new Map<
    number,
    { p1: number; p2: number; targets: Array<{ bIdx: number; allowedC: number[] }> }
  >();

  for (let b = 0; b < numBuckets; b++) {
    const sortedA = [...stageACandidates[b]].sort(compareTrainNonOverlapping);
    const conflictCounts = new Map<string, number>();
    const topAtomsB: number[] = [];
    for (const cand of sortedA) {
      const atomIdx = cand.clauseIndices[0];
      const ck = pool[atomIdx].conflictKey;
      const cnt = conflictCounts.get(ck) ?? 0;
      if (cnt >= 2) continue;
      conflictCounts.set(ck, cnt + 1);
      topAtomsB.push(atomIdx);
      if (topAtomsB.length >= topAtomsStageC) break;
    }
    topAtomsB.sort((x, y) => x - y);

    for (let i = 0; i < topAtomsB.length; i++) {
      const a1 = topAtomsB[i];
      for (let j = i + 1; j < topAtomsB.length; j++) {
        const a2 = topAtomsB[j];
        if (pool[a1].conflictKey === pool[a2].conflictKey) continue;
        const allowedC: number[] = [];
        for (let k = j + 1; k < topAtomsB.length; k++) {
          const a3 = topAtomsB[k];
          if (
            pool[a3].conflictKey !== pool[a1].conflictKey &&
            pool[a3].conflictKey !== pool[a2].conflictKey
          ) {
            allowedC.push(a3);
          }
        }
        if (allowedC.length === 0) continue;
        const pairKey = (a1 << 8) | a2;
        let grp = c1PairMap.get(pairKey);
        if (!grp) {
          grp = { p1: a1, p2: a2, targets: [] };
          c1PairMap.set(pairKey, grp);
        }
        grp.targets.push({ bIdx: b, allowedC });
      }
    }
  }

  // Helper to evaluate a triple `(p1, p2, c)` across a list of requesting bucket indices
  const evaluateThirdAtomsForPair = (
    p1: number,
    p2: number,
    cMap: Map<number, number[]> // thirdAtomIdx -> bucketIndices needing evaluation
  ) => {
    const atom1 = pool[p1];
    const atom2 = pool[p2];

    if (!hasTrain1) {
      for (const [c, bList] of cMap.entries()) {
        const sorted = [p1, p2, c].sort((x, y) => x - y);
        const triKey = (sorted[0] << 16) | (sorted[1] << 8) | sorted[2];
        for (const bIdx of bList) {
          if (!seenTriplesByBucket[bIdx].has(triKey)) {
            seenTriplesByBucket[bIdx].add(triKey);
            mSearch++;
          }
        }
      }
      return;
    }

    const abTrades1 = intersectMasksInRange(
      atomicMasks[p1],
      atomicMasks[p2],
      scratchAB,
      train1Start,
      train1End
    );

    if (abTrades1 < minTrainTrades) {
      // Exact upper-bound prune: AB & C cannot reach minTrainTrades
      for (const [c, bList] of cMap.entries()) {
        const sorted = [p1, p2, c].sort((x, y) => x - y);
        const triKey = (sorted[0] << 16) | (sorted[1] << 8) | sorted[2];
        for (const bIdx of bList) {
          if (!seenTriplesByBucket[bIdx].has(triKey)) {
            seenTriplesByBucket[bIdx].add(triKey);
            mSearch++;
          }
        }
      }
      return;
    }

    for (const [c, rawBList] of cMap.entries()) {
      const sorted = [p1, p2, c].sort((x, y) => x - y);
      const triKey = (sorted[0] << 16) | (sorted[1] << 8) | sorted[2];
      const activeBuckets: BucketMeta[] = [];
      for (const bIdx of rawBList) {
        if (!seenTriplesByBucket[bIdx].has(triKey)) {
          seenTriplesByBucket[bIdx].add(triKey);
          mSearch++;
          activeBuckets.push(buckets[bIdx]);
        }
      }
      if (activeBuckets.length === 0) continue;

      const trades1 = intersectMasksInRange(
        scratchAB,
        atomicMasks[c],
        scratchABC,
        train1Start,
        train1End
      );
      if (trades1 < minTrainTrades) continue;

      const trades5 = hasTrain5
        ? trades1 -
          (train1End > train5End
            ? countTailExcludedBits(scratchABC, train5End + 1, train1End)
            : 0)
        : 0;

      const act1: BucketMeta[] = [];
      const act5: BucketMeta[] = [];
      for (const bm of activeBuckets) {
        if (bm.dur === 1) {
          if (trades1 >= minTrainTrades && trades1 <= bm.maxTrainTrades) {
            act1.push(bm);
          }
        } else if (hasTrain5) {
          if (trades5 >= minTrainTrades && trades5 <= bm.maxTrainTrades) {
            act5.push(bm);
          }
        }
      }
      if (act1.length === 0 && act5.length === 0) continue;

      const winsArr = new Int32Array(numBuckets);
      const commonEndWord =
        act5.length > 0
          ? Math.min(pairEndWord5, pairEndWord1) - 1
          : pairEndWord1 - 1;

      if (pairStartWord <= commonEndWord) {
        for (let w = pairStartWord; w <= commonEndWord; w++) {
          const v = scratchABC[w];
          if (v === 0) continue;
          for (let k = 0; k < act1.length; k++) {
            const bm = act1[k];
            const hit = v & bm.outMask[w];
            if (hit !== 0) winsArr[bm.cdIdx] += popcnt32(hit);
          }
          for (let k = 0; k < act5.length; k++) {
            const bm = act5[k];
            const hit = v & bm.outMask[w];
            if (hit !== 0) winsArr[bm.cdIdx] += popcnt32(hit);
          }
        }
      }

      const tailStart = Math.max(pairStartWord, commonEndWord + 1);
      for (let w = tailStart; w <= pairEndWord1; w++) {
        let v = scratchABC[w];
        if (w === pairStartWord) v &= pairStartMask;
        if (w === pairEndWord1) v &= pairEndMask1;
        if (v === 0) continue;
        for (let k = 0; k < act1.length; k++) {
          const bm = act1[k];
          const hit = v & bm.outMask[w];
          if (hit !== 0) winsArr[bm.cdIdx] += popcnt32(hit);
        }
      }

      if (act5.length > 0) {
        for (let w = tailStart; w <= pairEndWord5; w++) {
          let v = scratchABC[w];
          if (w === pairStartWord) v &= pairStartMask;
          if (w === pairEndWord5) v &= pairEndMask5;
          if (v === 0) continue;
          for (let k = 0; k < act5.length; k++) {
            const bm = act5[k];
            const hit = v & bm.outMask[w];
            if (hit !== 0) winsArr[bm.cdIdx] += popcnt32(hit);
          }
        }
      }

      const atom3 = pool[c];
      const ruleText = buildCanonicalRuleText([atom1, atom2, atom3]);
      const reqTicks = Math.max(
        atom1.requiredTicks,
        atom2.requiredTicks,
        atom3.requiredTicks
      );

      for (const bm of act1) {
        const w = winsArr[bm.cdIdx];
        stageCCollectors[bm.cdIdx].push({
          clauseIndices: sorted,
          ruleText,
          requiredTicks: reqTicks,
          stage: 3,
          everyTickTrades: trades1,
          everyTickWins: w,
          zBe: fastZScore(w, trades1, bm.pBe),
        });
      }
      for (const bm of act5) {
        const w = winsArr[bm.cdIdx];
        stageCCollectors[bm.cdIdx].push({
          clauseIndices: sorted,
          ruleText,
          requiredTicks: reqTicks,
          stage: 3,
          everyTickTrades: trades5,
          everyTickWins: w,
          zBe: fastZScore(w, trades5, bm.pBe),
        });
      }
    }
  };

  // Run Stage C1 (Top-Atom Triples)
  for (const grp of c1PairMap.values()) {
    const cMap = new Map<number, number[]>();
    for (const tgt of grp.targets) {
      for (const c of tgt.allowedC) {
        let list = cMap.get(c);
        if (!list) {
          list = [];
          cMap.set(c, list);
        }
        list.push(tgt.bIdx);
      }
    }
    evaluateThirdAtomsForPair(grp.p1, grp.p2, cMap);
  }

  // Run Stage C2 (Prefix Expansion: top P=20 2-clause pairs with trainTradesNonOverlapping >= 80)
  const c2PairMap = new Map<
    number,
    { p1: number; p2: number; bucketIndices: number[] }
  >();
  for (let b = 0; b < numBuckets; b++) {
    const eligiblePrefixes = stageBCandidates[b]
      .filter((c) => c.trainNonOverlapping.trades >= minPrefixTrainTrades)
      .sort(compareTrainNonOverlapping)
      .slice(0, topPrefixesStageC);

    for (const pref of eligiblePrefixes) {
      const p1 = pref.clauseIndices[0];
      const p2 = pref.clauseIndices[1];
      const pairKey = (p1 << 8) | p2;
      let grp = c2PairMap.get(pairKey);
      if (!grp) {
        grp = { p1, p2, bucketIndices: [] };
        c2PairMap.set(pairKey, grp);
      }
      if (!grp.bucketIndices.includes(b)) {
        grp.bucketIndices.push(b);
      }
    }
  }

  for (const grp of c2PairMap.values()) {
    const ck1 = pool[grp.p1].conflictKey;
    const ck2 = pool[grp.p2].conflictKey;
    const cMap = new Map<number, number[]>();
    for (let c = 0; c < numAtoms; c++) {
      if (c === grp.p1 || c === grp.p2) continue;
      const ck = pool[c].conflictKey;
      if (ck === ck1 || ck === ck2) continue;
      cMap.set(c, grp.bucketIndices);
    }
    evaluateThirdAtomsForPair(grp.p1, grp.p2, cMap);
  }

  // Re-score top 60 every-tick triples per bucket non-overlappingly on Train
  for (let b = 0; b < numBuckets; b++) {
    const bm = buckets[b];
    const topC = stageCCollectors[b].getSorted();
    for (const entry of topC) {
      let noTrades = entry.everyTickTrades;
      let noWins = entry.everyTickWins;
      if (bm.dur === 5) {
        buildMaskFromClauses(
          atomicMasks,
          entry.clauseIndices,
          scratchABC,
          bm.trainRange.startIdx,
          bm.trainRange.endIdx
        );
        const no = scoreMaskNonOverlapping(
          scratchABC,
          bm.outMask,
          bm.trainRange.startIdx,
          bm.trainRange.endIdx,
          bm.dur
        );
        noTrades = no.trades;
        noWins = no.wins;
      }
      if (noTrades < minTrainTrades) continue;

      stageCCandidates[b].push({
        clauseIndices: entry.clauseIndices,
        ruleText: entry.ruleText,
        requiredTicks: entry.requiredTicks,
        stage: 3,
        trainNonOverlapping: evaluateSplitStats(
          noWins,
          noTrades,
          bm.contract,
          TRAIN_DAYS
        ),
        trainEveryTick: evaluateSplitStats(
          entry.everyTickWins,
          entry.everyTickTrades,
          bm.contract,
          TRAIN_DAYS
        ),
      });
    }
  }

  // ---------------- Validation Promotion (Top R = 25 per bucket) ----------------
  const valCandidates: TrainValCandidate[] = [];
  let mVal = 0;

  for (let b = 0; b < numBuckets; b++) {
    const bm = buckets[b];
    const combinedMap = new Map<string, NonOverlappingTrainCandidate>();

    for (const list of [
      stageACandidates[b],
      stageBCandidates[b],
      stageCCandidates[b],
    ]) {
      for (const cand of list) {
        if (cand.trainNonOverlapping.trades < minTrainTrades) continue;
        if (cand.trainNonOverlapping.zBase <= 0) continue;
        if (!combinedMap.has(cand.ruleText)) {
          combinedMap.set(cand.ruleText, cand);
        }
      }
    }

    const promoted = Array.from(combinedMap.values())
      .sort(compareTrainNonOverlapping)
      .slice(0, promotePerBucket);

    for (const cand of promoted) {
      mVal++;
      buildMaskFromClauses(
        atomicMasks,
        cand.clauseIndices,
        scratchABC,
        bm.valRange.startIdx,
        bm.valRange.endIdx
      );
      const valEt = scoreMaskEveryTick(
        scratchABC,
        bm.outMask,
        bm.valRange.startIdx,
        bm.valRange.endIdx
      );
      const valNo =
        bm.dur === 1
          ? valEt
          : scoreMaskNonOverlapping(
              scratchABC,
              bm.outMask,
              bm.valRange.startIdx,
              bm.valRange.endIdx,
              bm.dur
            );

      valCandidates.push({
        market,
        contract: bm.contract,
        durationTicks: bm.dur,
        ruleText: cand.ruleText,
        clauseIndices: cand.clauseIndices,
        clauseCount: cand.clauseIndices.length,
        requiredTicks: cand.requiredTicks,
        stage: cand.stage,
        trainNonOverlapping: cand.trainNonOverlapping,
        trainEveryTick: cand.trainEveryTick,
        valNonOverlapping: evaluateSplitStats(
          valNo.wins,
          valNo.trades,
          bm.contract,
          VAL_DAYS
        ),
        valEveryTick: evaluateSplitStats(
          valEt.wins,
          valEt.trades,
          bm.contract,
          VAL_DAYS
        ),
      });
    }
  }

  return {
    market,
    ticks,
    mSearch,
    mVal,
    split1,
    split5,
    valCandidates,
    durationMs: Date.now() - tStart,
  };
}

function compareValForShortlist(
  a: TrainValCandidate,
  b: TrainValCandidate
): number {
  if (b.valNonOverlapping.zBe !== a.valNonOverlapping.zBe) {
    return b.valNonOverlapping.zBe - a.valNonOverlapping.zBe;
  }
  if (b.valNonOverlapping.trades !== a.valNonOverlapping.trades) {
    return b.valNonOverlapping.trades - a.valNonOverlapping.trades;
  }
  if (b.valNonOverlapping.pnlUsd !== a.valNonOverlapping.pnlUsd) {
    return b.valNonOverlapping.pnlUsd - a.valNonOverlapping.pnlUsd;
  }
  if (a.market !== b.market) return a.market < b.market ? -1 : 1;
  if (a.contract !== b.contract) return a.contract < b.contract ? -1 : 1;
  if (a.durationTicks !== b.durationTicks) {
    return a.durationTicks - b.durationTicks;
  }
  return a.ruleText < b.ruleText ? -1 : a.ruleText > b.ruleText ? 1 : 0;
}

function shortlistKey(c: TrainValCandidate): string {
  return `${c.market}__${c.contract}__${c.durationTicks}__${c.ruleText}`;
}

/**
 * Selects the frozen Holdout shortlist (`K <= maxShortlist`, default 100)
 * strictly from Validation (Days 46..70) metrics:
 * 1) Filter to `valTradesNonOverlapping >= minValTrades` (default 15).
 * 2) Guarantee #1 ranked eligible candidate per market (if available).
 * 3) Fill remaining slots up to `maxShortlist` in global `z_val_be` rank order.
 */
export function selectFrozenHoldoutShortlist(
  allValCandidates: readonly TrainValCandidate[],
  options: { maxShortlist?: number; minValTrades?: number } = {}
): TrainValCandidate[] {
  const { maxShortlist = 100, minValTrades = 15 } = options;
  if (maxShortlist <= 0) return [];

  const eligible = allValCandidates
    .filter((c) => c.valNonOverlapping.trades >= minValTrades)
    .sort(compareValForShortlist);

  const selected: TrainValCandidate[] = [];
  const seenKeys = new Set<string>();
  const seenMarkets = new Set<string>();

  // First pass: #1 candidate per market (in global rank order across markets)
  for (const cand of eligible) {
    if (selected.length >= maxShortlist) break;
    if (seenMarkets.has(cand.market)) continue;
    const key = shortlistKey(cand);
    seenMarkets.add(cand.market);
    seenKeys.add(key);
    selected.push(cand);
  }

  // Second pass: fill up to maxShortlist in global rank order
  for (const cand of eligible) {
    if (selected.length >= maxShortlist) break;
    const key = shortlistKey(cand);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    selected.push(cand);
  }

  selected.sort(compareValForShortlist);
  return selected;
}

export interface FrozenCandidateRef {
  market: string;
  contract: OverUnderContractName;
  durationTicks: 1 | 5;
  ruleText: string;
}

export interface HoldoutEvaluationResult {
  market: string;
  contract: OverUnderContractName;
  durationTicks: 1 | 5;
  ruleText: string;
  parsed: ParsedTradingRule;
  holdoutNonOverlapping: SplitStats;
  holdoutEveryTick: SplitStats;
  trainPlusValNonOverlapping: SplitStats;
  parityCheckedTicks: number;
  parityTriggerTicksChecked: number;
  parityNonTriggerTicksChecked: number;
  parityMismatches: number;
  parityErrorSamples: string[];
}

/**
 * Evaluates Days 1..70 combined (Train + Val) non-overlappingly for `days1to60Trades`/`WinPct` metrics.
 */
export function evaluateTrainPlusValCombined(
  marketData: MarketDataset,
  candidate: FrozenCandidateRef
): SplitStats {
  const { digits, epochs, meta } = marketData;
  const parsed = parseTradingRule({
    market: candidate.market,
    contract: candidate.contract,
    ruleText: candidate.ruleText,
  });
  if (!parsed.valid) {
    throw new Error(
      `Invalid rule in evaluateTrainPlusValCombined: ${parsed.parseErrors.join("; ")}`
    );
  }

  const split = computeSplitRanges(
    epochs,
    meta.start_epoch,
    candidate.durationTicks
  );
  const startIdx = split.train.startIdx;
  const endIdx = split.val.endIdx;
  const res = evaluateRuleDirectInRange({
    digits,
    epochs,
    startIdx,
    endIdx,
    dur: candidate.durationTicks,
    parsedRule: parsed,
    collectTriggers: false,
  });

  return evaluateSplitStats(
    res.nonOverlappingWins,
    res.nonOverlappingTrades,
    candidate.contract,
    TRAIN_DAYS + VAL_DAYS
  );
}

/**
 * Evaluates a single frozen candidate on unseen Days 71..90 Holdout AND runs
 * 100% deterministic parity verification on all Holdout triggers + stratified
 * non-trigger & warmup/boundary ticks against `@profithub/shared` (`parseTradingRule`,
 * `evaluateRuleOnTicks`, `evaluateOverUnderOutcome`).
 */
export function evaluateFrozenHoldoutRule(
  marketData: MarketDataset,
  candidate: FrozenCandidateRef
): HoldoutEvaluationResult {
  const { digits, epochs, meta } = marketData;
  const parsed = parseTradingRule({
    market: candidate.market,
    contract: candidate.contract,
    ruleText: candidate.ruleText,
  });
  if (!parsed.valid) {
    throw new Error(
      `Invalid rule in evaluateFrozenHoldoutRule: ${parsed.parseErrors.join("; ")}`
    );
  }

  const split = computeSplitRanges(
    epochs,
    meta.start_epoch,
    candidate.durationTicks
  );
  const testStart = split.test.startIdx;
  const testEnd = split.test.endIdx;

  const holdoutRes = evaluateRuleDirectInRange({
    digits,
    epochs,
    startIdx: testStart,
    endIdx: testEnd,
    dur: candidate.durationTicks,
    parsedRule: parsed,
    collectTriggers: true,
  });

  const trainPlusValNonOverlapping = evaluateTrainPlusValCombined(
    marketData,
    candidate
  );

  // Parity verification against evaluateRuleOnTicks() & evaluateOverUnderOutcome()
  const triggerSet = new Set<number>(holdoutRes.triggerIndices);
  const sampleChecks = new Map<number, boolean>(); // tickIdx -> expectedMatched

  // 1) 100% of Holdout trigger events
  for (const idx of holdoutRes.triggerIndices) {
    sampleChecks.set(idx, true);
  }

  // 2) Pure warmup ticks (< parsed.requiredTicks - 1) MUST NOT match
  const warmupZeroCandidates = [
    0,
    1,
    28,
    29,
    98,
    99,
    998,
    999,
    parsed.requiredTicks - 2,
  ];
  for (const wb of warmupZeroCandidates) {
    if (wb >= 0 && wb < parsed.requiredTicks - 1 && wb < digits.length) {
      sampleChecks.set(wb, false);
    }
  }

  // 3) First warmed-up boundary ticks around parsed.requiredTicks - 1 and W=30/100/1000
  const warmedBoundaries = [
    parsed.requiredTicks - 1,
    parsed.requiredTicks,
    29,
    30,
    99,
    100,
    999,
    1000,
  ];
  for (const wb of warmedBoundaries) {
    if (wb >= parsed.requiredTicks - 1 && wb <= testEnd) {
      if (wb >= testStart) {
        sampleChecks.set(wb, triggerSet.has(wb));
      } else {
        const singleRes = evaluateRuleDirectInRange({
          digits,
          epochs,
          startIdx: wb,
          endIdx: wb,
          dur: candidate.durationTicks,
          parsedRule: parsed,
          collectTriggers: true,
        });
        sampleChecks.set(wb, singleRes.triggerIndices.length > 0);
      }
    }
  }

  // 4) Holdout UTC hour/second boundary ticks & deterministic stratified non-trigger sample
  if (testEnd >= testStart) {
    const boundaryScanLimit = Math.min(testEnd, testStart + 4000);
    let addedHourTransitions = 0;
    let addedSecTransitions = 0;
    for (let i = Math.max(testStart, 1); i <= boundaryScanLimit; i++) {
      const prevH = ((epochs[i - 1] % 86400) / 3600) | 0;
      const curH = ((epochs[i] % 86400) / 3600) | 0;
      if (curH !== prevH && addedHourTransitions < 4) {
        sampleChecks.set(i - 1, triggerSet.has(i - 1));
        sampleChecks.set(i, triggerSet.has(i));
        addedHourTransitions++;
      }
      const prevSecBucket = ((epochs[i - 1] % 60) / 10) | 0;
      const curSecBucket = ((epochs[i] % 60) / 10) | 0;
      if (curSecBucket !== prevSecBucket && addedSecTransitions < 8) {
        sampleChecks.set(i - 1, triggerSet.has(i - 1));
        sampleChecks.set(i, triggerSet.has(i));
        addedSecTransitions++;
      }
      if (addedHourTransitions >= 4 && addedSecTransitions >= 8) break;
    }

    const stride = Math.max(1, Math.floor((testEnd - testStart + 1) / 240));
    for (let i = testStart; i <= testEnd; i += stride) {
      if (!sampleChecks.has(i)) sampleChecks.set(i, triggerSet.has(i));
    }
    sampleChecks.set(testStart, triggerSet.has(testStart));
    sampleChecks.set(testEnd, triggerSet.has(testEnd));
  }

  let parityMismatches = 0;
  let parityTriggerTicksChecked = 0;
  let parityNonTriggerTicksChecked = 0;
  const parityErrorSamples: string[] = [];

  const req = parsed.requiredTicks;
  const reusableDigits = new Array<number>(req);
  const reusableEpochs = new Array<number>(req);

  for (const [idx, expectedMatched] of sampleChecks.entries()) {
    if (expectedMatched) parityTriggerTicksChecked++;
    else parityNonTriggerTicksChecked++;

    let evalRes;
    if (idx + 1 < req) {
      const len = idx + 1;
      const dSlice = new Array<number>(len);
      const eSlice = new Array<number>(len);
      for (let t = 0; t < len; t++) {
        dSlice[t] = digits[t];
        eSlice[t] = epochs[t];
      }
      evalRes = evaluateRuleOnTicks(parsed, dSlice, eSlice);
    } else {
      const start = idx + 1 - req;
      for (let t = 0; t < req; t++) {
        reusableDigits[t] = digits[start + t];
        reusableEpochs[t] = epochs[start + t];
      }
      evalRes = evaluateRuleOnTicks(parsed, reusableDigits, reusableEpochs);
    }

    if (evalRes.matched !== expectedMatched) {
      parityMismatches++;
      if (parityErrorSamples.length < 10) {
        parityErrorSamples.push(
          `idx=${idx}: expected matched=${expectedMatched}, evaluateRuleOnTicks returned ${evalRes.matched}`
        );
      }
    }

    if (expectedMatched && idx + candidate.durationTicks < digits.length) {
      const exitDigit = digits[idx + candidate.durationTicks];
      const expectedWon =
        parsed.contractType === "DIGITOVER"
          ? exitDigit > parsed.barrier
          : exitDigit < parsed.barrier;
      const sharedWon = evaluateOverUnderOutcome(
        parsed.contractType,
        parsed.barrier,
        exitDigit
      );
      if (sharedWon !== expectedWon) {
        parityMismatches++;
        if (parityErrorSamples.length < 10) {
          parityErrorSamples.push(
            `idx=${idx}: outcome mismatch exitDigit=${exitDigit}`
          );
        }
      }
    }
  }

  return {
    market: candidate.market,
    contract: candidate.contract,
    durationTicks: candidate.durationTicks,
    ruleText: candidate.ruleText,
    parsed,
    holdoutNonOverlapping: evaluateSplitStats(
      holdoutRes.nonOverlappingWins,
      holdoutRes.nonOverlappingTrades,
      candidate.contract,
      HOLDOUT_DAYS
    ),
    holdoutEveryTick: evaluateSplitStats(
      holdoutRes.everyTickWins,
      holdoutRes.everyTickTrades,
      candidate.contract,
      HOLDOUT_DAYS
    ),
    trainPlusValNonOverlapping,
    parityCheckedTicks: sampleChecks.size,
    parityTriggerTicksChecked,
    parityNonTriggerTicksChecked,
    parityMismatches,
    parityErrorSamples,
  };
}

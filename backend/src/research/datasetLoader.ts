import fs from "fs";
import path from "path";
import { OVER_UNDER_MARKETS } from "@profithub/shared";

export const SECONDS_PER_DAY = 86400;
export const TRAIN_DAYS = 45;
export const VAL_DAYS = 25;
export const HOLDOUT_DAYS = 20;

export const DEFAULT_DATA_90DAY_DIR = path.resolve(
  __dirname,
  "../../..",
  "data-90day"
);

export interface MarketMeta {
  symbol: string;
  start_epoch: number;
  step_seconds: number;
  pip_size: number;
  ticks: number;
  gaps: Array<[number, number]>;
  digit_parts: number;
  chunk_size: number;
}

export interface MarketDataset {
  symbol: string;
  meta: MarketMeta;
  digits: Uint8Array;
  epochs: Uint32Array;
}

export interface SplitRange {
  startIdx: number;
  endIdx: number;
  count: number;
}

export interface MarketSplitRanges {
  durationTicks: 1 | 5;
  trainStartEpoch: number;
  valStartEpoch: number;
  testStartEpoch: number;
  train: SplitRange;
  val: SplitRange;
  test: SplitRange;
}

interface DigitPartFile {
  symbol?: string;
  part?: number;
  digits: string;
}

/**
 * Lists canonical Over/Under markets available under `dataDir`.
 * Optionally filters to a subset of market symbols.
 */
export function listAvailableMarkets(
  dataDir: string = DEFAULT_DATA_90DAY_DIR,
  filter?: readonly string[]
): string[] {
  const canonical = OVER_UNDER_MARKETS.map((m) => m.symbol).filter((sym) =>
    fs.existsSync(path.join(dataDir, sym, "meta.json"))
  );

  if (!filter || filter.length === 0) {
    return canonical;
  }

  const normalizedFilter = filter
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0);
  const availableSet = new Set(canonical);
  const selected: string[] = [];
  const seen = new Set<string>();

  for (const sym of normalizedFilter) {
    if (!availableSet.has(sym)) {
      throw new Error(
        `Market "${sym}" not found under ${dataDir}. Available: ${canonical.join(", ")}`
      );
    }
    if (!seen.has(sym)) {
      seen.add(sym);
      selected.push(sym);
    }
  }
  return selected;
}

/**
 * Reconstructs UTC Unix epoch seconds for every tick index `0 .. ticks - 1`
 * per data-90day/README.md and validates gap invariants.
 */
export function reconstructEpochs(
  ticks: number,
  startEpoch: number,
  stepSeconds: number,
  gaps: readonly (readonly [number, number])[],
  validate90DaySpan = true
): Uint32Array {
  if (!Number.isInteger(ticks) || ticks <= 0) {
    throw new Error(`Invalid tick count: ${ticks}`);
  }
  if (!Number.isInteger(startEpoch) || startEpoch <= 0) {
    throw new Error(`Invalid start_epoch: ${startEpoch}`);
  }
  if (!Number.isInteger(stepSeconds) || stepSeconds <= 0) {
    throw new Error(`Invalid step_seconds: ${stepSeconds}`);
  }

  let prevGapIdx = -1;
  for (let g = 0; g < gaps.length; g++) {
    const entry = gaps[g];
    if (!Array.isArray(entry) || entry.length < 2) {
      throw new Error(`Malformed gap entry at position ${g}`);
    }
    const idx = entry[0];
    const dt = entry[1];
    if (!Number.isInteger(idx) || idx < 0 || idx >= ticks) {
      throw new Error(
        `Gap index ${idx} out of bounds [0, ${ticks - 1}] at gap #${g}`
      );
    }
    if (idx < prevGapIdx) {
      throw new Error(
        `Gap indices are not non-decreasing: ${idx} < ${prevGapIdx} at gap #${g}`
      );
    }
    if (!Number.isFinite(dt) || dt < 0) {
      throw new Error(`Invalid gap dt_seconds ${dt} at gap #${g}`);
    }
    prevGapIdx = idx;
  }

  const epochs = new Uint32Array(ticks);
  let gapCursor = 0;
  let cumDelta = 0;
  const numGaps = gaps.length;

  for (let i = 0; i < ticks; i++) {
    while (gapCursor < numGaps && gaps[gapCursor][0] === i) {
      cumDelta += gaps[gapCursor][1] - stepSeconds;
      gapCursor++;
    }
    epochs[i] = startEpoch + i * stepSeconds + cumDelta;
  }

  if (validate90DaySpan) {
    const lastEpoch = epochs[ticks - 1];
    const minExpected = startEpoch + 89 * SECONDS_PER_DAY;
    const maxExpected = startEpoch + 91 * SECONDS_PER_DAY;
    if (lastEpoch < minExpected || lastEpoch > maxExpected) {
      throw new Error(
        `Reconstructed epoch[${ticks - 1}]=${lastEpoch} outside 90-day range [${minExpected}, ${maxExpected}]`
      );
    }
  }

  return epochs;
}

/**
 * Loads a single market from `data-90day/<symbol>/` into compact typed arrays
 * (`Uint8Array` for digits 0..9, `Uint32Array` for UTC epoch seconds).
 */
export function loadMarketDataset(
  symbol: string,
  dataDir: string = DEFAULT_DATA_90DAY_DIR
): MarketDataset {
  const cleanSymbol = symbol.trim().toUpperCase();
  const marketDir = path.join(dataDir, cleanSymbol);
  const metaPath = path.join(marketDir, "meta.json");

  if (!fs.existsSync(metaPath)) {
    throw new Error(`Missing meta.json for market ${cleanSymbol} at ${metaPath}`);
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as MarketMeta;
  if (meta.symbol && meta.symbol.toUpperCase() !== cleanSymbol) {
    throw new Error(
      `Symbol mismatch in ${metaPath}: expected ${cleanSymbol}, found ${meta.symbol}`
    );
  }
  if (!Number.isInteger(meta.ticks) || meta.ticks <= 0) {
    throw new Error(`Invalid meta.ticks in ${metaPath}: ${meta.ticks}`);
  }
  if (!Number.isInteger(meta.digit_parts) || meta.digit_parts <= 0) {
    throw new Error(`Invalid meta.digit_parts in ${metaPath}: ${meta.digit_parts}`);
  }

  const digits = new Uint8Array(meta.ticks);
  let offset = 0;

  for (let p = 0; p < meta.digit_parts; p++) {
    const partPath = path.join(marketDir, `part${p}.json`);
    if (!fs.existsSync(partPath)) {
      throw new Error(`Missing part file ${partPath}`);
    }
    const partObj = JSON.parse(fs.readFileSync(partPath, "utf8")) as DigitPartFile;
    if (partObj.part !== undefined && partObj.part !== p) {
      throw new Error(
        `Part index mismatch in ${partPath}: expected ${p}, got ${partObj.part}`
      );
    }
    const s = partObj.digits;
    if (typeof s !== "string") {
      throw new Error(`Invalid digits string in ${partPath}`);
    }
    const len = s.length;
    if (offset + len > meta.ticks) {
      throw new Error(
        `Digit length overflow in ${partPath}: ${offset + len} > ${meta.ticks}`
      );
    }
    for (let j = 0; j < len; j++) {
      const code = s.charCodeAt(j);
      if (code < 48 || code > 57) {
        throw new Error(
          `Invalid digit char "${s[j]}" (code ${code}) in ${partPath} at local offset ${j}`
        );
      }
      digits[offset++] = code - 48;
    }
  }

  if (offset !== meta.ticks) {
    throw new Error(
      `Concatenated digit length ${offset} !== meta.ticks ${meta.ticks} for ${cleanSymbol}`
    );
  }

  const epochs = reconstructEpochs(
    meta.ticks,
    meta.start_epoch,
    meta.step_seconds,
    meta.gaps ?? [],
    true
  );

  return {
    symbol: cleanSymbol,
    meta,
    digits,
    epochs,
  };
}

function lowerBoundEpoch(epochs: Uint32Array, target: number): number {
  let lo = 0;
  let hi = epochs.length;
  while (lo < hi) {
    const mid = lo + ((hi - lo) >>> 1);
    if (epochs[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function makeSplitRange(startIdx: number, endIdx: number): SplitRange {
  if (endIdx < startIdx) {
    return { startIdx, endIdx: startIdx - 1, count: 0 };
  }
  return {
    startIdx,
    endIdx,
    count: endIdx - startIdx + 1,
  };
}

/**
 * Computes exact chronological 3-way split index ranges for a given contract duration:
 * - Train (Days 1..45): epoch[i] >= T0 && epoch[i + dur] < T_val_start
 * - Val (Days 46..70): epoch[i] >= T_val_start && epoch[i + dur] < T_test_start
 * - Holdout (Days 71..90): epoch[i] >= T_test_start && i + dur < ticks
 */
export function computeSplitRanges(
  epochs: Uint32Array,
  startEpoch: number,
  dur: 1 | 5
): MarketSplitRanges {
  const ticks = epochs.length;
  const trainStartEpoch = startEpoch;
  const valStartEpoch = startEpoch + TRAIN_DAYS * SECONDS_PER_DAY;
  const testStartEpoch = startEpoch + (TRAIN_DAYS + VAL_DAYS) * SECONDS_PER_DAY;

  const trainStartIdx = lowerBoundEpoch(epochs, trainStartEpoch);
  const valBoundaryIdx = lowerBoundEpoch(epochs, valStartEpoch);
  const testBoundaryIdx = lowerBoundEpoch(epochs, testStartEpoch);

  const maxEntryIdx = ticks - 1 - dur;

  const trainEndIdx = Math.min(maxEntryIdx, valBoundaryIdx - 1 - dur);
  const valStartIdx = valBoundaryIdx;
  const valEndIdx = Math.min(maxEntryIdx, testBoundaryIdx - 1 - dur);
  const testStartIdx = testBoundaryIdx;
  const testEndIdx = maxEntryIdx;

  return {
    durationTicks: dur,
    trainStartEpoch,
    valStartEpoch,
    testStartEpoch,
    train: makeSplitRange(trainStartIdx, trainEndIdx),
    val: makeSplitRange(valStartIdx, valEndIdx),
    test: makeSplitRange(testStartIdx, testEndIdx),
  };
}

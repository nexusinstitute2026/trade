import fs from "fs";
import os from "os";
import path from "path";
import { Worker, isMainThread, parentPort } from "worker_threads";
import {
  buildDeterministicRuleId,
  type OverUnderContractName,
} from "@profithub/shared";
import {
  DEFAULT_DATA_90DAY_DIR,
  listAvailableMarkets,
  loadMarketDataset,
} from "../research/datasetLoader";
import {
  evaluateFrozenHoldoutRule,
  searchMarketTrainAndVal,
  selectFrozenHoldoutShortlist,
  type FrozenCandidateRef,
  type HoldoutEvaluationResult,
  type MarketSearchResult,
  type TrainValCandidate,
} from "../research/bitsetSearch";
import {
  benjaminiHochberg,
  bonferroni,
  type SplitStats,
} from "../research/stats";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const DEFAULT_OUT_PATH = path.resolve(
  REPO_ROOT,
  "docs/90day_backtest_results.json"
);

export interface ShortlistGateStatus {
  passed: boolean;
  meetsOneTradePerDay: boolean;
  failureReasons: string[];
}

export interface ShortlistMultipleTesting {
  k: number;
  totalMSearch: number;
  pBonfHoldoutBase: number;
  pBonfHoldoutBe: number;
  pBonfGlobalBase: number;
  pBonfGlobalBe: number;
  qBhBase: number;
  qBhBe: number;
}

export interface ShortlistResultRow {
  rankHoldout: number;
  rankVal: number;
  ruleId: string;
  market: string;
  contract: OverUnderContractName;
  durationTicks: 1 | 5;
  ruleText: string;
  clauseCount: number;
  requiredTicks: number;
  stage: number;
  parsedValid: boolean;
  parseErrors: string[];
  train: SplitStats;
  trainEveryTick: SplitStats;
  val: SplitStats;
  valEveryTick: SplitStats;
  trainPlusVal: SplitStats;
  holdout: SplitStats;
  holdoutEveryTick: SplitStats;
  multipleTesting: ShortlistMultipleTesting;
  parity: {
    checkedTicks: number;
    triggerTicksChecked: number;
    nonTriggerTicksChecked: number;
    mismatches: number;
    errorSamples: string[];
  };
  gate: ShortlistGateStatus;
}

export interface PerMarketBestEntry {
  market: string;
  ticks: number;
  mSearch: number;
  mVal: number;
  phase1DurationMs: number;
  shortlistCount: number;
  bestHoldout: ShortlistResultRow | null;
  bestValidation: {
    contract: OverUnderContractName;
    durationTicks: 1 | 5;
    ruleText: string;
    stage: number;
    train: SplitStats;
    val: SplitStats;
  } | null;
}

export interface CollisionRecord {
  ruleId: string;
  market: string;
  contract: OverUnderContractName;
  ruleText: string;
  keptDurationTicks: 1 | 5;
  droppedDurationTicks: 1 | 5;
  keptPnlUsd: number;
  droppedPnlUsd: number;
}

export interface BacktestDiscoveryReportJson {
  metadata: {
    timestamp: string;
    dataDir: string;
    marketsSearched: string[];
    marketCount: number;
    totalTicks: number;
    totalMSearch: number;
    totalMVal: number;
    shortlistCount: number;
    maxShortlist: number;
    minValTrades: number;
    rawSurvivorCount: number;
    survivorCount: number;
    collisionCount: number;
    collisionsResolved: CollisionRecord[];
    parityTotalChecked: number;
    parityTotalTriggerTicksChecked: number;
    parityTotalNonTriggerTicksChecked: number;
    parityTotalMismatches: number;
    workersUsed: number;
    phase1ElapsedMs: number;
    phase2ElapsedMs: number;
    elapsedMs: number;
    splitDays: {
      train: number;
      val: number;
      holdout: number;
      total: number;
    };
    gateCriteria: {
      minHoldoutTrades: number;
      targetOneTradePerDayTrades: number;
      alphaBonfHoldout: number;
      requirePositivePnl: boolean;
      requireWinPctAboveBreakEven: boolean;
      requireZeroParityMismatches: boolean;
    };
  };
  shortlistResults: ShortlistResultRow[];
  survivors: ShortlistResultRow[];
  perMarketBest: PerMarketBestEntry[];
}

type WorkerRequest =
  | {
      type: "phase1";
      requestId: number;
      market: string;
      dataDir: string;
    }
  | {
      type: "phase2";
      requestId: number;
      market: string;
      dataDir: string;
      candidates: FrozenCandidateRef[];
    };

type WorkerResponse =
  | {
      type: "phase1Result";
      requestId: number;
      result: MarketSearchResult;
    }
  | {
      type: "phase2Result";
      requestId: number;
      market: string;
      results: HoldoutEvaluationResult[];
    }
  | {
      type: "error";
      requestId: number;
      error: string;
    };

// ---------------- Worker Thread Entrypoint ----------------
if (!isMainThread && parentPort) {
  const port = parentPort;
  port.on("message", (msg: WorkerRequest) => {
    try {
      if (msg.type === "phase1") {
        // Phase 1 STRICTLY loads and searches Days 1-45 Train & Days 46-70 Val ONLY.
        // Never calls evaluateFrozenHoldoutRule or touches Days 71-90.
        const dataset = loadMarketDataset(msg.market, msg.dataDir);
        const result = searchMarketTrainAndVal(dataset);
        port.postMessage({
          type: "phase1Result",
          requestId: msg.requestId,
          result,
        } satisfies WorkerResponse);
      } else if (msg.type === "phase2") {
        const dataset = loadMarketDataset(msg.market, msg.dataDir);
        const results = msg.candidates.map((cand) =>
          evaluateFrozenHoldoutRule(dataset, cand)
        );
        port.postMessage({
          type: "phase2Result",
          requestId: msg.requestId,
          market: msg.market,
          results,
        } satisfies WorkerResponse);
      }
    } catch (err) {
      port.postMessage({
        type: "error",
        requestId: msg.requestId,
        error: err instanceof Error ? err.stack || err.message : String(err),
      } satisfies WorkerResponse);
    }
  });
}

// ---------------- Main Thread CLI & Orchestration ----------------

interface CliOptions {
  marketsFilter?: string[];
  workers?: number;
  outPath: string;
  maxShortlist: number;
  minValTrades: number;
  dataDir: string;
}

function parseCliArgs(argv: string[]): CliOptions {
  let marketsFilter: string[] | undefined;
  let workers: number | undefined;
  let outPath = DEFAULT_OUT_PATH;
  let maxShortlist = 100;
  let minValTrades = 15;
  let dataDir = DEFAULT_DATA_90DAY_DIR;

  const readFlagValue = (arg: string, idx: number): [string, number] => {
    const eqIdx = arg.indexOf("=");
    if (eqIdx >= 0) {
      return [arg.slice(eqIdx + 1), idx];
    }
    if (idx + 1 < argv.length) {
      return [argv[idx + 1], idx + 1];
    }
    throw new Error(`Missing value for flag ${arg}`);
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node dist/scripts/search90DayRules.js [options]
Options:
  --markets=SYM1,SYM2      Comma-separated subset of markets (default: all 19 in data-90day/)
  --workers=N              Worker thread count (default: min(4, max(1, cpus - 2)))
  --out=PATH               Output JSON path (default: docs/90day_backtest_results.json)
  --max-shortlist=N        Frozen Holdout shortlist cap K (default: 100)
  --min-val-trades=N       Minimum non-overlapping Validation trades (default: 15)
  --data-dir=PATH          Dataset directory (default: data-90day/)
`);
      process.exit(0);
    } else if (arg === "--markets" || arg.startsWith("--markets=")) {
      const [val, nextIdx] = readFlagValue(arg, i);
      i = nextIdx;
      const list = val
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => s.length > 0);
      if (list.length > 0) marketsFilter = list;
    } else if (arg === "--workers" || arg.startsWith("--workers=")) {
      const [val, nextIdx] = readFlagValue(arg, i);
      i = nextIdx;
      const parsed = Number.parseInt(val, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --workers value: "${val}"`);
      }
      workers = parsed;
    } else if (arg === "--out" || arg.startsWith("--out=")) {
      const [val, nextIdx] = readFlagValue(arg, i);
      i = nextIdx;
      if (!val.trim()) throw new Error("Empty --out path");
      outPath = path.resolve(process.cwd(), val.trim());
    } else if (arg === "--max-shortlist" || arg.startsWith("--max-shortlist=")) {
      const [val, nextIdx] = readFlagValue(arg, i);
      i = nextIdx;
      const parsed = Number.parseInt(val, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --max-shortlist value: "${val}"`);
      }
      maxShortlist = parsed;
    } else if (arg === "--min-val-trades" || arg.startsWith("--min-val-trades=")) {
      const [val, nextIdx] = readFlagValue(arg, i);
      i = nextIdx;
      const parsed = Number.parseInt(val, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --min-val-trades value: "${val}"`);
      }
      minValTrades = parsed;
    } else if (arg === "--data-dir" || arg.startsWith("--data-dir=")) {
      const [val, nextIdx] = readFlagValue(arg, i);
      i = nextIdx;
      if (!val.trim()) throw new Error("Empty --data-dir path");
      dataDir = path.resolve(process.cwd(), val.trim());
    } else {
      throw new Error(`Unknown CLI argument: "${arg}". Run with --help.`);
    }
  }

  return {
    marketsFilter,
    workers,
    outPath,
    maxShortlist,
    minValTrades,
    dataDir,
  };
}

class WorkerPool {
  private readonly workers: Worker[] = [];
  private nextRequestId = 1;

  constructor(private readonly size: number) {
    for (let i = 0; i < size; i++) {
      this.workers.push(new Worker(__filename));
    }
  }

  async runJobs<TJob, TRes>(
    jobs: readonly TJob[],
    buildRequest: (job: TJob, requestId: number) => WorkerRequest,
    extractResult: (
      msg: WorkerResponse,
      job: TJob
    ) => TRes,
    onDone?: (res: TRes, completed: number, total: number) => void
  ): Promise<TRes[]> {
    if (jobs.length === 0) return [];
    const results = new Array<TRes>(jobs.length);
    let nextJobIdx = 0;
    let completed = 0;

    const runWorkerLoop = (worker: Worker): Promise<void> =>
      new Promise((resolve, reject) => {
        let activeJobIdx = -1;
        let activeReqId = -1;

        const cleanup = () => {
          worker.off("message", onMessage);
          worker.off("error", onError);
          worker.off("exit", onExit);
        };

        const dispatchNext = () => {
          if (nextJobIdx >= jobs.length) {
            cleanup();
            resolve();
            return;
          }
          activeJobIdx = nextJobIdx++;
          activeReqId = this.nextRequestId++;
          worker.postMessage(buildRequest(jobs[activeJobIdx], activeReqId));
        };

        const onMessage = (msg: WorkerResponse) => {
          if (msg.requestId !== activeReqId) return;
          if (msg.type === "error") {
            cleanup();
            reject(new Error(`Worker error: ${msg.error}`));
            return;
          }
          try {
            const res = extractResult(msg, jobs[activeJobIdx]);
            results[activeJobIdx] = res;
            completed++;
            if (onDone) onDone(res, completed, jobs.length);
            dispatchNext();
          } catch (err) {
            cleanup();
            reject(err);
          }
        };

        const onError = (err: Error) => {
          cleanup();
          reject(err);
        };

        const onExit = (code: number) => {
          if (nextJobIdx <= jobs.length && completed < jobs.length) {
            cleanup();
            reject(
              new Error(`Worker exited unexpectedly with code ${code}`)
            );
          }
        };

        worker.on("message", onMessage);
        worker.on("error", onError);
        worker.on("exit", onExit);
        dispatchNext();
      });

    const activeWorkerCount = Math.min(this.size, jobs.length);
    await Promise.all(
      this.workers.slice(0, activeWorkerCount).map((w) => runWorkerLoop(w))
    );
    return results;
  }

  async destroy(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.terminate()));
  }
}

function candidateJoinKey(c: {
  market: string;
  contract: OverUnderContractName;
  durationTicks: 1 | 5;
  ruleText: string;
}): string {
  return `${c.market}__${c.contract}__${c.durationTicks}__${c.ruleText}`;
}

function compareHoldoutRows(a: ShortlistResultRow, b: ShortlistResultRow): number {
  if (b.holdout.zBe !== a.holdout.zBe) return b.holdout.zBe - a.holdout.zBe;
  if (b.holdout.pnlUsd !== a.holdout.pnlUsd) {
    return b.holdout.pnlUsd - a.holdout.pnlUsd;
  }
  if (b.holdout.trades !== a.holdout.trades) {
    return b.holdout.trades - a.holdout.trades;
  }
  if (a.market !== b.market) return a.market < b.market ? -1 : 1;
  if (a.contract !== b.contract) return a.contract < b.contract ? -1 : 1;
  if (a.durationTicks !== b.durationTicks) {
    return a.durationTicks - b.durationTicks;
  }
  return a.ruleText < b.ruleText ? -1 : a.ruleText > b.ruleText ? 1 : 0;
}

function compareValidationCandidates(
  a: TrainValCandidate,
  b: TrainValCandidate
): number {
  if (b.valNonOverlapping.zBe !== a.valNonOverlapping.zBe) {
    return b.valNonOverlapping.zBe - a.valNonOverlapping.zBe;
  }
  if (b.valNonOverlapping.trades !== a.valNonOverlapping.trades) {
    return b.valNonOverlapping.trades - a.valNonOverlapping.trades;
  }
  return a.ruleText < b.ruleText ? -1 : a.ruleText > b.ruleText ? 1 : 0;
}

function readMarketTickCountForOrdering(
  dataDir: string,
  symbol: string
): number {
  try {
    const metaPath = path.join(dataDir, symbol, "meta.json");
    const raw = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
      ticks?: number;
    };
    return typeof raw.ticks === "number" ? raw.ticks : 0;
  } catch {
    return 0;
  }
}

async function main(): Promise<void> {
  const t0 = Date.now();
  const opts = parseCliArgs(process.argv.slice(2));
  const markets = listAvailableMarkets(opts.dataDir, opts.marketsFilter);

  if (markets.length === 0) {
    throw new Error(`No markets found in ${opts.dataDir}`);
  }

  const defaultWorkers = Math.min(4, Math.max(1, os.cpus().length - 2));
  const workersUsed = Math.min(
    markets.length,
    opts.workers ?? defaultWorkers
  );

  // Schedule heavier (1s, ~7.77M tick) markets first to balance multi-worker completion
  const scheduledMarkets = [...markets].sort((a, b) => {
    const ta = readMarketTickCountForOrdering(opts.dataDir, a);
    const tb = readMarketTickCountForOrdering(opts.dataDir, b);
    if (tb !== ta) return tb - ta;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  console.log(
    `[90d Search] Markets (${markets.length}): ${markets.join(", ")} | Workers: ${workersUsed} | maxShortlist=${opts.maxShortlist}, minValTrades=${opts.minValTrades}`
  );
  console.log(
    `[90d Search] Phase 1 (Days 1-45 Train + Days 46-70 Val ONLY — Days 71-90 untouched)...`
  );

  const pool = new WorkerPool(workersUsed);

  try {
    const tPhase1Start = Date.now();
    const phase1Results = await pool.runJobs(
      scheduledMarkets,
      (market, requestId) => ({
        type: "phase1",
        requestId,
        market,
        dataDir: opts.dataDir,
      }),
      (msg) => {
        if (msg.type !== "phase1Result") {
          throw new Error(`Unexpected Phase 1 worker message: ${msg.type}`);
        }
        return msg.result;
      },
      (res, completed, total) => {
        console.log(
          `[Phase 1 ${completed}/${total}] ${res.market}: ${res.ticks.toLocaleString()} ticks, M_search=${res.mSearch.toLocaleString()}, M_val=${res.mVal}, valCandidates=${res.valCandidates.length} (${(res.durationMs / 1000).toFixed(2)}s)`
        );
      }
    );
    const phase1ElapsedMs = Date.now() - tPhase1Start;

    // Preserve canonical market order for reporting
    const phase1ByMarket = new Map<string, MarketSearchResult>();
    let totalTicks = 0;
    let totalMSearch = 0;
    let totalMVal = 0;
    const allValCandidates: TrainValCandidate[] = [];

    for (const r of phase1Results) {
      phase1ByMarket.set(r.market, r);
      totalTicks += r.ticks;
      totalMSearch += r.mSearch;
      totalMVal += r.mVal;
      allValCandidates.push(...r.valCandidates);
    }

    // Freeze shortlist K strictly from Validation before Days 71-90 are ever touched
    const frozenShortlist = selectFrozenHoldoutShortlist(allValCandidates, {
      maxShortlist: opts.maxShortlist,
      minValTrades: opts.minValTrades,
    });
    const kCount = frozenShortlist.length;

    console.log(
      `[90d Search] Phase 1 complete in ${(phase1ElapsedMs / 1000).toFixed(2)}s | totalMSearch=${totalMSearch.toLocaleString()} | totalMVal=${totalMVal.toLocaleString()} | Frozen shortlist K=${kCount}`
    );

    // Group frozen shortlist by market so each market dataset is loaded at most once in Phase 2
    const valMetaByKey = new Map<
      string,
      { cand: TrainValCandidate; rankVal: number }
    >();
    const phase2JobsMap = new Map<string, FrozenCandidateRef[]>();
    for (let idx = 0; idx < frozenShortlist.length; idx++) {
      const cand = frozenShortlist[idx];
      valMetaByKey.set(candidateJoinKey(cand), { cand, rankVal: idx + 1 });
      let list = phase2JobsMap.get(cand.market);
      if (!list) {
        list = [];
        phase2JobsMap.set(cand.market, list);
      }
      list.push({
        market: cand.market,
        contract: cand.contract,
        durationTicks: cand.durationTicks,
        ruleText: cand.ruleText,
      });
    }

    const phase2Jobs = Array.from(phase2JobsMap.entries()).map(
      ([market, candidates]) => ({ market, candidates })
    );

    console.log(
      `[90d Search] Phase 2 (Single-pass unseen Days 71-90 Holdout + Days 1-70 combined + RuleAnalyzer parity across ${phase2Jobs.length} markets)...`
    );

    const tPhase2Start = Date.now();
    const phase2Batches = await pool.runJobs(
      phase2Jobs,
      (job, requestId) => ({
        type: "phase2",
        requestId,
        market: job.market,
        dataDir: opts.dataDir,
        candidates: job.candidates,
      }),
      (msg) => {
        if (msg.type !== "phase2Result") {
          throw new Error(`Unexpected Phase 2 worker message: ${msg.type}`);
        }
        return msg.results;
      },
      (results, completed, total) => {
        const mkt = results[0]?.market ?? "?";
        const mismatches = results.reduce(
          (acc, r) => acc + r.parityMismatches,
          0
        );
        console.log(
          `[Phase 2 ${completed}/${total}] ${mkt}: evaluated ${results.length} frozen rule(s), parityMismatches=${mismatches}`
        );
      }
    );
    const phase2ElapsedMs = Date.now() - tPhase2Start;

    const holdoutEvals: HoldoutEvaluationResult[] = [];
    for (const batch of phase2Batches) {
      holdoutEvals.push(...batch);
    }

    // Multiple-testing adjustments across all K Holdout evaluations
    const qBhBaseArr = benjaminiHochberg(
      holdoutEvals.map((e) => e.holdoutNonOverlapping.pOneBase)
    );
    const qBhBeArr = benjaminiHochberg(
      holdoutEvals.map((e) => e.holdoutNonOverlapping.pOneBe)
    );

    let parityTotalChecked = 0;
    let parityTotalTriggerTicksChecked = 0;
    let parityTotalNonTriggerTicksChecked = 0;
    let parityTotalMismatches = 0;

    const shortlistResults: ShortlistResultRow[] = holdoutEvals.map((ev, i) => {
      const valInfo = valMetaByKey.get(candidateJoinKey(ev));
      if (!valInfo) {
        throw new Error(
          `Missing Phase 1 metadata for Holdout candidate ${candidateJoinKey(ev)}`
        );
      }

      parityTotalChecked += ev.parityCheckedTicks;
      parityTotalTriggerTicksChecked += ev.parityTriggerTicksChecked;
      parityTotalNonTriggerTicksChecked += ev.parityNonTriggerTicksChecked;
      parityTotalMismatches += ev.parityMismatches;

      const pOneBase = ev.holdoutNonOverlapping.pOneBase;
      const pOneBe = ev.holdoutNonOverlapping.pOneBe;
      const pBonfHoldoutBase = bonferroni(pOneBase, kCount);
      const pBonfHoldoutBe = bonferroni(pOneBe, kCount);
      const pBonfGlobalBase = bonferroni(pOneBase, totalMSearch);
      const pBonfGlobalBe = bonferroni(pOneBe, totalMSearch);
      const qBhBase = qBhBaseArr[i] ?? 1;
      const qBhBe = qBhBeArr[i] ?? 1;

      const failureReasons: string[] = [];
      if (!ev.parsed.valid) {
        failureReasons.push(
          `parseTradingRule invalid: ${ev.parsed.parseErrors.join("; ")}`
        );
      }
      if (ev.parityMismatches !== 0 || ev.parityCheckedTicks <= 0) {
        failureReasons.push(
          `Parity check failed (mismatches=${ev.parityMismatches}, checked=${ev.parityCheckedTicks})`
        );
      }
      if (ev.holdoutNonOverlapping.trades < 15) {
        failureReasons.push(
          `holdout.trades=${ev.holdoutNonOverlapping.trades} < 15`
        );
      }
      if (
        !(
          ev.holdoutNonOverlapping.winPct >
            ev.holdoutNonOverlapping.pBe * 100 &&
          ev.holdoutNonOverlapping.pnlUsd > 0
        )
      ) {
        failureReasons.push(
          `Below break-even (winPct=${ev.holdoutNonOverlapping.winPct.toFixed(2)}% vs pBe=${(ev.holdoutNonOverlapping.pBe * 100).toFixed(2)}%, pnl=$${ev.holdoutNonOverlapping.pnlUsd.toFixed(2)})`
        );
      }
      if (pBonfHoldoutBase >= 0.05) {
        failureReasons.push(
          `pBonfHoldoutBase=${pBonfHoldoutBase.toFixed(4)} >= 0.05`
        );
      }
      if (pBonfHoldoutBe >= 0.05) {
        failureReasons.push(
          `pBonfHoldoutBe=${pBonfHoldoutBe.toFixed(4)} >= 0.05`
        );
      }

      return {
        rankHoldout: 0,
        rankVal: valInfo.rankVal,
        ruleId:
          ev.parsed.id ||
          buildDeterministicRuleId(ev.market, ev.contract, ev.ruleText),
        market: ev.market,
        contract: ev.contract,
        durationTicks: ev.durationTicks,
        ruleText: ev.ruleText,
        clauseCount: valInfo.cand.clauseCount,
        requiredTicks: valInfo.cand.requiredTicks,
        stage: valInfo.cand.stage,
        parsedValid: ev.parsed.valid,
        parseErrors: ev.parsed.parseErrors,
        train: valInfo.cand.trainNonOverlapping,
        trainEveryTick: valInfo.cand.trainEveryTick,
        val: valInfo.cand.valNonOverlapping,
        valEveryTick: valInfo.cand.valEveryTick,
        trainPlusVal: ev.trainPlusValNonOverlapping,
        holdout: ev.holdoutNonOverlapping,
        holdoutEveryTick: ev.holdoutEveryTick,
        multipleTesting: {
          k: kCount,
          totalMSearch,
          pBonfHoldoutBase,
          pBonfHoldoutBe,
          pBonfGlobalBase,
          pBonfGlobalBe,
          qBhBase,
          qBhBe,
        },
        parity: {
          checkedTicks: ev.parityCheckedTicks,
          triggerTicksChecked: ev.parityTriggerTicksChecked,
          nonTriggerTicksChecked: ev.parityNonTriggerTicksChecked,
          mismatches: ev.parityMismatches,
          errorSamples: ev.parityErrorSamples,
        },
        gate: {
          passed: failureReasons.length === 0,
          meetsOneTradePerDay: ev.holdoutNonOverlapping.trades >= 20,
          failureReasons,
        },
      };
    });

    shortlistResults.sort(compareHoldoutRows);
    for (let i = 0; i < shortlistResults.length; i++) {
      shortlistResults[i].rankHoldout = i + 1;
    }

    // Resolve 1t/5t rule.id collisions among survivors per SPEC.md §9
    const rawSurvivors = shortlistResults.filter((r) => r.gate.passed);
    const survivorById = new Map<string, ShortlistResultRow>();
    const collisionsResolved: CollisionRecord[] = [];

    for (const cand of rawSurvivors) {
      const existing = survivorById.get(cand.ruleId);
      if (!existing) {
        survivorById.set(cand.ruleId, cand);
        continue;
      }
      const candWinsCollision =
        cand.holdout.pnlUsd !== existing.holdout.pnlUsd
          ? cand.holdout.pnlUsd > existing.holdout.pnlUsd
          : cand.holdout.zBe !== existing.holdout.zBe
            ? cand.holdout.zBe > existing.holdout.zBe
            : cand.durationTicks < existing.durationTicks;

      if (candWinsCollision) {
        collisionsResolved.push({
          ruleId: cand.ruleId,
          market: cand.market,
          contract: cand.contract,
          ruleText: cand.ruleText,
          keptDurationTicks: cand.durationTicks,
          droppedDurationTicks: existing.durationTicks,
          keptPnlUsd: cand.holdout.pnlUsd,
          droppedPnlUsd: existing.holdout.pnlUsd,
        });
        survivorById.set(cand.ruleId, cand);
      } else {
        collisionsResolved.push({
          ruleId: existing.ruleId,
          market: existing.market,
          contract: existing.contract,
          ruleText: existing.ruleText,
          keptDurationTicks: existing.durationTicks,
          droppedDurationTicks: cand.durationTicks,
          keptPnlUsd: existing.holdout.pnlUsd,
          droppedPnlUsd: cand.holdout.pnlUsd,
        });
      }
    }

    const survivors = Array.from(survivorById.values()).sort(
      compareHoldoutRows
    );

    // Build perMarketBest across all searched markets
    const shortlistByMarket = new Map<string, ShortlistResultRow[]>();
    for (const row of shortlistResults) {
      let arr = shortlistByMarket.get(row.market);
      if (!arr) {
        arr = [];
        shortlistByMarket.set(row.market, arr);
      }
      arr.push(row);
    }

    const valByMarket = new Map<string, TrainValCandidate[]>();
    for (const c of allValCandidates) {
      let arr = valByMarket.get(c.market);
      if (!arr) {
        arr = [];
        valByMarket.set(c.market, arr);
      }
      arr.push(c);
    }

    const perMarketBest: PerMarketBestEntry[] = markets.map((market) => {
      const p1 = phase1ByMarket.get(market)!;
      const mShortlist = shortlistByMarket.get(market) ?? [];
      const mValCands = (valByMarket.get(market) ?? []).sort(
        compareValidationCandidates
      );
      const topVal = mValCands[0] ?? null;

      return {
        market,
        ticks: p1.ticks,
        mSearch: p1.mSearch,
        mVal: p1.mVal,
        phase1DurationMs: p1.durationMs,
        shortlistCount: mShortlist.length,
        bestHoldout: mShortlist[0] ?? null,
        bestValidation: topVal
          ? {
              contract: topVal.contract,
              durationTicks: topVal.durationTicks,
              ruleText: topVal.ruleText,
              stage: topVal.stage,
              train: topVal.trainNonOverlapping,
              val: topVal.valNonOverlapping,
            }
          : null,
      };
    });

    const elapsedMs = Date.now() - t0;
    const output: BacktestDiscoveryReportJson = {
      metadata: {
        timestamp: new Date().toISOString(),
        dataDir: opts.dataDir,
        marketsSearched: markets,
        marketCount: markets.length,
        totalTicks,
        totalMSearch,
        totalMVal,
        shortlistCount: kCount,
        maxShortlist: opts.maxShortlist,
        minValTrades: opts.minValTrades,
        rawSurvivorCount: rawSurvivors.length,
        survivorCount: survivors.length,
        collisionCount: collisionsResolved.length,
        collisionsResolved,
        parityTotalChecked,
        parityTotalTriggerTicksChecked,
        parityTotalNonTriggerTicksChecked,
        parityTotalMismatches,
        workersUsed,
        phase1ElapsedMs,
        phase2ElapsedMs,
        elapsedMs,
        splitDays: {
          train: 45,
          val: 25,
          holdout: 20,
          total: 90,
        },
        gateCriteria: {
          minHoldoutTrades: 15,
          targetOneTradePerDayTrades: 20,
          alphaBonfHoldout: 0.05,
          requirePositivePnl: true,
          requireWinPctAboveBreakEven: true,
          requireZeroParityMismatches: true,
        },
      },
      shortlistResults,
      survivors,
      perMarketBest,
    };

    fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
    fs.writeFileSync(opts.outPath, JSON.stringify(output, null, 2), "utf8");

    console.log(
      `[90d Search] Done in ${(elapsedMs / 1000).toFixed(2)}s | K=${kCount} | Survivors=${survivors.length} | Parity checked=${parityTotalChecked.toLocaleString()} (mismatches=${parityTotalMismatches})`
    );
    if (shortlistResults.length > 0) {
      const top = shortlistResults[0];
      console.log(
        `[90d Search] Top Holdout #1: ${top.market} ${top.contract} [${top.durationTicks}t] "${top.ruleText}" | trades=${top.holdout.trades} (${top.holdout.tradesPerDay.toFixed(2)}/d), win=${top.holdout.winPct.toFixed(2)}% (pBe=${(top.holdout.pBe * 100).toFixed(2)}%), pnl=$${top.holdout.pnlUsd.toFixed(2)}, zBe=${top.holdout.zBe.toFixed(2)}, pBonfHoldoutBe=${top.multipleTesting.pBonfHoldoutBe.toExponential(3)}, passed=${top.gate.passed}`
      );
    }
    console.log(`[90d Search] Wrote JSON report to ${opts.outPath}`);
  } finally {
    await pool.destroy();
  }
}

if (isMainThread) {
  main().catch((err) => {
    console.error(
      "[90d Search] Fatal error:",
      err instanceof Error ? err.stack || err.message : String(err)
    );
    process.exit(1);
  });
}

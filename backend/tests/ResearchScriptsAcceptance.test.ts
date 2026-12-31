import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import {
  buildDeterministicRuleId,
  type OverUnderContractName,
  type SavedTradingRule,
} from "@profithub/shared";
import {
  SECONDS_PER_DAY,
  TRAIN_DAYS,
  VAL_DAYS,
} from "../src/research/datasetLoader";
import { evaluateSplitStats } from "../src/research/stats";
import type {
  BacktestDiscoveryReportJson,
  ShortlistResultRow,
} from "../src/scripts/search90DayRules";

const BACKEND_ROOT = path.resolve(__dirname, "..");
const SEARCH_SCRIPT_JS = path.join(
  BACKEND_ROOT,
  "dist/scripts/search90DayRules.js"
);
const IMPORT_SCRIPT_JS = path.join(
  BACKEND_ROOT,
  "dist/scripts/importValidatedRulesToRtdb.js"
);

function makeShortlistRow(overrides: {
  market?: string;
  contract?: OverUnderContractName;
  durationTicks?: 1 | 5;
  ruleText?: string;
  parsedValid?: boolean;
  parseErrors?: string[];
  parityMismatches?: number;
  parityCheckedTicks?: number;
  holdoutWins?: number;
  holdoutTrades?: number;
  trainPlusValWins?: number;
  trainPlusValTrades?: number;
  k?: number;
}): ShortlistResultRow {
  const market = overrides.market ?? "R_10";
  const contract = overrides.contract ?? "Over3";
  const durationTicks = overrides.durationTicks ?? 1;
  const ruleText = overrides.ruleText ?? "d[-1]=4 & d[-2] even";
  const holdoutTrades = overrides.holdoutTrades ?? 100;
  const holdoutWins = overrides.holdoutWins ?? 65;
  const trainPlusValTrades = overrides.trainPlusValTrades ?? 500;
  const trainPlusValWins = overrides.trainPlusValWins ?? 330;
  const k = overrides.k ?? 1;

  const train = evaluateSplitStats(200, 300, contract, 45);
  const val = evaluateSplitStats(130, 200, contract, 25);
  const trainPlusVal = evaluateSplitStats(
    trainPlusValWins,
    trainPlusValTrades,
    contract,
    70
  );
  const holdout = evaluateSplitStats(holdoutWins, holdoutTrades, contract, 20);

  return {
    rankHoldout: 1,
    rankVal: 1,
    ruleId: buildDeterministicRuleId(market, contract, ruleText),
    market,
    contract,
    durationTicks,
    ruleText,
    clauseCount: 2,
    requiredTicks: 2,
    stage: 2,
    parsedValid: overrides.parsedValid ?? true,
    parseErrors: overrides.parseErrors ?? [],
    train,
    trainEveryTick: train,
    val,
    valEveryTick: val,
    trainPlusVal,
    holdout,
    holdoutEveryTick: holdout,
    multipleTesting: {
      k,
      totalMSearch: 1000,
      pBonfHoldoutBase: Math.min(1, holdout.pOneBase * k),
      pBonfHoldoutBe: Math.min(1, holdout.pOneBe * k),
      pBonfGlobalBase: Math.min(1, holdout.pOneBase * 1000),
      pBonfGlobalBe: Math.min(1, holdout.pOneBe * 1000),
      qBhBase: holdout.pOneBase,
      qBhBe: holdout.pOneBe,
    },
    parity: {
      checkedTicks: overrides.parityCheckedTicks ?? 300,
      triggerTicksChecked: holdoutTrades,
      nonTriggerTicksChecked: 200,
      mismatches: overrides.parityMismatches ?? 0,
      errorSamples: [],
    },
    gate: {
      passed: false,
      meetsOneTradePerDay: holdoutTrades >= 20,
      failureReasons: [],
    },
  };
}

function makeReportFixture(
  rows: ShortlistResultRow[],
  shortlistCount = rows.length
): BacktestDiscoveryReportJson {
  return {
    metadata: {
      timestamp: "2026-12-31T00:00:00.000Z",
      dataDir: "synthetic",
      marketsSearched: Array.from(new Set(rows.map((r) => r.market))),
      marketCount: new Set(rows.map((r) => r.market)).size,
      totalTicks: 10000,
      totalMSearch: 1000,
      totalMVal: 50,
      shortlistCount,
      maxShortlist: 100,
      minValTrades: 15,
      rawSurvivorCount: 0,
      survivorCount: 0,
      collisionCount: 0,
      collisionsResolved: [],
      parityTotalChecked: rows.reduce(
        (acc, r) => acc + r.parity.checkedTicks,
        0
      ),
      parityTotalTriggerTicksChecked: 0,
      parityTotalNonTriggerTicksChecked: 0,
      parityTotalMismatches: rows.reduce(
        (acc, r) => acc + r.parity.mismatches,
        0
      ),
      workersUsed: 1,
      phase1ElapsedMs: 10,
      phase2ElapsedMs: 10,
      elapsedMs: 20,
      splitDays: { train: 45, val: 25, holdout: 20, total: 90 },
      gateCriteria: {
        minHoldoutTrades: 15,
        targetOneTradePerDayTrades: 20,
        alphaBonfHoldout: 0.05,
        requirePositivePnl: true,
        requireWinPctAboveBreakEven: true,
        requireZeroParityMismatches: true,
      },
    },
    shortlistResults: rows,
    survivors: [],
    perMarketBest: [],
  };
}

function extractDryRunPreviewPayload(
  stdout: string
): Record<string, SavedTradingRule> {
  const marker = "0 RTDB writes performed):";
  const idx = stdout.indexOf(marker);
  if (idx < 0) {
    throw new Error(`DRY-RUN preview JSON marker not found in stdout:\n${stdout}`);
  }
  const after = stdout.slice(idx + marker.length).trim();
  return JSON.parse(after) as Record<string, SavedTradingRule>;
}

describe("Milestone M2 Black-Box Acceptance: search90DayRules & importValidatedRulesToRtdb", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "profithub-m2-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("compiled M2 script artifacts exist", () => {
    expect(fs.existsSync(SEARCH_SCRIPT_JS)).toBe(true);
    expect(fs.existsSync(IMPORT_SCRIPT_JS)).toBe(true);
  });

  describe("1. importValidatedRulesToRtdb.ts strict Holdout gate & RTDB payload mapping", () => {
    test("rejects every failing Holdout gate condition and performs 0 RTDB writes in both --dry-run and live mode", async () => {
      const rejectedRows: ShortlistResultRow[] = [
        // 1) parityMismatches > 0
        makeShortlistRow({
          ruleText: "d[-1]=0",
          holdoutTrades: 500,
          holdoutWins: 400,
          parityMismatches: 1,
          k: 7,
        }),
        // 2) invalid rule syntax (parsedValid === false)
        makeShortlistRow({
          ruleText: "not_a_valid_clause",
          parsedValid: false,
          holdoutTrades: 500,
          holdoutWins: 400,
          k: 7,
        }),
        // 3) holdout.trades < 15 (even with 100% win rate)
        makeShortlistRow({
          ruleText: "d[-1]=1",
          holdoutTrades: 14,
          holdoutWins: 14,
          k: 7,
        }),
        // 4) holdout.winPct <= pBe * 100 & holdout.pnlUsd <= 0 (Over3 pBe=61.0128%, 610/1000=61.00%, pnl=-$0.21)
        makeShortlistRow({
          ruleText: "d[-1]=2",
          contract: "Over3",
          holdoutTrades: 1000,
          holdoutWins: 610,
          k: 7,
        }),
        // 5) pBonfHoldoutBase >= 0.05 (65/100 Over3 -> win 65% > pBe, pnl > 0, but pOneBase~0.179 * 7 = 1.0 >= 0.05)
        makeShortlistRow({
          ruleText: "d[-1]=3",
          contract: "Over3",
          holdoutTrades: 100,
          holdoutWins: 65,
          k: 7,
        }),
        // 6) pBonfHoldoutBase < 0.05 BUT pBonfHoldoutBe >= 0.05
        // Over3: N=2000, W=1255 (62.75%) -> pOneBase~0.0060 (x7=0.042 < 0.05), pOneBe~0.056 (x7=0.39 >= 0.05)
        makeShortlistRow({
          ruleText: "d[-1]=4",
          contract: "Over3",
          holdoutTrades: 2000,
          holdoutWins: 1255,
          k: 7,
        }),
        // 7) parityCheckedTicks <= 0
        makeShortlistRow({
          ruleText: "d[-1]=5",
          holdoutTrades: 500,
          holdoutWins: 400,
          parityMismatches: 0,
          parityCheckedTicks: 0,
          k: 7,
        }),
      ];

      const fixturePath = path.join(tmpDir, "all_rejected.json");
      fs.writeFileSync(
        fixturePath,
        JSON.stringify(makeReportFixture(rejectedRows, rejectedRows.length)),
        "utf8"
      );

      // Dry-run check
      const dryStdout = execFileSync(
        process.execPath,
        [IMPORT_SCRIPT_JS, `--input=${fixturePath}`, "--dry-run"],
        { encoding: "utf8" }
      );
      expect(dryStdout).toContain("0 candidate(s) passed");
      expect(dryStdout).toContain("Performing 0 writes to /ou_rules");

      // Live-mode check against local mock HTTP server: MUST make 0 HTTP requests
      const receivedRequests: Array<{ method?: string; url?: string }> = [];
      const server = http.createServer((req, res) => {
        receivedRequests.push({ method: req.method, url: req.url });
        res.statusCode = 500;
        res.end("Should not be called when 0 candidates survive");
      });

      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", () => resolve())
      );
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        throw new Error("Failed to bind mock HTTP server");
      }
      const mockRtdbUrl = `http://127.0.0.1:${addr.port}`;

      try {
        const liveRes = await execFileAsync(
          process.execPath,
          [IMPORT_SCRIPT_JS, `--input=${fixturePath}`],
          {
            encoding: "utf8",
            env: {
              ...process.env,
              NEXT_PUBLIC_FIREBASE_DATABASE_URL: mockRtdbUrl,
            },
          }
        );
        expect(liveRes.stdout).toContain("Performing 0 writes to /ou_rules");
        expect(receivedRequests).toHaveLength(0);
      } finally {
        server.closeAllConnections?.();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    test("maps passing 1t & 5t survivors to SavedTradingRule schema, preserves active flags on PATCH, and resolves 1t/5t collisions", async () => {
      // Survivor 1: 1t only
      const survivor1t = makeShortlistRow({
        market: "R_10",
        contract: "Over3",
        durationTicks: 1,
        ruleText: "d[-1]=4 & d[-2] even",
        holdoutTrades: 400,
        holdoutWins: 310, // 77.5% >> pBe 61.01%, pBonf << 0.05
        trainPlusValTrades: 1400,
        trainPlusValWins: 980,
        k: 4,
      });

      // Collision pair: same (market, contract, ruleText) in 1t and 5t -> 5t has higher Holdout P&L ($143.90 vs $94.90)
      const collision1t = makeShortlistRow({
        market: "1HZ10V",
        contract: "Over2",
        durationTicks: 1,
        ruleText: "0s in 100t low & d[-3]=7",
        holdoutTrades: 300,
        holdoutWins: 280, // pnl = 280*0.408 - 20 = 94.24
        trainPlusValTrades: 1000,
        trainPlusValWins: 800,
        k: 4,
      });
      const collision5t = makeShortlistRow({
        market: "1HZ10V",
        contract: "Over2",
        durationTicks: 5,
        ruleText: "0s in 100t low & d[-3]=7",
        holdoutTrades: 350,
        holdoutWins: 330, // pnl = 330*0.408 - 20 = 114.64 > 94.24
        trainPlusValTrades: 1100,
        trainPlusValWins: 880,
        k: 4,
      });

      // Tie-break collision pair: equal Holdout trades & wins -> equal P&L & zBe -> 1t must win over 5t
      const tie1t = makeShortlistRow({
        market: "JD10",
        contract: "Under7",
        durationTicks: 1,
        ruleText: "(d0+d1)%10=2",
        holdoutTrades: 300,
        holdoutWins: 280,
        k: 4,
      });
      const tie5t = makeShortlistRow({
        market: "JD10",
        contract: "Under7",
        durationTicks: 5,
        ruleText: "(d0+d1)%10=2",
        holdoutTrades: 300,
        holdoutWins: 280,
        k: 4,
      });

      const fixturePath = path.join(tmpDir, "passing_and_collisions.json");
      fs.writeFileSync(
        fixturePath,
        JSON.stringify(
          makeReportFixture(
            [survivor1t, collision1t, collision5t, tie5t, tie1t],
            5
          )
        ),
        "utf8"
      );

      // 1) --dry-run verification of payload & collision winners
      const dryStdout = execFileSync(
        process.execPath,
        [IMPORT_SCRIPT_JS, `--input=${fixturePath}`, "--dry-run"],
        { encoding: "utf8" }
      );
      expect(dryStdout).toContain("Resolved 1t/5t ruleId collision");

      const preview = extractDryRunPreviewPayload(dryStdout);
      expect(Object.keys(preview).sort()).toEqual(
        [survivor1t.ruleId, collision5t.ruleId, tie1t.ruleId].sort()
      );

      // Check 1t survivor mapping
      const saved1t = preview[survivor1t.ruleId];
      expect(saved1t.source).toBe("ai_auto_trained");
      expect(saved1t.active).toBe(false);
      expect(saved1t.metrics.days1to60Trades).toBe(1400);
      expect(saved1t.metrics.days1to60WinPct).toBe(70);
      expect(saved1t.metrics.days61to90Trades).toBe(400);
      expect(saved1t.metrics.days61to90WinPct).toBe(77.5);
      expect(saved1t.metrics.days61to90PnlUsd).toBe(
        Number(survivor1t.holdout.pnlUsd.toFixed(2))
      );
      expect(saved1t.analysis.summaryEn.startsWith("[1t] ")).toBe(true);
      expect(saved1t.analysis.summarySi.startsWith("[1t] ")).toBe(true);
      expect(saved1t.analysis.riskWarningsEn[0] ?? "").not.toContain(
        "durationTicks=5"
      );

      // Check 5t collision winner mapping & 5t risk warning
      const saved5t = preview[collision5t.ruleId];
      expect(saved5t.metrics.days61to90Trades).toBe(350);
      expect(saved5t.metrics.days61to90PnlUsd).toBe(
        Number(collision5t.holdout.pnlUsd.toFixed(2))
      );
      expect(saved5t.analysis.summaryEn.startsWith("[5t] ")).toBe(true);
      expect(saved5t.analysis.summarySi.startsWith("[5t] ")).toBe(true);
      expect(saved5t.analysis.riskWarningsEn[0]).toBe(
        "Validated for 5-tick duration (durationTicks=5); Custom · AI Rules Trader defaults to 1t — set Duration to 5t before activating."
      );

      // Check tie-break collision winner (1t retained over 5t on equal P&L & zBe)
      const savedTie = preview[tie1t.ruleId];
      expect(savedTie.analysis.summaryEn.startsWith("[1t] ")).toBe(true);

      // 2) Live-mode PATCH + read-back verification against mock HTTP RTDB server
      let patchedBody: Record<string, SavedTradingRule> | null = null;
      const calls: string[] = [];

      const server = http.createServer((req, res) => {
        calls.push(`${req.method} ${req.url}`);
        if (req.method === "GET" && req.url === "/ou_rules.json") {
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              [survivor1t.ruleId]: {
                active: true,
                createdAt: "2026-10-01T00:00:00.000Z",
              },
            })
          );
          return;
        }
        if (req.method === "PATCH" && req.url === "/ou_rules.json") {
          const chunks: Buffer[] = [];
          req.on("data", (c) => chunks.push(c));
          req.on("end", () => {
            patchedBody = JSON.parse(
              Buffer.concat(chunks).toString("utf8")
            ) as Record<string, SavedTradingRule>;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(patchedBody));
          });
          return;
        }
        if (req.method === "GET" && req.url === "/ou_rules.json?shallow=true") {
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              [survivor1t.ruleId]: true,
              [collision5t.ruleId]: true,
              [tie1t.ruleId]: true,
            })
          );
          return;
        }
        res.statusCode = 404;
        res.end("Not found");
      });

      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", () => resolve())
      );
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        throw new Error("Failed to bind mock HTTP server");
      }

      try {
        const liveRes = await execFileAsync(
          process.execPath,
          [IMPORT_SCRIPT_JS, `--input=${fixturePath}`],
          {
            encoding: "utf8",
            env: {
              ...process.env,
              NEXT_PUBLIC_FIREBASE_DATABASE_URL: `http://127.0.0.1:${addr.port}`,
            },
          }
        );
        expect(liveRes.stdout).toContain("Imported 3 validated rule(s)");
        expect(calls).toEqual([
          "GET /ou_rules.json",
          "PATCH /ou_rules.json",
          "GET /ou_rules.json?shallow=true",
        ]);
        expect(patchedBody).not.toBeNull();
        expect(patchedBody![survivor1t.ruleId].active).toBe(true);
        expect(patchedBody![survivor1t.ruleId].createdAt).toBe(
          "2026-10-01T00:00:00.000Z"
        );
        expect(patchedBody![collision5t.ruleId].active).toBe(false);
        expect(patchedBody![tie1t.ruleId].active).toBe(false);
      } finally {
        server.closeAllConnections?.();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });

  describe("2. search90DayRules.ts CLI smoke & 2-phase output schema", () => {
    test("--help prints CLI options and exits 0", () => {
      const stdout = execFileSync(process.execPath, [SEARCH_SCRIPT_JS, "--help"], {
        encoding: "utf8",
      });
      expect(stdout).toContain("--markets=");
      expect(stdout).toContain("--workers=");
      expect(stdout).toContain("--out=");
      expect(stdout).toContain("--max-shortlist=");
      expect(stdout).toContain("--min-val-trades=");
      expect(stdout).toContain("--data-dir=");
    });

    test("runs 2-phase worker search on synthetic 2-market 90-day fixture and emits valid BacktestDiscoveryReportJson", () => {
      const dataDir = path.join(tmpDir, "data");
      const outPath = path.join(tmpDir, "report.json");
      const startEpoch = 1_790_457_791;
      const stepSeconds = 1800;
      const ticks = 90 * 48; // 4320 ticks = exact 90.0 days
      const valEndEpoch = startEpoch + (TRAIN_DAYS + VAL_DAYS) * SECONDS_PER_DAY;

      // Build deterministic 90-day digit series for R_10 and 1HZ10V
      const writeSyntheticMarket = (symbol: string, seedInit: number) => {
        const mktDir = path.join(dataDir, symbol);
        fs.mkdirSync(mktDir, { recursive: true });

        let seed = seedInit;
        const arr = new Array<number>(ticks);
        for (let i = 0; i < ticks; i++) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          arr[i] = seed % 10;
        }
        // Plant strong Train+Val signal: whenever d[-1]=4, d0=9 (wins Over3 at 1t)
        for (let i = 1; i < ticks - 5; i++) {
          const ep = startEpoch + i * stepSeconds;
          if (ep < valEndEpoch && arr[i - 1] === 4) {
            arr[i] = 9;
          }
        }

        fs.writeFileSync(
          path.join(mktDir, "meta.json"),
          JSON.stringify({
            symbol,
            start_epoch: startEpoch,
            step_seconds: stepSeconds,
            pip_size: 3,
            ticks,
            gaps: [],
            digit_parts: 1,
            chunk_size: ticks,
          }),
          "utf8"
        );
        fs.writeFileSync(
          path.join(mktDir, "part0.json"),
          JSON.stringify({
            symbol,
            part: 0,
            digits: arr.join(""),
          }),
          "utf8"
        );
      };

      writeSyntheticMarket("R_10", 12345);
      writeSyntheticMarket("1HZ10V", 67890);

      const cliRes = spawnSync(
        process.execPath,
        [
          SEARCH_SCRIPT_JS,
          `--data-dir=${dataDir}`,
          "--markets=R_10,1HZ10V",
          "--workers=2",
          "--max-shortlist=6",
          "--min-val-trades=5",
          `--out=${outPath}`,
        ],
        { encoding: "utf8" }
      );
      expect(cliRes.status).toBe(0);
      expect(fs.existsSync(outPath)).toBe(true);

      const report = JSON.parse(
        fs.readFileSync(outPath, "utf8")
      ) as BacktestDiscoveryReportJson;

      expect(report.metadata.marketsSearched).toEqual(["R_10", "1HZ10V"]);
      expect(report.metadata.marketCount).toBe(2);
      expect(report.metadata.totalTicks).toBe(ticks * 2);
      expect(report.metadata.totalMSearch).toBeGreaterThan(0);
      expect(report.metadata.totalMVal).toBeGreaterThan(0);
      expect(report.metadata.shortlistCount).toBeGreaterThan(0);
      expect(report.metadata.shortlistCount).toBeLessThanOrEqual(6);
      expect(report.metadata.survivorCount).toBeGreaterThanOrEqual(0);
      expect(report.metadata.parityTotalMismatches).toBe(0);
      expect(report.metadata.parityTotalChecked).toBeGreaterThan(0);

      expect(report.shortlistResults).toHaveLength(
        report.metadata.shortlistCount
      );
      expect(report.perMarketBest).toHaveLength(2);
      expect(report.perMarketBest.map((p) => p.market)).toEqual([
        "R_10",
        "1HZ10V",
      ]);

      for (const row of report.shortlistResults) {
        expect(row.parsedValid).toBe(true);
        expect(row.parity.mismatches).toBe(0);
        expect(row.parity.checkedTicks).toBeGreaterThan(0);
        expect(row.train.trades).toBeGreaterThan(0);
        expect(row.val.trades).toBeGreaterThanOrEqual(5);
        expect(row.trainPlusVal.trades).toBeGreaterThan(0);
        expect(row.multipleTesting.k).toBe(report.metadata.shortlistCount);
      }

      // Pipe generated report directly into importValidatedRulesToRtdb --dry-run
      const importDry = spawnSync(
        process.execPath,
        [IMPORT_SCRIPT_JS, `--input=${outPath}`, "--dry-run"],
        { encoding: "utf8" }
      );
      expect(importDry.status).toBe(0);
    });
  });
});

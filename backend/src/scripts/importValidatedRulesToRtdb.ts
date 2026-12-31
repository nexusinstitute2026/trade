import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import {
  analyzeRuleDeterministic,
  buildDeterministicRuleId,
  buildSavedTradingRule,
  parseTradingRule,
  type ParsedTradingRule,
  type RuleBacktestMetrics,
  type SavedTradingRule,
} from "@profithub/shared";
import {
  binomialOneSidedGreaterOrEqual,
  bonferroni,
  getContractBreakEvenProb,
  zScore,
} from "../research/stats";
import type {
  BacktestDiscoveryReportJson,
  ShortlistResultRow,
} from "./search90DayRules";

// Load env files from repo root, backend, and frontend/.env.local
const REPO_ROOT = path.resolve(__dirname, "../../..");
dotenv.config({ path: path.join(REPO_ROOT, ".env") });
dotenv.config({ path: path.join(REPO_ROOT, "backend/.env") });
dotenv.config({ path: path.join(REPO_ROOT, "frontend/.env.local") });

const DEFAULT_INPUT_PATH = path.resolve(
  REPO_ROOT,
  "docs/90day_backtest_results.json"
);

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function resolveRtdbBaseUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");

  const projectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    process.env.FIREBASE_PROJECT_ID?.trim();
  if (projectId) {
    return `https://${projectId}-default-rtdb.firebaseio.com`;
  }
  throw new Error(
    "Missing NEXT_PUBLIC_FIREBASE_DATABASE_URL or NEXT_PUBLIC_FIREBASE_PROJECT_ID in .env / frontend/.env.local"
  );
}

interface CliOptions {
  inputPath: string;
  dryRun: boolean;
}

function parseCliArgs(argv: string[]): CliOptions {
  let inputPath = DEFAULT_INPUT_PATH;
  let dryRun = false;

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
      console.log(`Usage: node dist/scripts/importValidatedRulesToRtdb.js [options]
Options:
  --input=PATH    Backtest results JSON (default: docs/90day_backtest_results.json)
  --dry-run       Evaluate gate & print actions/payload summary without writing to RTDB
`);
      process.exit(0);
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--input" || arg.startsWith("--input=")) {
      const [val, nextIdx] = readFlagValue(arg, i);
      i = nextIdx;
      if (!val.trim()) throw new Error("Empty --input path");
      inputPath = path.resolve(process.cwd(), val.trim());
    } else {
      throw new Error(`Unknown CLI argument: "${arg}". Run with --help.`);
    }
  }

  return { inputPath, dryRun };
}

interface EvaluatedCandidate {
  row: ShortlistResultRow;
  parsed: ParsedTradingRule;
  ruleId: string;
  holdoutTrades: number;
  holdoutWins: number;
  holdoutWinPct: number;
  holdoutPnlUsd: number;
  p0: number;
  pBe: number;
  zBase: number;
  zBe: number;
  pOneBase: number;
  pOneBe: number;
  pBonfHoldoutBase: number;
  pBonfHoldoutBe: number;
  passed: boolean;
  failureReasons: string[];
}

function evaluateCandidateGate(
  row: ShortlistResultRow,
  shortlistK: number
): EvaluatedCandidate {
  const failureReasons: string[] = [];

  const parsed = parseTradingRule({
    market: row.market,
    contract: row.contract,
    ruleText: row.ruleText,
  });

  if (!parsed.valid) {
    failureReasons.push(
      `parseTradingRule invalid: ${parsed.parseErrors.join("; ")}`
    );
  }

  const parityMismatches = row.parity?.mismatches ?? -1;
  const parityChecked = row.parity?.checkedTicks ?? 0;
  if (parityMismatches !== 0 || parityChecked <= 0) {
    failureReasons.push(
      `Parity check failed (mismatches=${parityMismatches}, checked=${parityChecked})`
    );
  }

  const holdoutTrades = Math.max(0, Math.round(row.holdout?.trades ?? 0));
  const holdoutWins = Math.max(
    0,
    Math.min(holdoutTrades, Math.round(row.holdout?.wins ?? 0))
  );
  const { p0, pBe, profitMult } = getContractBreakEvenProb(parsed.contract);
  const holdoutWinPct =
    holdoutTrades > 0 ? (holdoutWins / holdoutTrades) * 100 : 0;
  const holdoutPnlUsd = holdoutWins * profitMult - (holdoutTrades - holdoutWins);
  const zBase = zScore(holdoutWins, holdoutTrades, p0);
  const zBe = zScore(holdoutWins, holdoutTrades, pBe);
  const pOneBase = binomialOneSidedGreaterOrEqual(holdoutWins, holdoutTrades, p0);
  const pOneBe = binomialOneSidedGreaterOrEqual(holdoutWins, holdoutTrades, pBe);
  const pBonfHoldoutBase = bonferroni(pOneBase, shortlistK);
  const pBonfHoldoutBe = bonferroni(pOneBe, shortlistK);

  if (holdoutTrades < 15) {
    failureReasons.push(`holdout.trades=${holdoutTrades} < 15`);
  }
  if (!(holdoutWinPct > pBe * 100 && holdoutPnlUsd > 0)) {
    failureReasons.push(
      `Below break-even (winPct=${holdoutWinPct.toFixed(2)}% vs pBe=${(pBe * 100).toFixed(2)}%, pnl=$${holdoutPnlUsd.toFixed(2)})`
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
    row,
    parsed,
    ruleId: buildDeterministicRuleId(
      parsed.market,
      parsed.contract,
      parsed.ruleText
    ),
    holdoutTrades,
    holdoutWins,
    holdoutWinPct,
    holdoutPnlUsd,
    p0,
    pBe,
    zBase,
    zBe,
    pOneBase,
    pOneBe,
    pBonfHoldoutBase,
    pBonfHoldoutBe,
    passed: failureReasons.length === 0,
    failureReasons,
  };
}

function resolveRuleIdCollisions(
  passedCandidates: readonly EvaluatedCandidate[]
): EvaluatedCandidate[] {
  const byId = new Map<string, EvaluatedCandidate>();

  for (const cand of passedCandidates) {
    const existing = byId.get(cand.ruleId);
    if (!existing) {
      byId.set(cand.ruleId, cand);
      continue;
    }

    const candWins =
      cand.holdoutPnlUsd !== existing.holdoutPnlUsd
        ? cand.holdoutPnlUsd > existing.holdoutPnlUsd
        : cand.zBe !== existing.zBe
          ? cand.zBe > existing.zBe
          : cand.row.durationTicks < existing.row.durationTicks;

    const kept = candWins ? cand : existing;
    const dropped = candWins ? existing : cand;
    console.log(
      `[RTDB Gate] Resolved 1t/5t ruleId collision for ${cand.ruleId} (${cand.parsed.market} ${cand.parsed.contract} "${cand.parsed.ruleText}"): kept ${kept.row.durationTicks}t (pnl=$${kept.holdoutPnlUsd.toFixed(2)}, z_be=${kept.zBe.toFixed(2)}) over ${dropped.row.durationTicks}t (pnl=$${dropped.holdoutPnlUsd.toFixed(2)}, z_be=${dropped.zBe.toFixed(2)}).`
    );
    byId.set(cand.ruleId, kept);
  }

  return Array.from(byId.values());
}

function mapCandidateToSavedRule(
  cand: EvaluatedCandidate,
  prev: Partial<SavedTradingRule> | undefined,
  nowIso: string
): SavedTradingRule {
  const { row } = cand;
  const metrics: RuleBacktestMetrics = {
    days1to60Trades: Math.round(row.trainPlusVal?.trades ?? 0),
    days1to60WinPct: Number((row.trainPlusVal?.winPct ?? 0).toFixed(2)),
    days61to90Trades: cand.holdoutTrades,
    days61to90WinPct: Number(cand.holdoutWinPct.toFixed(2)),
    days61to90PnlUsd: Number(cand.holdoutPnlUsd.toFixed(2)),
  };

  const parsedWithMetrics = parseTradingRule({
    market: row.market,
    contract: row.contract,
    ruleText: row.ruleText,
    metrics,
  });

  if (!parsedWithMetrics.valid) {
    throw new Error(
      `Unexpected invalid rule after gate: ${parsedWithMetrics.parseErrors.join("; ")}`
    );
  }

  const baseAnalysis = analyzeRuleDeterministic(parsedWithMetrics);
  const durTag = `[${row.durationTicks}t]`;
  const summaryEn = `${durTag} ${baseAnalysis.summaryEn} (Holdout z_base=${cand.zBase.toFixed(2)}, z_be=${cand.zBe.toFixed(2)}, p_bonf_be=${cand.pBonfHoldoutBe.toExponential(2)})`;
  const summarySi = `${durTag} ${baseAnalysis.summarySi} (Holdout z_be=${cand.zBe.toFixed(2)}, p_bonf=${cand.pBonfHoldoutBe.toExponential(2)})`;

  const riskWarningsEn =
    row.durationTicks === 5
      ? [
          "Validated for 5-tick duration (durationTicks=5); Custom · AI Rules Trader defaults to 1t — set Duration to 5t before activating.",
          ...baseAnalysis.riskWarningsEn,
        ]
      : [...baseAnalysis.riskWarningsEn];

  const saved = buildSavedTradingRule({
    parsed: parsedWithMetrics,
    analysis: {
      ...baseAnalysis,
      summaryEn,
      summarySi,
      riskWarningsEn,
    },
    active: prev?.active ?? false,
    source: "ai_auto_trained",
    nowIso,
  });

  return stripUndefinedDeep({
    ...saved,
    createdAt: prev?.createdAt ?? nowIso,
    updatedAt: nowIso,
  });
}

async function main(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.inputPath)) {
    throw new Error(`Input file not found: ${opts.inputPath}`);
  }

  const rawJson = JSON.parse(
    fs.readFileSync(opts.inputPath, "utf8")
  ) as BacktestDiscoveryReportJson;

  const shortlist = Array.isArray(rawJson.shortlistResults)
    ? rawJson.shortlistResults
    : Array.isArray(rawJson.survivors)
      ? rawJson.survivors
      : [];

  const kCount = Math.max(
    shortlist.length,
    rawJson.metadata?.shortlistCount ?? shortlist.length
  );

  let safeRtdbUrlDisplay = "(not resolved)";
  try {
    safeRtdbUrlDisplay = resolveRtdbBaseUrl();
  } catch {
    // Allowed when dry-run or zero survivors
  }

  console.log(
    `[RTDB Gate] Input: ${opts.inputPath} | Mode: ${opts.dryRun ? "DRY-RUN" : "LIVE"} | Target RTDB: ${safeRtdbUrlDisplay}`
  );
  console.log(
    `[RTDB Gate] Evaluating ${shortlist.length} shortlisted Holdout candidate(s) (Bonferroni K=${kCount})...`
  );

  const evaluated = shortlist.map((row) => evaluateCandidateGate(row, kCount));
  const rawPassed = evaluated.filter((c) => c.passed);
  const survivors = resolveRuleIdCollisions(rawPassed);

  if (survivors.length === 0) {
    // Summarize why zero candidates survived
    let failParseOrParity = 0;
    let failTrades = 0;
    let failBreakEven = 0;
    let failBonfBase = 0;
    let failBonfBe = 0;

    for (const c of evaluated) {
      if (!c.parsed.valid || (c.row.parity?.mismatches ?? -1) !== 0) {
        failParseOrParity++;
      }
      if (c.holdoutTrades < 15) failTrades++;
      if (!(c.holdoutWinPct > c.pBe * 100 && c.holdoutPnlUsd > 0)) {
        failBreakEven++;
      }
      if (c.pBonfHoldoutBase >= 0.05) failBonfBase++;
      if (c.pBonfHoldoutBe >= 0.05) failBonfBe++;
    }

    console.log(
      `[RTDB Gate] 0 candidate(s) passed the unseen Holdout survival gate:`
    );
    console.log(
      `  - Evaluated K=${shortlist.length} | Failed parse/parity=${failParseOrParity}, trades<15=${failTrades}, below break-even/P&L<=0=${failBreakEven}, pBonfHoldoutBase>=0.05=${failBonfBase}, pBonfHoldoutBe>=0.05=${failBonfBe}`
    );

    if (evaluated.length > 0) {
      const best = [...evaluated].sort((a, b) => b.zBe - a.zBe)[0];
      console.log(
        `  - Best observed Holdout: ${best.parsed.market} ${best.parsed.contract} [${best.row.durationTicks}t] "${best.parsed.ruleText}" | trades=${best.holdoutTrades}, win=${best.holdoutWinPct.toFixed(2)}% (pBe=${(best.pBe * 100).toFixed(2)}%), pnl=$${best.holdoutPnlUsd.toFixed(2)}, z_be=${best.zBe.toFixed(2)}, p_bonf_be=${best.pBonfHoldoutBe.toExponential(3)} | reasons: ${best.failureReasons.join(" | ")}`
      );
    }

    console.log(
      `[RTDB Gate] Performing 0 writes to /ou_rules. Exiting cleanly with code 0.`
    );
    return;
  }

  console.log(
    `[RTDB Gate] ${survivors.length} validated rule(s) passed ALL unseen Holdout survival criteria:`
  );
  for (const s of survivors) {
    console.log(
      `  + ${s.ruleId} | ${s.parsed.market} ${s.parsed.contract} [${s.row.durationTicks}t] "${s.parsed.ruleText}" | Holdout trades=${s.holdoutTrades}, win=${s.holdoutWinPct.toFixed(2)}% (pBe=${(s.pBe * 100).toFixed(2)}%), pnl=$${s.holdoutPnlUsd.toFixed(2)}, z_be=${s.zBe.toFixed(2)}, p_bonf_be=${s.pBonfHoldoutBe.toExponential(3)}`
    );
  }

  if (opts.dryRun) {
    const nowIso = new Date().toISOString();
    const previewPayload: Record<string, SavedTradingRule> = {};
    for (const s of survivors) {
      previewPayload[s.ruleId] = mapCandidateToSavedRule(s, undefined, nowIso);
    }
    console.log(
      `[RTDB Gate] DRY-RUN payload preview (${Object.keys(previewPayload).length} rule(s), 0 RTDB writes performed):`
    );
    console.log(JSON.stringify(previewPayload, null, 2));
    return;
  }

  const rtdbUrl = resolveRtdbBaseUrl();

  // Read existing /ou_rules to preserve active & createdAt flags idempotently
  let existingMap: Record<string, Partial<SavedTradingRule>> = {};
  const existingRes = await fetch(`${rtdbUrl}/ou_rules.json`);
  if (existingRes.ok) {
    const parsed = (await existingRes.json()) as Record<
      string,
      Partial<SavedTradingRule>
    > | null;
    if (parsed && typeof parsed === "object") {
      existingMap = parsed;
    }
  } else if (existingRes.status !== 404) {
    const text = await existingRes.text().catch(() => "");
    throw new Error(
      `Failed to read existing /ou_rules: HTTP ${existingRes.status} ${text}`
    );
  }

  const nowIso = new Date().toISOString();
  const patchPayload: Record<string, SavedTradingRule> = {};
  for (const s of survivors) {
    const prev = existingMap[s.ruleId];
    patchPayload[s.ruleId] = mapCandidateToSavedRule(s, prev, nowIso);
  }

  const patchRes = await fetch(`${rtdbUrl}/ou_rules.json`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patchPayload),
  });
  if (!patchRes.ok) {
    const errText = await patchRes.text().catch(() => "");
    throw new Error(
      `RTDB PATCH /ou_rules.json failed: HTTP ${patchRes.status} ${errText}`
    );
  }

  // Read-back verification
  const verifyRes = await fetch(`${rtdbUrl}/ou_rules.json?shallow=true`);
  if (!verifyRes.ok) {
    const errText = await verifyRes.text().catch(() => "");
    throw new Error(
      `RTDB read-back verification failed: HTTP ${verifyRes.status} ${errText}`
    );
  }
  const verifyJson = (await verifyRes.json()) as Record<string, boolean> | null;
  const missingIds = Object.keys(patchPayload).filter(
    (id) => !verifyJson || !verifyJson[id]
  );
  if (missingIds.length > 0) {
    throw new Error(
      `Read-back verification failed: missing imported rule ID(s) in /ou_rules: ${missingIds.join(", ")}`
    );
  }

  const totalCount = verifyJson ? Object.keys(verifyJson).length : 0;
  console.log(
    `[RTDB Import] Success! Imported ${Object.keys(patchPayload).length} validated rule(s) to ${rtdbUrl}/ou_rules (total rules in /ou_rules: ${totalCount}).`
  );
}

main().catch((err) => {
  console.error(
    "[RTDB Import] Error:",
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
});

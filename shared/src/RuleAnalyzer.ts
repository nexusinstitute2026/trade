import { OVER_UNDER_MARKET_MAP } from "./OverUnderAnalyzer";
import { GROQ_FALLBACK_MODELS, cleanJsonText, DEFAULT_AI_MODELS } from "./MultiAIClient";
import type { AIProviderEntry } from "./types";

export type OverUnderContractName =
  | "Over0"
  | "Over1"
  | "Over2"
  | "Over3"
  | "Under6"
  | "Under7"
  | "Under8"
  | "Under9";

export type RuleClause =
  | { kind: "DIGIT_EQ_OFFSET"; raw: string; offset: number }
  | { kind: "DIGIT_AT_OFFSET"; raw: string; offset: number; digit: number }
  | { kind: "DIGIT_PARITY"; raw: string; offset: number; parity: "even" | "odd" }
  | {
      kind: "DIGIT_SUM_MOD10";
      raw: string;
      offsets: [number, number];
      remainder: number;
    }
  | {
      kind: "WINDOW_DIGIT_REGIME";
      raw: string;
      digit: number;
      windowTicks: number;
      regime: "zero" | "low" | "high";
    }
  | { kind: "HOUR_UTC"; raw: string; hour: number }
  | {
      kind: "SECOND_RANGE";
      raw: string;
      minSecond: number;
      maxSecond: number;
    };

export interface RuleBacktestMetrics {
  days1to60Trades?: number;
  days1to60WinPct?: number;
  days61to90Trades?: number;
  days61to90WinPct?: number;
  days61to90PnlUsd?: number;
}

export interface ParsedTradingRule {
  id: string;
  market: string;
  contract: OverUnderContractName;
  contractType: "DIGITOVER" | "DIGITUNDER";
  barrier: number;
  ruleText: string;
  clauses: RuleClause[];
  requiredTicks: number;
  metrics: RuleBacktestMetrics;
  valid: boolean;
  parseErrors: string[];
}

export interface RuleAIAnalysis {
  score: number;
  verdict: "STRONG" | "MODERATE" | "CAUTION" | "AVOID";
  baselineWinPct: number;
  edgeDays1to60Pct: number | null;
  edgeDays61to90Pct: number | null;
  winRateDecayPct: number | null;
  summaryEn: string;
  summarySi: string;
  clauseExplanationsEn: string[];
  riskWarningsEn: string[];
  providerUsed: "deterministic_inbuilt" | "groq";
  modelUsed?: string;
}

export interface SavedTradingRule extends ParsedTradingRule {
  analysis: RuleAIAnalysis;
  active: boolean;
  source: "csv_preset" | "ai_analyzer" | "manual" | "ai_auto_trained";
  createdAt: string;
  updatedAt: string;
}

export interface RuleEvaluationResult {
  ruleId: string;
  matched: boolean;
  warmedUp: boolean;
  bufferedTicks: number;
  requiredTicks: number;
  clauseResults: Array<{
    raw: string;
    satisfied: boolean;
    actualDetail: string;
  }>;
  evaluatedAtEpochMs: number;
}

export interface ContractSpec {
  contract: OverUnderContractName;
  contractType: "DIGITOVER" | "DIGITUNDER";
  barrier: number;
  baselineWinPct: number;
}

export const OVER_UNDER_CONTRACTS: Record<OverUnderContractName, ContractSpec> = {
  Over0: { contract: "Over0", contractType: "DIGITOVER", barrier: 0, baselineWinPct: 90 },
  Over1: { contract: "Over1", contractType: "DIGITOVER", barrier: 1, baselineWinPct: 80 },
  Over2: { contract: "Over2", contractType: "DIGITOVER", barrier: 2, baselineWinPct: 70 },
  Over3: { contract: "Over3", contractType: "DIGITOVER", barrier: 3, baselineWinPct: 60 },
  Under6: { contract: "Under6", contractType: "DIGITUNDER", barrier: 6, baselineWinPct: 60 },
  Under7: { contract: "Under7", contractType: "DIGITUNDER", barrier: 7, baselineWinPct: 70 },
  Under8: { contract: "Under8", contractType: "DIGITUNDER", barrier: 8, baselineWinPct: 80 },
  Under9: { contract: "Under9", contractType: "DIGITUNDER", barrier: 9, baselineWinPct: 90 },
};

export const ALL_OVER_UNDER_CONTRACT_NAMES: OverUnderContractName[] = [
  "Over0",
  "Over1",
  "Over2",
  "Over3",
  "Under6",
  "Under7",
  "Under8",
  "Under9",
];

export function parseOverUnderContract(raw: string): ContractSpec | null {
  const compact = raw.trim().replace(/[\s_-]+/g, "").toLowerCase();
  const match = /^(over|under)([0-9])$/.exec(compact);
  if (!match) return null;
  const dir = match[1] === "over" ? "Over" : "Under";
  const key = `${dir}${match[2]}` as OverUnderContractName;
  return OVER_UNDER_CONTRACTS[key] ?? null;
}

export function getContractBaselineWinPct(
  contractType: "DIGITOVER" | "DIGITUNDER",
  barrier: number
): number {
  if (contractType === "DIGITOVER") {
    return Math.max(10, Math.min(90, (9 - barrier) * 10));
  }
  return Math.max(10, Math.min(90, barrier * 10));
}

/**
 * Deterministic Deriv Over/Under settlement outcome check.
 */
export function evaluateOverUnderOutcome(
  contractType: "DIGITOVER" | "DIGITUNDER",
  barrier: number,
  exitDigit: number
): boolean {
  if (!Number.isInteger(exitDigit) || exitDigit < 0 || exitDigit > 9) {
    return false;
  }
  return contractType === "DIGITOVER" ? exitDigit > barrier : exitDigit < barrier;
}

/**
 * Deterministic 64-bit hex hash (two independent 32-bit FNV-1a variants)
 * safe for Firebase RTDB keys (alphanumeric + underscore/hyphen only).
 */
function deterministicRuleHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i + 1) << 3);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const hex2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `${hex1}${hex2}`;
}

export function buildDeterministicRuleId(
  market: string,
  contract: string,
  ruleText: string
): string {
  const normMarket = market.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  const normContract = contract.trim().replace(/[^A-Za-z0-9_-]/g, "");
  const normRule = ruleText.trim().replace(/\s+/g, " ");
  const hash = deterministicRuleHash(`${normMarket}__${normContract}__${normRule}`);
  return `${normMarket}_${normContract}_${hash}`;
}

export function normalizeEpochToMs(epoch: number): number {
  if (!Number.isFinite(epoch)) return 0;
  return epoch < 1e12 ? epoch * 1000 : epoch;
}

function getClauseRequiredTicks(clause: RuleClause): number {
  switch (clause.kind) {
    case "DIGIT_EQ_OFFSET":
      return clause.offset + 1;
    case "DIGIT_AT_OFFSET":
      return clause.offset + 1;
    case "DIGIT_PARITY":
      return clause.offset + 1;
    case "DIGIT_SUM_MOD10":
      return Math.max(clause.offsets[0], clause.offsets[1]) + 1;
    case "WINDOW_DIGIT_REGIME":
      return clause.windowTicks;
    case "HOUR_UTC":
    case "SECOND_RANGE":
      return 1;
  }
}

export function parseRuleClauses(ruleText: string): {
  clauses: RuleClause[];
  requiredTicks: number;
  parseErrors: string[];
} {
  const trimmed = ruleText.trim();
  if (!trimmed) {
    return {
      clauses: [],
      requiredTicks: 1,
      parseErrors: ["Rule text is empty."],
    };
  }

  const parts = trimmed
    .split("&")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (parts.length === 0) {
    return {
      clauses: [],
      requiredTicks: 1,
      parseErrors: ["Rule contains no valid clauses."],
    };
  }

  const clauses: RuleClause[] = [];
  const parseErrors: string[] = [];

  for (const raw of parts) {
    // 1. d0==d[-k]
    let m = /^d0\s*==\s*d\[-(\d+)\]$/i.exec(raw);
    if (m) {
      const offset = Number.parseInt(m[1], 10);
      if (!Number.isInteger(offset) || offset < 1 || offset > 1000) {
        parseErrors.push(`Invalid offset in "${raw}": k must be between 1 and 1000.`);
      } else {
        clauses.push({ kind: "DIGIT_EQ_OFFSET", raw, offset });
      }
      continue;
    }

    // 2. d[-k]=x (incl. d[-0]=x, d0=x)
    m = /^d(?:\[-(\d+)\]|0)\s*=\s*(\d)$/i.exec(raw);
    if (m) {
      const offset = m[1] !== undefined ? Number.parseInt(m[1], 10) : 0;
      const digit = Number.parseInt(m[2], 10);
      if (!Number.isInteger(offset) || offset < 0 || offset > 1000) {
        parseErrors.push(`Invalid offset in "${raw}": must be between 0 and 1000.`);
      } else {
        clauses.push({ kind: "DIGIT_AT_OFFSET", raw, offset, digit });
      }
      continue;
    }

    // 3. d[-k] even | odd (incl. d0 even | odd)
    m = /^d(?:\[-(\d+)\]|0)\s+(even|odd)$/i.exec(raw);
    if (m) {
      const offset = m[1] !== undefined ? Number.parseInt(m[1], 10) : 0;
      const parity = m[2].toLowerCase() as "even" | "odd";
      if (!Number.isInteger(offset) || offset < 0 || offset > 1000) {
        parseErrors.push(`Invalid offset in "${raw}": must be between 0 and 1000.`);
      } else {
        clauses.push({ kind: "DIGIT_PARITY", raw, offset, parity });
      }
      continue;
    }

    // 4. (d0+d1)%10=x or (d0+d[-1])%10=x
    m = /^\(d0\+d(?:\[-(\d+)\]|1)\)\s*%\s*10\s*=\s*(\d)$/i.exec(raw);
    if (m) {
      const secondOffset = m[1] !== undefined ? Number.parseInt(m[1], 10) : 1;
      const remainder = Number.parseInt(m[2], 10);
      if (!Number.isInteger(secondOffset) || secondOffset < 1 || secondOffset > 1000) {
        parseErrors.push(`Invalid sum offset in "${raw}": must be between 1 and 1000.`);
      } else {
        clauses.push({
          kind: "DIGIT_SUM_MOD10",
          raw,
          offsets: [0, secondOffset],
          remainder,
        });
      }
      continue;
    }

    // 5. Ns in Wt zero|low|high
    m = /^(\d)s\s+in\s+(\d+)t\s+(zero|low|high)$/i.exec(raw);
    if (m) {
      const digit = Number.parseInt(m[1], 10);
      const windowTicks = Number.parseInt(m[2], 10);
      const regime = m[3].toLowerCase() as "zero" | "low" | "high";
      if (!Number.isInteger(windowTicks) || windowTicks < 1 || windowTicks > 1000) {
        parseErrors.push(
          `Invalid window "${raw}": tick window W must be between 1 and 1000.`
        );
      } else {
        clauses.push({
          kind: "WINDOW_DIGIT_REGIME",
          raw,
          digit,
          windowTicks,
          regime,
        });
      }
      continue;
    }

    // 6. hourUTC=H
    m = /^hourUTC\s*=\s*(\d{1,2})$/i.exec(raw);
    if (m) {
      const hour = Number.parseInt(m[1], 10);
      if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
        parseErrors.push(`Invalid UTC hour in "${raw}": H must be 0..23.`);
      } else {
        clauses.push({ kind: "HOUR_UTC", raw, hour });
      }
      continue;
    }

    // 7. second A-B
    m = /^second\s+(\d{1,2})-(\d{1,2})$/i.exec(raw);
    if (m) {
      const minSecond = Number.parseInt(m[1], 10);
      const maxSecond = Number.parseInt(m[2], 10);
      if (
        !Number.isInteger(minSecond) ||
        !Number.isInteger(maxSecond) ||
        minSecond < 0 ||
        maxSecond > 59 ||
        minSecond > maxSecond
      ) {
        parseErrors.push(
          `Invalid second range in "${raw}": expected 0 <= A <= B <= 59.`
        );
      } else {
        clauses.push({ kind: "SECOND_RANGE", raw, minSecond, maxSecond });
      }
      continue;
    }

    parseErrors.push(`Unrecognized rule clause: "${raw}".`);
  }

  const requiredTicks = clauses.reduce(
    (maxReq, cl) => Math.max(maxReq, getClauseRequiredTicks(cl)),
    1
  );

  return { clauses, requiredTicks, parseErrors };
}

export function parseTradingRule(input: {
  market: string;
  contract: string;
  ruleText: string;
  metrics?: RuleBacktestMetrics;
}): ParsedTradingRule {
  const cleanMarket = input.market.trim().toUpperCase();
  const cleanRuleText = input.ruleText.trim().replace(/\s+/g, " ");
  const parseErrors: string[] = [];

  if (!cleanMarket) {
    parseErrors.push("Market symbol is required.");
  } else if (!OVER_UNDER_MARKET_MAP[cleanMarket]) {
    parseErrors.push(`Unsupported Over/Under market "${cleanMarket}".`);
  }

  const contractSpec = parseOverUnderContract(input.contract);
  if (!contractSpec) {
    parseErrors.push(
      `Unsupported contract "${input.contract}". Expected Over0-Over3 or Under6-Under9.`
    );
  }

  const clauseParse = parseRuleClauses(cleanRuleText);
  parseErrors.push(...clauseParse.parseErrors);

  const contractName: OverUnderContractName = contractSpec?.contract ?? "Over0";
  const contractType = contractSpec?.contractType ?? "DIGITOVER";
  const barrier = contractSpec?.barrier ?? 0;

  return {
    id: buildDeterministicRuleId(cleanMarket || "UNKNOWN", contractName, cleanRuleText),
    market: cleanMarket,
    contract: contractName,
    contractType,
    barrier,
    ruleText: cleanRuleText,
    clauses: clauseParse.clauses,
    requiredTicks: clauseParse.requiredTicks,
    metrics: input.metrics ? { ...input.metrics } : {},
    valid: parseErrors.length === 0 && clauseParse.clauses.length > 0,
    parseErrors,
  };
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cols.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function parseOptionalNumber(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().replace(/%$/, "").replace(/^\$/, "");
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Parses CSV rule tables matching:
 * market,contract,rule,days1-60 trades,days1-60 win%,days61-90 trades,days61-90 win%,days61-90 P&L ($1)
 * Supports headered & headerless CSV, CRLF & LF, blank lines, and negative P&L.
 */
export function parseCsvRules(csvText: string): ParsedTradingRule[] {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) return [];

  const results: ParsedTradingRule[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length === 0) continue;

    // Skip header line if present
    if (
      i === 0 &&
      cols[0]?.toLowerCase() === "market" &&
      cols[1]?.toLowerCase().includes("contract")
    ) {
      continue;
    }

    const market = cols[0] ?? "";
    const contract = cols[1] ?? "";
    const ruleText = cols[2] ?? "";

    const metrics: RuleBacktestMetrics = {};
    const d1Trades = parseOptionalNumber(cols[3]);
    const d1Win = parseOptionalNumber(cols[4]);
    const d61Trades = parseOptionalNumber(cols[5]);
    const d61Win = parseOptionalNumber(cols[6]);
    const d61Pnl = parseOptionalNumber(cols[7]);

    if (d1Trades !== undefined) metrics.days1to60Trades = d1Trades;
    if (d1Win !== undefined) metrics.days1to60WinPct = d1Win;
    if (d61Trades !== undefined) metrics.days61to90Trades = d61Trades;
    if (d61Win !== undefined) metrics.days61to90WinPct = d61Win;
    if (d61Pnl !== undefined) metrics.days61to90PnlUsd = d61Pnl;

    results.push(
      parseTradingRule({
        market,
        contract,
        ruleText,
        metrics,
      })
    );
  }

  return results;
}

function isWindowRegimeSatisfied(
  count: number,
  windowTicks: number,
  regime: "zero" | "low" | "high"
): boolean {
  if (regime === "zero") {
    return count === 0;
  }
  if (regime === "low") {
    if (windowTicks === 30) return count <= 1;
    if (windowTicks === 100) return count <= 6;
    if (windowTicks === 1000) return count <= 86;
    return count / windowTicks <= 0.06;
  }
  // high
  if (windowTicks === 30) return count >= 6;
  if (windowTicks === 100) return count >= 14;
  if (windowTicks === 1000) return count >= 114;
  return count / windowTicks >= 0.14;
}

export function evaluateRuleOnTicks(
  rule: ParsedTradingRule,
  digits: readonly number[],
  epochs: readonly number[]
): RuleEvaluationResult {
  const bufferedTicks = digits.length;
  const rawLatestEpoch = epochs.length > 0 ? epochs[epochs.length - 1] : 0;
  const evaluatedAtEpochMs = normalizeEpochToMs(rawLatestEpoch);

  if (!rule.valid || bufferedTicks < rule.requiredTicks || epochs.length === 0) {
    return {
      ruleId: rule.id,
      matched: false,
      warmedUp: false,
      bufferedTicks,
      requiredTicks: rule.requiredTicks,
      clauseResults: rule.clauses.map((c) => ({
        raw: c.raw,
        satisfied: false,
        actualDetail: !rule.valid
          ? "Invalid rule syntax"
          : `Warming up (${bufferedTicks}/${rule.requiredTicks} ticks)`,
      })),
      evaluatedAtEpochMs,
    };
  }

  const len = digits.length;
  const d0 = digits[len - 1];
  const latestDate = evaluatedAtEpochMs > 0 ? new Date(evaluatedAtEpochMs) : null;

  const clauseResults: RuleEvaluationResult["clauseResults"] = [];
  let allMatched = true;

  for (const clause of rule.clauses) {
    let satisfied = false;
    let actualDetail = "";

    switch (clause.kind) {
      case "DIGIT_EQ_OFFSET": {
        const target = digits[len - 1 - clause.offset];
        satisfied = d0 === target;
        actualDetail = `d0=${d0}, d[-${clause.offset}]=${target}`;
        break;
      }
      case "DIGIT_AT_OFFSET": {
        const actual = digits[len - 1 - clause.offset];
        satisfied = actual === clause.digit;
        actualDetail = `d[-${clause.offset}]=${actual} (need ${clause.digit})`;
        break;
      }
      case "DIGIT_PARITY": {
        const actual = digits[len - 1 - clause.offset];
        const actualParity = actual % 2 === 0 ? "even" : "odd";
        satisfied = actualParity === clause.parity;
        actualDetail = `d[-${clause.offset}]=${actual} (${actualParity})`;
        break;
      }
      case "DIGIT_SUM_MOD10": {
        const [offA, offB] = clause.offsets;
        const valA = digits[len - 1 - offA];
        const valB = digits[len - 1 - offB];
        const sumMod = (valA + valB) % 10;
        satisfied = sumMod === clause.remainder;
        actualDetail = `(${valA}+${valB})%10=${sumMod} (need ${clause.remainder})`;
        break;
      }
      case "WINDOW_DIGIT_REGIME": {
        let count = 0;
        const start = len - clause.windowTicks;
        for (let i = start; i < len; i++) {
          if (digits[i] === clause.digit) count++;
        }
        satisfied = isWindowRegimeSatisfied(
          count,
          clause.windowTicks,
          clause.regime
        );
        const pct = ((count / clause.windowTicks) * 100).toFixed(1);
        actualDetail = `${clause.digit}s in ${clause.windowTicks}t = ${count} (${pct}%)`;
        break;
      }
      case "HOUR_UTC": {
        if (!latestDate) {
          satisfied = false;
          actualDetail = "Invalid epoch timestamp";
        } else {
          const actualHour = latestDate.getUTCHours();
          satisfied = actualHour === clause.hour;
          actualDetail = `hourUTC=${actualHour} (need ${clause.hour})`;
        }
        break;
      }
      case "SECOND_RANGE": {
        if (!latestDate) {
          satisfied = false;
          actualDetail = "Invalid epoch timestamp";
        } else {
          const actualSec = latestDate.getUTCSeconds();
          satisfied =
            actualSec >= clause.minSecond && actualSec <= clause.maxSecond;
          actualDetail = `second=${actualSec} (need ${clause.minSecond}-${clause.maxSecond})`;
        }
        break;
      }
    }

    if (!satisfied) allMatched = false;
    clauseResults.push({ raw: clause.raw, satisfied, actualDetail });
  }

  return {
    ruleId: rule.id,
    matched: allMatched,
    warmedUp: true,
    bufferedTicks,
    requiredTicks: rule.requiredTicks,
    clauseResults,
    evaluatedAtEpochMs,
  };
}

function explainClauseEn(clause: RuleClause): string {
  switch (clause.kind) {
    case "DIGIT_EQ_OFFSET":
      return `Latest digit d0 matches digit ${clause.offset} tick(s) earlier (d[-${clause.offset}]).`;
    case "DIGIT_AT_OFFSET":
      return clause.offset === 0
        ? `Latest digit d0 equals ${clause.digit}.`
        : `Digit ${clause.offset} tick(s) prior (d[-${clause.offset}]) equals ${clause.digit}.`;
    case "DIGIT_PARITY":
      return `Digit at offset -${clause.offset} is ${clause.parity}.`;
    case "DIGIT_SUM_MOD10":
      return `Last digit of (d0 + d[-${clause.offsets[1]}]) equals ${clause.remainder}.`;
    case "WINDOW_DIGIT_REGIME": {
      const desc =
        clause.regime === "zero"
          ? "appears 0 times (absent)"
          : clause.regime === "low"
            ? "is in a cold/low frequency regime"
            : "is in a hot/high frequency cluster";
      return `Digit ${clause.digit} in last ${clause.windowTicks} ticks ${desc}.`;
    }
    case "HOUR_UTC":
      return `Executes only during UTC hour ${String(clause.hour).padStart(2, "0")}:00-${String(clause.hour).padStart(2, "0")}:59.`;
    case "SECOND_RANGE":
      return `Executes only when UTC second is between ${clause.minSecond} and ${clause.maxSecond}.`;
  }
}

/**
 * Deterministic inbuilt AI analyzer — executes synchronously in browser or Node
 * with zero external API keys required.
 */
export function analyzeRuleDeterministic(rule: ParsedTradingRule): RuleAIAnalysis {
  const baselineWinPct = getContractBaselineWinPct(rule.contractType, rule.barrier);
  const {
    days1to60Trades,
    days1to60WinPct,
    days61to90Trades,
    days61to90WinPct,
    days61to90PnlUsd,
  } = rule.metrics;

  const edgeDays1to60Pct =
    days1to60WinPct !== undefined
      ? Number((days1to60WinPct - baselineWinPct).toFixed(2))
      : null;
  const edgeDays61to90Pct =
    days61to90WinPct !== undefined
      ? Number((days61to90WinPct - baselineWinPct).toFixed(2))
      : null;
  const winRateDecayPct =
    days1to60WinPct !== undefined && days61to90WinPct !== undefined
      ? Number((days61to90WinPct - days1to60WinPct).toFixed(2))
      : null;

  const clauseExplanationsEn = rule.clauses.map(explainClauseEn);
  const riskWarningsEn: string[] = [];

  if (!rule.valid) {
    return {
      score: 0,
      verdict: "AVOID",
      baselineWinPct,
      edgeDays1to60Pct,
      edgeDays61to90Pct,
      winRateDecayPct,
      summaryEn: `Invalid rule: ${rule.parseErrors.join(" ")}`,
      summarySi: `වලංගු නොවන rule එකකි: ${rule.parseErrors.join(" ")}`,
      clauseExplanationsEn,
      riskWarningsEn: [...rule.parseErrors],
      providerUsed: "deterministic_inbuilt",
    };
  }

  let score = 50;

  if (days61to90PnlUsd !== undefined) {
    if (days61to90PnlUsd >= 15) score += 22;
    else if (days61to90PnlUsd >= 5) score += 16;
    else if (days61to90PnlUsd > 0) score += 10;
    else if (days61to90PnlUsd >= -5) score -= 4;
    else if (days61to90PnlUsd >= -15) score -= 12;
    else score -= 22;

    if (days61to90PnlUsd < 0) {
      riskWarningsEn.push(
        `Out-of-sample Days 61-90 P&L is negative ($${days61to90PnlUsd.toFixed(2)} on $1 stake).`
      );
    }
  }

  if (edgeDays61to90Pct !== null) {
    if (edgeDays61to90Pct >= 3) score += 15;
    else if (edgeDays61to90Pct >= 1.5) score += 10;
    else if (edgeDays61to90Pct >= 0) score += 4;
    else if (edgeDays61to90Pct >= -2) score -= 8;
    else score -= 16;

    if (edgeDays61to90Pct < 0) {
      riskWarningsEn.push(
        `Days 61-90 win rate (${days61to90WinPct?.toFixed(2)}%) trailed the ${baselineWinPct}% random baseline by ${Math.abs(edgeDays61to90Pct).toFixed(2)}%.`
      );
    }
  }

  if (winRateDecayPct !== null) {
    if (winRateDecayPct >= -2) score += 6;
    else if (winRateDecayPct >= -5) score -= 4;
    else score -= 12;

    if (winRateDecayPct < -4) {
      riskWarningsEn.push(
        `Notable in-sample to out-of-sample decay (${winRateDecayPct.toFixed(2)}pp from Days 1-60 to Days 61-90) suggests possible overfitting.`
      );
    }
  }

  if (days61to90Trades !== undefined) {
    if (days61to90Trades >= 500) score += 6;
    else if (days61to90Trades >= 300) score += 3;
    else if (days61to90Trades < 200) {
      score -= 5;
      riskWarningsEn.push(
        `Small out-of-sample trade count (${days61to90Trades} trades in Days 61-90).`
      );
    }
  }

  if (rule.clauses.some((c) => c.kind === "WINDOW_DIGIT_REGIME")) {
    score += 3;
  }
  if (rule.clauses.length >= 2) {
    score += 3;
  }

  if (baselineWinPct >= 90) {
    riskWarningsEn.push(
      `90% baseline (${rule.contract}) carries low payout (~9-10%): 1 loss requires ~10-11 wins to recover.`
    );
  } else if (baselineWinPct >= 80) {
    riskWarningsEn.push(
      `80% baseline (${rule.contract}) requires >81-82% sustained win rate after Deriv spread to stay profitable.`
    );
  }

  if (rule.requiredTicks > 100) {
    riskWarningsEn.push(
      `Requires ${rule.requiredTicks}-tick buffer warmup before live evaluation begins.`
    );
  }

  if (
    rule.clauses.some(
      (c) => c.kind === "HOUR_UTC" || c.kind === "SECOND_RANGE"
    )
  ) {
    riskWarningsEn.push(
      "Contains UTC time filter — triggers only inside the specified UTC hour/second window."
    );
  }

  const clampedScore = Math.max(5, Math.min(99, Math.round(score)));
  const verdict: RuleAIAnalysis["verdict"] =
    clampedScore >= 72
      ? "STRONG"
      : clampedScore >= 55
        ? "MODERATE"
        : clampedScore >= 38
          ? "CAUTION"
          : "AVOID";

  const hasOutMetrics =
    days61to90WinPct !== undefined || days61to90PnlUsd !== undefined;

  const summaryEn = hasOutMetrics
    ? `${verdict} (${clampedScore}/100) · ${rule.market} ${rule.contract} (${baselineWinPct}% base): Days 61-90 win ${
        days61to90WinPct !== undefined ? `${days61to90WinPct.toFixed(2)}%` : "N/A"
      }${
        edgeDays61to90Pct !== null
          ? ` (${edgeDays61to90Pct >= 0 ? "+" : ""}${edgeDays61to90Pct.toFixed(2)}% vs base)`
          : ""
      }, P&L ${
        days61to90PnlUsd !== undefined
          ? `${days61to90PnlUsd >= 0 ? "+" : ""}$${days61to90PnlUsd.toFixed(2)}`
          : "N/A"
      }${days1to60Trades !== undefined ? ` across ${days1to60Trades}+${days61to90Trades ?? 0} trades` : ""}.`
    : `${verdict} (${clampedScore}/100) · ${rule.market} ${rule.contract} (${baselineWinPct}% base): Parsed ${rule.clauses.length} valid clause(s), needs ${rule.requiredTicks} ticks buffer. No historical P&L metrics supplied — test on Demo first.`;

  const summarySi = hasOutMetrics
    ? `${verdict} (${clampedScore}/100) · ${rule.market} ${rule.contract} (${baselineWinPct}% මූලික): Days 61-90 Win ${
        days61to90WinPct !== undefined ? `${days61to90WinPct.toFixed(2)}%` : "N/A"
      }, P&L ${
        days61to90PnlUsd !== undefined
          ? `${days61to90PnlUsd >= 0 ? "+" : ""}$${days61to90PnlUsd.toFixed(2)}`
          : "N/A"
      }.`
    : `${verdict} (${clampedScore}/100) · ${rule.market} ${rule.contract}: කොන්දේසි ${rule.clauses.length}ක් හඳුනාගත්තා (ticks ${rule.requiredTicks} buffer අවශ්‍යයි).`;

  return {
    score: clampedScore,
    verdict,
    baselineWinPct,
    edgeDays1to60Pct,
    edgeDays61to90Pct,
    winRateDecayPct,
    summaryEn,
    summarySi,
    clauseExplanationsEn,
    riskWarningsEn,
    providerUsed: "deterministic_inbuilt",
  };
}

/**
 * Runs inbuilt deterministic AI analysis first, and optionally enriches summaries
 * via Groq if an enabled Groq key is configured. Always falls back cleanly to
 * deterministic_inbuilt on timeout/error/missing key.
 */
export async function analyzeRuleWithOptionalAI(
  rule: ParsedTradingRule,
  aiProviders?: readonly AIProviderEntry[]
): Promise<RuleAIAnalysis> {
  const base = analyzeRuleDeterministic(rule);
  if (!rule.valid || !aiProviders || aiProviders.length === 0) {
    return base;
  }

  const groqProvider = aiProviders.find(
    (p) => p.provider === "groq" && p.enabled && p.apiKey.trim().length > 0
  );
  if (!groqProvider) {
    return base;
  }

  const model = groqProvider.model || DEFAULT_AI_MODELS.groq;
  const systemPrompt =
    "You are an algorithmic Deriv Over/Under quantitative risk analyst. Respond ONLY with valid JSON.";
  const userPrompt = `Review this parsed Over/Under rule and return concise JSON:
Market: ${rule.market} | Contract: ${rule.contract} (${base.baselineWinPct}% baseline)
Rule: ${rule.ruleText}
Required Ticks: ${rule.requiredTicks}
Deterministic Score: ${base.score}/100 (${base.verdict})
Days 1-60: ${rule.metrics.days1to60Trades ?? "N/A"} trades, ${rule.metrics.days1to60WinPct ?? "N/A"}% win
Days 61-90: ${rule.metrics.days61to90Trades ?? "N/A"} trades, ${rule.metrics.days61to90WinPct ?? "N/A"}% win, P&L $${rule.metrics.days61to90PnlUsd ?? "N/A"}
Return JSON: {"summaryEn": "<=35 words", "summarySi": "<=25 words in Sinhala", "extraWarning": "<=20 words or empty"}`;

  const tryModel = async (targetModel: string): Promise<string> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${groqProvider.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: targetModel,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new Error("Empty Groq response");
      return cleanJsonText(content);
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let raw = "";
    try {
      raw = await tryModel(model);
    } catch {
      const fallback = GROQ_FALLBACK_MODELS.find((m) => m !== model);
      if (!fallback) throw new Error("Groq failed");
      raw = await tryModel(fallback);
    }
    const parsed = JSON.parse(raw) as {
      summaryEn?: string;
      summarySi?: string;
      extraWarning?: string;
    };
    const warnings = [...base.riskWarningsEn];
    if (parsed.extraWarning && parsed.extraWarning.trim().length > 0) {
      warnings.unshift(parsed.extraWarning.trim());
    }
    return {
      ...base,
      summaryEn: parsed.summaryEn?.trim() || base.summaryEn,
      summarySi: parsed.summarySi?.trim() || base.summarySi,
      riskWarningsEn: warnings,
      providerUsed: "groq",
      modelUsed: model,
    };
  } catch {
    return base;
  }
}

export function buildSavedTradingRule(params: {
  parsed: ParsedTradingRule;
  analysis?: RuleAIAnalysis;
  active?: boolean;
  source?: SavedTradingRule["source"];
  nowIso?: string;
}): SavedTradingRule {
  const now = params.nowIso ?? new Date().toISOString();
  return {
    ...params.parsed,
    analysis: params.analysis ?? analyzeRuleDeterministic(params.parsed),
    active: params.active ?? false,
    source: params.source ?? "ai_analyzer",
    createdAt: now,
    updatedAt: now,
  };
}

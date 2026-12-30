import {
  analyzeRuleDeterministic,
  buildSavedTradingRule,
  evaluateOverUnderOutcome,
  OVER_UNDER_CONTRACTS,
  parseTradingRule,
  type OverUnderContractName,
  type RuleClause,
  type SavedTradingRule,
} from "./RuleAnalyzer";
import { GROQ_FALLBACK_MODELS, cleanJsonText, DEFAULT_AI_MODELS } from "./MultiAIClient";
import type { AIProviderEntry } from "./types";

export type TrainingClauseKind = RuleClause["kind"];

export const ALL_CLAUSE_KINDS: TrainingClauseKind[] = [
  "DIGIT_EQ_OFFSET",
  "DIGIT_AT_OFFSET",
  "DIGIT_PARITY",
  "DIGIT_SUM_MOD10",
  "WINDOW_DIGIT_REGIME",
  "HOUR_UTC",
  "SECOND_RANGE",
];

/**
 * Approximate Deriv net profit multiplier on a $1.00 winning stake
 * (typical synthetic index payout after house spread).
 * Used ONLY for ranking & estimated backtest P&L; live payouts vary slightly.
 */
export const CONTRACT_EST_PAYOUT_PROFIT_MULT: Record<OverUnderContractName, number> = {
  Over0: 0.095,
  Under9: 0.095,
  Over1: 0.235,
  Under8: 0.235,
  Over2: 0.408,
  Under7: 0.408,
  Over3: 0.639,
  Under6: 0.639,
};

export interface LearnedStatBucket {
  key: string;
  samples: number;
  wins: number;
  /** Weighted expected baseline win rate across observed samples (0..100) */
  avgBaselinePct: number;
  /** Smoothed win rate (0..100) */
  smoothedWinPct: number;
  /** Smoothed edge over random baseline in percentage points */
  edgePct: number;
  /** Multiplier applied during candidate ranking (bounded [0.4, 1.8]) */
  weight: number;
}

export interface TrainingModelState {
  version: 1;
  generation: number;
  updatedAt: string;
  totalTicksAnalyzed: number;
  totalFeedbackTrades: number;
  totalSavedRulesLearned: number;
  clauseStats: Record<string, LearnedStatBucket>;
  contractStats: Record<string, LearnedStatBucket>;
  marketStats: Record<string, LearnedStatBucket>;
  insightsEn: string[];
  insightsSi: string[];
  providerUsed: "deterministic_inbuilt" | "groq";
}

export interface TradeFeedbackRecord {
  id: string;
  symbol: string;
  contract: OverUnderContractName;
  contractType: "DIGITOVER" | "DIGITUNDER";
  barrier: number;
  won: boolean;
  profit: number;
  timestamp: number;
  pattern?: string;
  ruleId?: string;
  ruleText?: string;
}

export interface TrainingRunLog {
  id: string;
  generation: number;
  timestamp: string;
  marketsScanned: number;
  ticksAnalyzed: number;
  feedbackTradesUsed: number;
  candidatesTested: number;
  discoveredCount: number;
  savedCount: number;
  durationTicks: number;
  topRuleSummary: string;
}

export interface DiscoveredRuleCandidate {
  rule: SavedTradingRule;
  trainTrades: number;
  trainWinPct: number;
  trainEdgePct: number;
  valTrades: number;
  valWinPct: number;
  valEdgePct: number;
  decayPct: number;
  estValPnlUsd: number;
  modelConfidenceScore: number;
}

export interface RuleDiscoveryParams {
  symbol: string;
  digits: readonly number[];
  epochs: readonly number[];
  contracts?: readonly OverUnderContractName[];
  durationTicks?: number;
  modelState?: TrainingModelState | null;
  existingRuleIds?: ReadonlySet<string>;
  minTrainTrades?: number;
  minValTrades?: number;
  maxResultsPerMarket?: number;
}

export interface RuleDiscoveryResult {
  symbol: string;
  tickCount: number;
  trainEndIndex: number;
  candidatesTested: number;
  discoveries: DiscoveredRuleCandidate[];
}

const DEFAULT_PRIOR_STRENGTH = 40;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function finalizeBucket(
  key: string,
  samples: number,
  wins: number,
  baselineSum: number,
  priorStrength = DEFAULT_PRIOR_STRENGTH
): LearnedStatBucket {
  if (samples <= 0) {
    return {
      key,
      samples: 0,
      wins: 0,
      avgBaselinePct: 75,
      smoothedWinPct: 75,
      edgePct: 0,
      weight: 1.0,
    };
  }
  const avgBaselinePct = baselineSum / samples;
  const priorWins = (avgBaselinePct / 100) * priorStrength;
  const smoothedWinPct = ((wins + priorWins) / (samples + priorStrength)) * 100;
  const edgePct = smoothedWinPct - avgBaselinePct;
  // Convert smoothed edge (-10..+10 pp) into a conservative multiplier [0.4, 1.8]
  const weight = clamp(1 + edgePct * 0.08, 0.4, 1.8);
  return {
    key,
    samples: Math.round(samples),
    wins: Number(wins.toFixed(1)),
    avgBaselinePct: Number(avgBaselinePct.toFixed(2)),
    smoothedWinPct: Number(smoothedWinPct.toFixed(2)),
    edgePct: Number(edgePct.toFixed(2)),
    weight: Number(weight.toFixed(3)),
  };
}

export function createEmptyTrainingState(nowIso?: string): TrainingModelState {
  const ts = nowIso ?? new Date().toISOString();
  const clauseStats: Record<string, LearnedStatBucket> = {};
  for (const kind of ALL_CLAUSE_KINDS) {
    clauseStats[kind] = finalizeBucket(kind, 0, 0, 0);
  }
  return {
    version: 1,
    generation: 0,
    updatedAt: ts,
    totalTicksAnalyzed: 0,
    totalFeedbackTrades: 0,
    totalSavedRulesLearned: 0,
    clauseStats,
    contractStats: {},
    marketStats: {},
    insightsEn: [
      "Model initialized — run Auto-Train to learn from saved rules, live trade outcomes, and Deriv tick windows.",
    ],
    insightsSi: [
      "Model එක සූදානම් — saved rules, live trades, සහ Deriv ticks වලින් ඉගෙන ගැනීමට Auto-Train run කරන්න.",
    ],
    providerUsed: "deterministic_inbuilt",
  };
}

export function formatClauseKindLabel(kind: string): string {
  switch (kind) {
    case "DIGIT_EQ_OFFSET":
      return "d0==d[-k]";
    case "DIGIT_AT_OFFSET":
      return "d[-k]=x";
    case "DIGIT_PARITY":
      return "even / odd";
    case "DIGIT_SUM_MOD10":
      return "(d0+d1)%10";
    case "WINDOW_DIGIT_REGIME":
      return "Window 30/100/1000t";
    case "HOUR_UTC":
      return "hourUTC";
    case "SECOND_RANGE":
      return "second A-B";
    default:
      return kind;
  }
}

interface RawAccumulator {
  samples: number;
  wins: number;
  baselineSum: number;
}

function addEvidence(
  map: Map<string, RawAccumulator>,
  key: string,
  samples: number,
  wins: number,
  baselinePct: number
): void {
  if (!Number.isFinite(samples) || samples <= 0) return;
  const cur = map.get(key) ?? { samples: 0, wins: 0, baselineSum: 0 };
  cur.samples += samples;
  cur.wins += wins;
  cur.baselineSum += baselinePct * samples;
  map.set(key, cur);
}

/**
 * Updates the inbuilt AI model weights from:
 * 1) Historical out-of-sample evidence in saved Firebase rules (capped per rule so no single row dominates)
 * 2) Live executed trade feedback records (weighted 3x relative to capped historical summary)
 */
export function trainModelFromEvidence(params: {
  currentState?: TrainingModelState | null;
  savedRules: readonly SavedTradingRule[];
  feedback: readonly TradeFeedbackRecord[];
  ticksAnalyzedAdded?: number;
  nowIso?: string;
}): TrainingModelState {
  const {
    currentState,
    savedRules,
    feedback,
    ticksAnalyzedAdded = 0,
    nowIso = new Date().toISOString(),
  } = params;

  const clauseAcc = new Map<string, RawAccumulator>();
  const contractAcc = new Map<string, RawAccumulator>();
  const marketAcc = new Map<string, RawAccumulator>();

  for (const kind of ALL_CLAUSE_KINDS) {
    clauseAcc.set(kind, { samples: 0, wins: 0, baselineSum: 0 });
  }

  let rulesLearned = 0;

  for (const rule of savedRules) {
    if (!rule.valid) continue;
    const spec = OVER_UNDER_CONTRACTS[rule.contract];
    if (!spec) continue;
    const basePct = spec.baselineWinPct;

    // Prefer out-of-sample Days 61-90 metrics; fall back to Days 1-60 at reduced weight
    const rawTrades =
      rule.metrics.days61to90Trades ??
      (rule.metrics.days1to60Trades !== undefined
        ? Math.round(rule.metrics.days1to60Trades * 0.4)
        : 0);
    const rawWinPct =
      rule.metrics.days61to90WinPct ?? rule.metrics.days1to60WinPct;

    if (rawTrades <= 0 || rawWinPct === undefined || !Number.isFinite(rawWinPct)) {
      continue;
    }

    rulesLearned++;
    // Cap per-rule effective sample count at 120 so one high-volume row can't drown out new evidence
    const effSamples = Math.min(120, Math.max(10, rawTrades * 0.15));
    const effWins = effSamples * (clamp(rawWinPct, 0, 100) / 100);

    addEvidence(contractAcc, rule.contract, effSamples, effWins, basePct);
    addEvidence(marketAcc, rule.market, effSamples, effWins, basePct);

    const uniqueKinds = new Set<string>(rule.clauses.map((c) => c.kind));
    for (const kind of uniqueKinds) {
      addEvidence(clauseAcc, kind, effSamples, effWins, basePct);
    }
  }

  // Real live trade feedback gets 3x weight per outcome so the model adapts quickly to live results
  const ruleById = new Map<string, SavedTradingRule>();
  for (const r of savedRules) ruleById.set(r.id, r);

  const LIVE_TRADE_WEIGHT = 3.0;
  for (const fb of feedback) {
    const spec = OVER_UNDER_CONTRACTS[fb.contract];
    if (!spec) continue;
    const basePct = spec.baselineWinPct;
    const wins = fb.won ? LIVE_TRADE_WEIGHT : 0;

    addEvidence(contractAcc, fb.contract, LIVE_TRADE_WEIGHT, wins, basePct);
    addEvidence(marketAcc, fb.symbol, LIVE_TRADE_WEIGHT, wins, basePct);

    const matchedRule = fb.ruleId ? ruleById.get(fb.ruleId) : undefined;
    if (matchedRule) {
      const uniqueKinds = new Set<string>(matchedRule.clauses.map((c) => c.kind));
      for (const kind of uniqueKinds) {
        addEvidence(clauseAcc, kind, LIVE_TRADE_WEIGHT, wins, basePct);
      }
    } else if (fb.pattern === "AAB" || fb.pattern === "BAA") {
      addEvidence(clauseAcc, "DIGIT_EQ_OFFSET", LIVE_TRADE_WEIGHT, wins, basePct);
    }
  }

  const clauseStats: Record<string, LearnedStatBucket> = {};
  for (const [k, acc] of clauseAcc.entries()) {
    clauseStats[k] = finalizeBucket(k, acc.samples, acc.wins, acc.baselineSum);
  }
  const contractStats: Record<string, LearnedStatBucket> = {};
  for (const [k, acc] of contractAcc.entries()) {
    contractStats[k] = finalizeBucket(k, acc.samples, acc.wins, acc.baselineSum);
  }
  const marketStats: Record<string, LearnedStatBucket> = {};
  for (const [k, acc] of marketAcc.entries()) {
    marketStats[k] = finalizeBucket(k, acc.samples, acc.wins, acc.baselineSum);
  }

  const nextState: TrainingModelState = {
    version: 1,
    generation: (currentState?.generation ?? 0) + 1,
    updatedAt: nowIso,
    totalTicksAnalyzed:
      (currentState?.totalTicksAnalyzed ?? 0) + Math.max(0, Math.round(ticksAnalyzedAdded)),
    totalFeedbackTrades: feedback.length,
    totalSavedRulesLearned: rulesLearned,
    clauseStats,
    contractStats,
    marketStats,
    insightsEn: [],
    insightsSi: [],
    providerUsed: "deterministic_inbuilt",
  };

  const insights = buildDeterministicTrainingInsights(nextState);
  nextState.insightsEn = insights.insightsEn;
  nextState.insightsSi = insights.insightsSi;
  return nextState;
}

export function buildDeterministicTrainingInsights(
  state: TrainingModelState
): { insightsEn: string[]; insightsSi: string[] } {
  const insightsEn: string[] = [];
  const insightsSi: string[] = [];

  const rankedClauses = Object.values(state.clauseStats)
    .filter((b) => b.samples > 0)
    .sort((a, b) => b.edgePct - a.edgePct);
  if (rankedClauses.length > 0) {
    const best = rankedClauses[0];
    const worst = rankedClauses[rankedClauses.length - 1];
    insightsEn.push(
      `Top clause family: ${formatClauseKindLabel(best.key)} (${best.edgePct >= 0 ? "+" : ""}${best.edgePct.toFixed(2)}% vs base, weight ${best.weight.toFixed(2)}x).`
    );
    insightsSi.push(
      `හොඳම clause වර්ගය: ${formatClauseKindLabel(best.key)} (${best.edgePct >= 0 ? "+" : ""}${best.edgePct.toFixed(2)}% edge, weight ${best.weight.toFixed(2)}x).`
    );
    if (worst.key !== best.key && worst.edgePct < 0) {
      insightsEn.push(
        `Weakest clause family: ${formatClauseKindLabel(worst.key)} (${worst.edgePct.toFixed(2)}% vs base) — down-weighted to ${worst.weight.toFixed(2)}x.`
      );
      insightsSi.push(
        `දුර්වලම clause වර්ගය: ${formatClauseKindLabel(worst.key)} (${worst.edgePct.toFixed(2)}%) — weight ${worst.weight.toFixed(2)}x ලෙස අඩු කළා.`
      );
    }
  }

  const rankedMarkets = Object.values(state.marketStats)
    .filter((b) => b.samples >= 15)
    .sort((a, b) => b.edgePct - a.edgePct);
  if (rankedMarkets.length > 0) {
    const topM = rankedMarkets[0];
    insightsEn.push(
      `Strongest market edge: ${topM.key} (${topM.edgePct >= 0 ? "+" : ""}${topM.edgePct.toFixed(2)}% vs base, ${topM.samples} eff. samples).`
    );
    insightsSi.push(
      `වැඩිම edge තියෙන market එක: ${topM.key} (${topM.edgePct >= 0 ? "+" : ""}${topM.edgePct.toFixed(2)}%).`
    );
  }

  if (state.totalFeedbackTrades > 0) {
    insightsEn.push(
      `Incorporated ${state.totalFeedbackTrades} live trade outcome(s) at 3x learning weight.`
    );
    insightsSi.push(
      `Live trade results ${state.totalFeedbackTrades}ක් 3x බරකින් model එකට එකතු කළා.`
    );
  } else {
    insightsEn.push(
      "Note: Deriv synthetic indices are pseudo-random; always validate auto-discovered rules on Demo first."
    );
    insightsSi.push(
      "සටහන: Auto-discovered rules Demo account එකේ මුලින් test කරන්න."
    );
  }

  return { insightsEn, insightsSi };
}

/**
 * Optionally enriches deterministic training insights via Groq when configured.
 */
export async function enrichTrainingInsightsWithGroq(
  state: TrainingModelState,
  aiProviders?: readonly AIProviderEntry[]
): Promise<TrainingModelState> {
  if (!aiProviders || aiProviders.length === 0) return state;
  const groq = aiProviders.find(
    (p) => p.provider === "groq" && p.enabled && p.apiKey.trim().length > 0
  );
  if (!groq) return state;

  const model = groq.model || DEFAULT_AI_MODELS.groq;
  const topClauses = Object.values(state.clauseStats)
    .sort((a, b) => b.edgePct - a.edgePct)
    .slice(0, 4)
    .map((c) => `${formatClauseKindLabel(c.key)}:${c.edgePct >= 0 ? "+" : ""}${c.edgePct}% (w=${c.weight})`)
    .join(", ");
  const topMarkets = Object.values(state.marketStats)
    .sort((a, b) => b.edgePct - a.edgePct)
    .slice(0, 4)
    .map((m) => `${m.key}:${m.edgePct >= 0 ? "+" : ""}${m.edgePct}%`)
    .join(", ");

  const prompt = `Summarize this Over/Under rule-mining model state concisely in JSON.
Generation: #${state.generation} | Rules learned: ${state.totalSavedRulesLearned} | Live trades: ${state.totalFeedbackTrades}
Top clauses: ${topClauses || "none"}
Top markets: ${topMarkets || "none"}
Return JSON: {"insightEn": "<=30 words honest risk-aware summary", "insightSi": "<=25 words in Sinhala"}`;

  const tryCall = async (targetModel: string): Promise<string> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${groq.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: targetModel,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "You are a quantitative Deriv synthetic-index risk analyst. Respond ONLY in valid JSON.",
            },
            { role: "user", content: prompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = json.choices?.[0]?.message?.content;
      if (!text) throw new Error("Empty response");
      return cleanJsonText(text);
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let raw = "";
    try {
      raw = await tryCall(model);
    } catch {
      const fallback = GROQ_FALLBACK_MODELS.find((m) => m !== model);
      if (!fallback) throw new Error("Groq unavailable");
      raw = await tryCall(fallback);
    }
    const parsed = JSON.parse(raw) as {
      insightEn?: string;
      insightSi?: string;
    };
    const nextEn = [...state.insightsEn];
    const nextSi = [...state.insightsSi];
    if (parsed.insightEn?.trim()) nextEn.unshift(parsed.insightEn.trim());
    if (parsed.insightSi?.trim()) nextSi.unshift(parsed.insightSi.trim());
    return {
      ...state,
      insightsEn: nextEn.slice(0, 5),
      insightsSi: nextSi.slice(0, 5),
      providerUsed: "groq",
    };
  } catch {
    return state;
  }
}

interface AtomicCandidate {
  text: string;
  kind: TrainingClauseKind;
  requiredTicks: number;
  /** Used to avoid contradictory/redundant clause combinations */
  conflictKey: string;
  /** Precomputed boolean mask over valid evaluation indices [startIdx .. endIdx] */
  hits: Uint8Array;
}

function buildPrefixCounts(digits: readonly number[]): Int32Array[] {
  const n = digits.length;
  const prefix: Int32Array[] = Array.from({ length: 10 }, () => new Int32Array(n + 1));
  for (let i = 0; i < n; i++) {
    const d = digits[i];
    for (let dig = 0; dig < 10; dig++) {
      prefix[dig][i + 1] = prefix[dig][i] + (d === dig ? 1 : 0);
    }
  }
  return prefix;
}

function regimeMatchesCount(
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
 * Mines new candidate rules on a strict walk-forward split:
 * - First 65% of ticks = In-Sample Train slice (atomic selection + combination)
 * - Last 35% of ticks  = Out-of-Sample Validation slice (unseen verification)
 * Uses O(1) prefix sums for rolling window regimes and respects learned clause weights
 * from `TrainingModelState`.
 */
export function discoverRulesFromTicks(
  params: RuleDiscoveryParams
): RuleDiscoveryResult {
  const {
    symbol,
    digits,
    contracts = [
      "Over0",
      "Over1",
      "Over2",
      "Over3",
      "Under6",
      "Under7",
      "Under8",
      "Under9",
    ],
    durationTicks = 1,
    modelState,
    existingRuleIds,
    minTrainTrades = 14,
    minValTrades = 7,
    maxResultsPerMarket = 3,
  } = params;

  const safeDur = Math.max(1, Math.round(durationTicks));
  const n = digits.length;
  const maxEvalEnd = n - safeDur;

  if (maxEvalEnd < 80) {
    return {
      symbol,
      tickCount: n,
      trainEndIndex: 0,
      candidatesTested: 0,
      discoveries: [],
    };
  }

  // Require at least 100 ticks of warmup (or 1000 if plenty of ticks exist)
  const use1000Window = n >= 1500;
  const startIdx = use1000Window ? 999 : Math.min(99, Math.max(6, Math.floor(n * 0.1)));
  const evalLen = maxEvalEnd - startIdx;
  if (evalLen < 60) {
    return {
      symbol,
      tickCount: n,
      trainEndIndex: startIdx,
      candidatesTested: 0,
      discoveries: [],
    };
  }

  // Strict 65% / 35% walk-forward split inside evaluable range
  const trainCount = Math.floor(evalLen * 0.65);
  const trainEndOffset = trainCount; // offsets [0 .. trainEndOffset-1] are train, [trainEndOffset .. evalLen-1] are val
  const prefix = buildPrefixCounts(digits);

  // Build atomic clause pool matching RuleAnalyzer grammar verbatim
  const atomics: AtomicCandidate[] = [];

  const pushAtomic = (
    text: string,
    kind: TrainingClauseKind,
    requiredTicks: number,
    conflictKey: string,
    pred: (idx: number) => boolean
  ) => {
    const hits = new Uint8Array(evalLen);
    let total = 0;
    for (let o = 0; o < evalLen; o++) {
      if (pred(startIdx + o)) {
        hits[o] = 1;
        total++;
      }
    }
    // Skip clauses that are virtually empty or fire on nearly every tick
    if (total < minTrainTrades || total > evalLen * 0.85) return;
    atomics.push({ text, kind, requiredTicks, conflictKey, hits });
  };

  // 1) d0==d[-k] (k=1..5)
  for (let k = 1; k <= 5; k++) {
    pushAtomic(`d0==d[-${k}]`, "DIGIT_EQ_OFFSET", k + 1, `eq_${k}`, (i) => {
      return digits[i] === digits[i - k];
    });
  }

  // 2) d[-k]=x (k=0..4, x=0..9)
  for (let k = 0; k <= 4; k++) {
    for (let x = 0; x <= 9; x++) {
      pushAtomic(`d[-${k}]=${x}`, "DIGIT_AT_OFFSET", k + 1, `pos_${k}`, (i) => {
        return digits[i - k] === x;
      });
    }
  }

  // 3) d[-k] even|odd (k=0..3)
  for (let k = 0; k <= 3; k++) {
    pushAtomic(`d[-${k}] even`, "DIGIT_PARITY", k + 1, `pos_${k}`, (i) => {
      return digits[i - k] % 2 === 0;
    });
    pushAtomic(`d[-${k}] odd`, "DIGIT_PARITY", k + 1, `pos_${k}`, (i) => {
      return digits[i - k] % 2 === 1;
    });
  }

  // 4) (d0+d1)%10=r (r=0..9)
  for (let r = 0; r <= 9; r++) {
    pushAtomic(`(d0+d1)%10=${r}`, "DIGIT_SUM_MOD10", 2, "sum_0_1", (i) => {
      return (digits[i] + digits[i - 1]) % 10 === r;
    });
  }

  // 5) Ns in Wt zero|low|high (O(1) via prefix sums)
  const windows: Array<{ w: number; regimes: Array<"zero" | "low" | "high"> }> = [
    { w: 30, regimes: ["zero", "low", "high"] },
    { w: 100, regimes: ["low", "high"] },
  ];
  if (use1000Window) {
    windows.push({ w: 1000, regimes: ["low", "high"] });
  }
  for (const { w, regimes } of windows) {
    for (let d = 0; d <= 9; d++) {
      for (const regime of regimes) {
        pushAtomic(
          `${d}s in ${w}t ${regime}`,
          "WINDOW_DIGIT_REGIME",
          w,
          `win_${d}_${w}`,
          (i) => {
            const count = prefix[d][i + 1] - prefix[d][i + 1 - w];
            return regimeMatchesCount(count, w, regime);
          }
        );
      }
    }
  }

  let candidatesTested = 0;
  const allDiscovered: DiscoveredRuleCandidate[] = [];
  const marketWeight = modelState?.marketStats[symbol]?.weight ?? 1.0;

  for (const contractName of contracts) {
    const spec = OVER_UNDER_CONTRACTS[contractName];
    if (!spec) continue;
    const basePct = spec.baselineWinPct;
    const profitMult = CONTRACT_EST_PAYOUT_PROFIT_MULT[contractName];
    const contractWeight = modelState?.contractStats[contractName]?.weight ?? 1.0;

    // Precompute settlement outcomes over evalLen
    const outcomes = new Uint8Array(evalLen);
    for (let o = 0; o < evalLen; o++) {
      const exitDigit = digits[startIdx + o + safeDur];
      outcomes[o] = evaluateOverUnderOutcome(
        spec.contractType,
        spec.barrier,
        exitDigit
      )
        ? 1
        : 0;
    }

    // Score atomic clauses strictly on TRAIN slice
    const scoredAtomics: Array<{
      atom: AtomicCandidate;
      trainTrades: number;
      trainWinPct: number;
      rankScore: number;
    }> = [];

    for (const atom of atomics) {
      let trN = 0;
      let trW = 0;
      for (let o = 0; o < trainEndOffset; o++) {
        if (atom.hits[o]) {
          trN++;
          trW += outcomes[o];
        }
      }
      if (trN < minTrainTrades) continue;
      const trWin = (trW / trN) * 100;
      const edge = trWin - basePct;
      const kindWeight = modelState?.clauseStats[atom.kind]?.weight ?? 1.0;
      const rankScore = edge * kindWeight * Math.sqrt(Math.min(120, trN) / 30);
      scoredAtomics.push({ atom, trainTrades: trN, trainWinPct: trWin, rankScore });
    }

    scoredAtomics.sort((a, b) => b.rankScore - a.rankScore);
    // Keep diverse top atoms (at most 2 from same conflictKey, cap pool at 16)
    const topAtoms: AtomicCandidate[] = [];
    const conflictCount = new Map<string, number>();
    for (const s of scoredAtomics) {
      const c = conflictCount.get(s.atom.conflictKey) ?? 0;
      if (c >= 2) continue;
      conflictCount.set(s.atom.conflictKey, c + 1);
      topAtoms.push(s.atom);
      if (topAtoms.length >= 16) break;
    }

    const evaluateCombo = (combo: AtomicCandidate[]) => {
      candidatesTested++;
      let trN = 0;
      let trW = 0;
      let vaN = 0;
      let vaW = 0;
      for (let o = 0; o < evalLen; o++) {
        let ok = true;
        for (let j = 0; j < combo.length; j++) {
          if (!combo[j].hits[o]) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        if (o < trainEndOffset) {
          trN++;
          trW += outcomes[o];
        } else {
          vaN++;
          vaW += outcomes[o];
        }
      }

      if (trN < minTrainTrades || vaN < minValTrades) return;

      const trWin = (trW / trN) * 100;
      const vaWin = (vaW / vaN) * 100;
      const trEdge = trWin - basePct;
      const vaEdge = vaWin - basePct;

      // Require positive edge in BOTH train AND unseen validation
      if (trEdge <= 0.5 || vaEdge <= 0.2) return;

      const vaLosses = vaN - vaW;
      const estValPnl = Number((vaW * profitMult - vaLosses * 1.0).toFixed(2));
      const decayPct = Number((vaWin - trWin).toFixed(2));

      // Canonical ordering of clauses avoids duplicate A & B vs B & A
      const orderedRuleText = combo
        .map((a) => a.text)
        .sort((a, b) => a.localeCompare(b))
        .join(" & ");

      const parsed = parseTradingRule({
        market: symbol,
        contract: contractName,
        ruleText: orderedRuleText,
        metrics: {
          days1to60Trades: trN,
          days1to60WinPct: Number(trWin.toFixed(2)),
          days61to90Trades: vaN,
          days61to90WinPct: Number(vaWin.toFixed(2)),
          days61to90PnlUsd: estValPnl,
        },
      });
      if (!parsed.valid) return;
      if (existingRuleIds?.has(parsed.id)) return;

      const avgClauseWeight =
        combo.reduce(
          (sum, a) => sum + (modelState?.clauseStats[a.kind]?.weight ?? 1.0),
          0
        ) / combo.length;

      const stabilityBonus = decayPct >= -2 ? 1.15 : decayPct >= -5 ? 1.0 : 0.85;
      const modelConfidenceScore = Number(
        clamp(
          50 +
            vaEdge * 5.2 * avgClauseWeight * marketWeight * contractWeight * stabilityBonus +
            (estValPnl > 0 ? Math.min(18, estValPnl * 1.4) : estValPnl * 0.6),
          10,
          99
        ).toFixed(1)
      );

      const saved = buildSavedTradingRule({
        parsed,
        analysis: analyzeRuleDeterministic(parsed),
        active: false,
        source: "ai_auto_trained",
      });

      allDiscovered.push({
        rule: saved,
        trainTrades: trN,
        trainWinPct: Number(trWin.toFixed(2)),
        trainEdgePct: Number(trEdge.toFixed(2)),
        valTrades: vaN,
        valWinPct: Number(vaWin.toFixed(2)),
        valEdgePct: Number(vaEdge.toFixed(2)),
        decayPct,
        estValPnlUsd: estValPnl,
        modelConfidenceScore,
      });
    };

    // 2-clause combinations from top atoms
    for (let i = 0; i < topAtoms.length; i++) {
      for (let j = i + 1; j < topAtoms.length; j++) {
        if (topAtoms[i].conflictKey === topAtoms[j].conflictKey) continue;
        evaluateCombo([topAtoms[i], topAtoms[j]]);
      }
    }

    // 3-clause combinations from top 8 atoms (bounded compute, fast in browser)
    const triLimit = Math.min(8, topAtoms.length);
    for (let i = 0; i < triLimit; i++) {
      for (let j = i + 1; j < triLimit; j++) {
        if (topAtoms[i].conflictKey === topAtoms[j].conflictKey) continue;
        for (let k = j + 1; k < triLimit; k++) {
          if (
            topAtoms[k].conflictKey === topAtoms[i].conflictKey ||
            topAtoms[k].conflictKey === topAtoms[j].conflictKey
          ) {
            continue;
          }
          evaluateCombo([topAtoms[i], topAtoms[j], topAtoms[k]]);
        }
      }
    }
  }

  // Deduplicate by deterministic rule ID and pick top ranked
  const bestById = new Map<string, DiscoveredRuleCandidate>();
  for (const d of allDiscovered) {
    const prev = bestById.get(d.rule.id);
    if (!prev || d.modelConfidenceScore > prev.modelConfidenceScore) {
      bestById.set(d.rule.id, d);
    }
  }

  const ranked = Array.from(bestById.values())
    .sort((a, b) => {
      if (b.estValPnlUsd !== a.estValPnlUsd) {
        // Favor positive out-of-sample P&L strongly alongside confidence score
        const aScore = a.modelConfidenceScore + (a.estValPnlUsd > 0 ? 12 : 0);
        const bScore = b.modelConfidenceScore + (b.estValPnlUsd > 0 ? 12 : 0);
        if (Math.abs(bScore - aScore) > 0.5) return bScore - aScore;
        return b.estValPnlUsd - a.estValPnlUsd;
      }
      return b.modelConfidenceScore - a.modelConfidenceScore;
    })
    .slice(0, maxResultsPerMarket);

  return {
    symbol,
    tickCount: n,
    trainEndIndex: startIdx + trainEndOffset,
    candidatesTested,
    discoveries: ranked,
  };
}

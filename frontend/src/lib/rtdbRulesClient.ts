import { get, ref, remove, set, update } from "firebase/database";
import type {
  SavedTradingRule,
  TradeFeedbackRecord,
  TrainingModelState,
  TrainingRunLog,
} from "@profithub/shared";
import { initBrowserRtdb, type FirebaseWebConfig } from "@/lib/firebaseClient";

const RTDB_RULES_PATH = "ou_rules";
const RTDB_TRAINING_STATE_PATH = "ou_training_state";
const RTDB_TRAINING_RUNS_PATH = "ou_training_runs";
const RTDB_TRADE_FEEDBACK_PATH = "ou_trade_feedback";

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

function normalizeLoadedRule(raw: Partial<SavedTradingRule>): SavedTradingRule | null {
  if (!raw || !raw.id || !raw.market || !raw.contract || !raw.ruleText) {
    return null;
  }
  const now = new Date().toISOString();
  return {
    id: raw.id,
    market: raw.market,
    contract: raw.contract,
    contractType: raw.contractType ?? "DIGITOVER",
    barrier: typeof raw.barrier === "number" ? raw.barrier : 0,
    ruleText: raw.ruleText,
    clauses: Array.isArray(raw.clauses) ? raw.clauses : [],
    requiredTicks: typeof raw.requiredTicks === "number" ? raw.requiredTicks : 1,
    metrics: raw.metrics ?? {},
    valid: raw.valid !== false,
    parseErrors: Array.isArray(raw.parseErrors) ? raw.parseErrors : [],
    analysis: {
      score: raw.analysis?.score ?? 50,
      verdict: raw.analysis?.verdict ?? "MODERATE",
      baselineWinPct: raw.analysis?.baselineWinPct ?? 90,
      edgeDays1to60Pct: raw.analysis?.edgeDays1to60Pct ?? null,
      edgeDays61to90Pct: raw.analysis?.edgeDays61to90Pct ?? null,
      winRateDecayPct: raw.analysis?.winRateDecayPct ?? null,
      summaryEn: raw.analysis?.summaryEn ?? "",
      summarySi: raw.analysis?.summarySi ?? "",
      clauseExplanationsEn: Array.isArray(raw.analysis?.clauseExplanationsEn)
        ? raw.analysis!.clauseExplanationsEn
        : [],
      riskWarningsEn: Array.isArray(raw.analysis?.riskWarningsEn)
        ? raw.analysis!.riskWarningsEn
        : [],
      providerUsed: raw.analysis?.providerUsed ?? "deterministic_inbuilt",
      ...(raw.analysis?.modelUsed ? { modelUsed: raw.analysis.modelUsed } : {}),
    },
    active: Boolean(raw.active),
    source: raw.source ?? "csv_preset",
    createdAt: raw.createdAt ?? now,
    updatedAt: raw.updatedAt ?? now,
  };
}

export async function loadSavedRulesFromRtdb(
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; rules: SavedTradingRule[]; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return {
      ok: false,
      rules: [],
      error: "Firebase Realtime Database is not configured.",
    };
  }
  try {
    const snapshot = await get(ref(db, RTDB_RULES_PATH));
    if (!snapshot.exists()) {
      return { ok: true, rules: [] };
    }
    const val = snapshot.val() as Record<string, Partial<SavedTradingRule>> | null;
    if (!val || typeof val !== "object") {
      return { ok: true, rules: [] };
    }
    const rules: SavedTradingRule[] = [];
    for (const item of Object.values(val)) {
      const norm = normalizeLoadedRule(item);
      if (norm) rules.push(norm);
    }
    rules.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      if (b.analysis.score !== a.analysis.score) {
        return b.analysis.score - a.analysis.score;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    return { ok: true, rules };
  } catch (err) {
    return {
      ok: false,
      rules: [],
      error: err instanceof Error ? err.message : "Failed to load rules from RTDB.",
    };
  }
}

export async function saveRuleToRtdb(
  rule: SavedTradingRule,
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return {
      ok: false,
      error: "Firebase Realtime Database is not configured.",
    };
  }
  try {
    const payload = stripUndefinedDeep({
      ...rule,
      updatedAt: new Date().toISOString(),
    });
    await set(ref(db, `${RTDB_RULES_PATH}/${rule.id}`), payload);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to save rule to RTDB.",
    };
  }
}

export async function saveRulesBatchToRtdb(
  rules: readonly SavedTradingRule[],
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; count: number; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return {
      ok: false,
      count: 0,
      error: "Firebase Realtime Database is not configured.",
    };
  }
  if (rules.length === 0) return { ok: true, count: 0 };
  try {
    const updates: Record<string, unknown> = {};
    const now = new Date().toISOString();
    for (const rule of rules) {
      updates[rule.id] = stripUndefinedDeep({
        ...rule,
        updatedAt: now,
      });
    }
    await update(ref(db, RTDB_RULES_PATH), updates);
    return { ok: true, count: rules.length };
  } catch (err) {
    return {
      ok: false,
      count: 0,
      error: err instanceof Error ? err.message : "Failed to save rules batch to RTDB.",
    };
  }
}

export async function toggleRuleActiveInRtdb(
  ruleId: string,
  active: boolean,
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return {
      ok: false,
      error: "Firebase Realtime Database is not configured.",
    };
  }
  try {
    await update(ref(db, `${RTDB_RULES_PATH}/${ruleId}`), {
      active,
      updatedAt: new Date().toISOString(),
    });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to update rule state.",
    };
  }
}

export async function deleteRuleFromRtdb(
  ruleId: string,
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return {
      ok: false,
      error: "Firebase Realtime Database is not configured.",
    };
  }
  try {
    await remove(ref(db, `${RTDB_RULES_PATH}/${ruleId}`));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to delete rule from RTDB.",
    };
  }
}

export async function loadTrainingStateFromRtdb(
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; state: TrainingModelState | null; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return { ok: false, state: null, error: "Firebase RTDB not configured." };
  }
  try {
    const snap = await get(ref(db, RTDB_TRAINING_STATE_PATH));
    if (!snap.exists()) return { ok: true, state: null };
    const val = snap.val() as Partial<TrainingModelState> | null;
    if (!val || typeof val.generation !== "number") {
      return { ok: true, state: null };
    }
    return {
      ok: true,
      state: {
        version: 1,
        generation: val.generation,
        updatedAt: val.updatedAt ?? new Date().toISOString(),
        totalTicksAnalyzed: val.totalTicksAnalyzed ?? 0,
        totalFeedbackTrades: val.totalFeedbackTrades ?? 0,
        totalSavedRulesLearned: val.totalSavedRulesLearned ?? 0,
        clauseStats: val.clauseStats ?? {},
        contractStats: val.contractStats ?? {},
        marketStats: val.marketStats ?? {},
        insightsEn: Array.isArray(val.insightsEn) ? val.insightsEn : [],
        insightsSi: Array.isArray(val.insightsSi) ? val.insightsSi : [],
        providerUsed: val.providerUsed ?? "deterministic_inbuilt",
      },
    };
  } catch (err) {
    return {
      ok: false,
      state: null,
      error: err instanceof Error ? err.message : "Failed to load training state.",
    };
  }
}

export async function saveTrainingStateToRtdb(
  state: TrainingModelState,
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return { ok: false, error: "Firebase RTDB not configured." };
  }
  try {
    await set(ref(db, RTDB_TRAINING_STATE_PATH), stripUndefinedDeep(state));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to save training state.",
    };
  }
}

export async function loadTrainingRunsFromRtdb(
  limit = 20,
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; runs: TrainingRunLog[]; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return { ok: false, runs: [], error: "Firebase RTDB not configured." };
  }
  try {
    const snap = await get(ref(db, RTDB_TRAINING_RUNS_PATH));
    if (!snap.exists()) return { ok: true, runs: [] };
    const val = snap.val() as Record<string, TrainingRunLog> | null;
    if (!val || typeof val !== "object") return { ok: true, runs: [] };
    const runs = Object.values(val)
      .filter((r): r is TrainingRunLog => Boolean(r && r.id && r.timestamp))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, limit);
    return { ok: true, runs };
  } catch (err) {
    return {
      ok: false,
      runs: [],
      error: err instanceof Error ? err.message : "Failed to load training runs.",
    };
  }
}

export async function saveTrainingRunToRtdb(
  run: TrainingRunLog,
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return { ok: false, error: "Firebase RTDB not configured." };
  }
  try {
    await set(ref(db, `${RTDB_TRAINING_RUNS_PATH}/${run.id}`), stripUndefinedDeep(run));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to save training run.",
    };
  }
}

export async function loadTradeFeedbackFromRtdb(
  limit = 400,
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; items: TradeFeedbackRecord[]; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return { ok: false, items: [], error: "Firebase RTDB not configured." };
  }
  try {
    const snap = await get(ref(db, RTDB_TRADE_FEEDBACK_PATH));
    if (!snap.exists()) return { ok: true, items: [] };
    const val = snap.val() as Record<string, TradeFeedbackRecord> | null;
    if (!val || typeof val !== "object") return { ok: true, items: [] };
    const items = Object.values(val)
      .filter((f): f is TradeFeedbackRecord => Boolean(f && f.id && f.symbol))
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, limit);
    return { ok: true, items };
  } catch (err) {
    return {
      ok: false,
      items: [],
      error: err instanceof Error ? err.message : "Failed to load trade feedback.",
    };
  }
}

export async function saveTradeFeedbackBatchToRtdb(
  items: readonly TradeFeedbackRecord[],
  config?: FirebaseWebConfig | null
): Promise<{ ok: boolean; count: number; error?: string }> {
  const db = initBrowserRtdb(config);
  if (!db) {
    return { ok: false, count: 0, error: "Firebase RTDB not configured." };
  }
  if (items.length === 0) return { ok: true, count: 0 };
  try {
    const updates: Record<string, unknown> = {};
    for (const item of items) {
      const safeKey = item.id.replace(/[.#$/[\]]/g, "_");
      updates[safeKey] = stripUndefinedDeep({ ...item, id: safeKey });
    }
    await update(ref(db, RTDB_TRADE_FEEDBACK_PATH), updates);
    return { ok: true, count: items.length };
  } catch (err) {
    return {
      ok: false,
      count: 0,
      error: err instanceof Error ? err.message : "Failed to save trade feedback.",
    };
  }
}

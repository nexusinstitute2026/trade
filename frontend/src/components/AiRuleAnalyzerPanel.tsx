"use client";

import React, { useMemo, useState } from "react";
import {
  ALL_OVER_UNDER_CONTRACT_NAMES,
  analyzeRuleDeterministic,
  analyzeRuleWithOptionalAI,
  buildSavedTradingRule,
  formatClauseKindLabel,
  getPresetSavedRules,
  OVER_UNDER_MARKETS,
  parseCsvRules,
  parseTradingRule,
  type AIProviderEntry,
  type DiscoveredRuleCandidate,
  type OverUnderContractName,
  type RuleAIAnalysis,
  type SavedTradingRule,
  type TrainingModelState,
  type TrainingRunLog,
} from "@profithub/shared";
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Cpu,
  Database,
  FileSpreadsheet,
  FolderOpen,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  XCircle,
  Zap,
} from "lucide-react";

interface AiRuleAnalyzerPanelProps {
  savedRules: SavedTradingRule[];
  rtdbLoading: boolean;
  rtdbConnected: boolean;
  rtdbError: string | null;
  aiProviders: AIProviderEntry[];
  isSi: boolean;
  onSaveRule: (rule: SavedTradingRule) => Promise<boolean>;
  onSaveRulesBatch: (rules: SavedTradingRule[]) => Promise<boolean>;
  onToggleRuleActive: (ruleId: string, active: boolean) => Promise<void>;
  onDeleteRule: (ruleId: string) => Promise<void>;
  onRefreshRules: () => Promise<void>;
  // Auto-Trainer & Rule Discovery props
  trainingState: TrainingModelState | null;
  trainingRuns: TrainingRunLog[];
  trainingRunning: boolean;
  trainingProgress: string | null;
  autoTrainEnabled: boolean;
  autoTrainIntervalMin: number;
  autoTrainSaveDiscovered: boolean;
  autoTrainMarketScope: string;
  autoTrainTickCount: number;
  autoTrainDurationTicks: number;
  feedbackCount: number;
  latestDiscoveries: DiscoveredRuleCandidate[];
  onToggleAutoTrain: (enabled: boolean) => void;
  onChangeAutoTrainIntervalMin: (min: number) => void;
  onToggleAutoTrainSaveDiscovered: (val: boolean) => void;
  onChangeAutoTrainMarketScope: (scope: string) => void;
  onChangeAutoTrainTickCount: (n: number) => void;
  onChangeAutoTrainDurationTicks: (n: number) => void;
  onRunTrainNow: () => Promise<void>;
  onSyncFeedbackNow: () => Promise<void>;
}

type AnalyzerTab = "SINGLE" | "CSV" | "LIBRARY" | "TRAINER";

function verdictBadgeClasses(verdict: RuleAIAnalysis["verdict"]): string {
  switch (verdict) {
    case "STRONG":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
    case "MODERATE":
      return "border-cyan-500/40 bg-cyan-500/15 text-cyan-300";
    case "CAUTION":
      return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    case "AVOID":
      return "border-rose-500/40 bg-rose-500/15 text-rose-300";
  }
}

function contractBadgeClasses(contract: OverUnderContractName): string {
  return contract.startsWith("Over")
    ? "border-cyan-500/35 bg-cyan-500/10 text-cyan-300"
    : "border-indigo-500/35 bg-indigo-500/10 text-indigo-300";
}

const SAMPLE_RULE_EXAMPLES = [
  {
    label: "1HZ100V Under7 (+15.4)",
    market: "1HZ100V",
    contract: "Under7" as OverUnderContractName,
    rule: "3s in 100t low & 4s in 30t zero & 8s in 100t low",
  },
  {
    label: "JD10 Over3 (+34.21)",
    market: "JD10",
    contract: "Over3" as OverUnderContractName,
    rule: "0s in 1000t low & 6s in 100t low & 7s in 30t zero",
  },
  {
    label: "R_25 Over3 (+20.05)",
    market: "R_25",
    contract: "Over3" as OverUnderContractName,
    rule: "d[-2]=8 & d[-4]=1 & hourUTC=19",
  },
];

export function AiRuleAnalyzerPanel({
  savedRules,
  rtdbLoading,
  rtdbConnected,
  rtdbError,
  aiProviders,
  isSi,
  onSaveRule,
  onSaveRulesBatch,
  onToggleRuleActive,
  onDeleteRule,
  onRefreshRules,
  trainingState,
  trainingRuns,
  trainingRunning,
  trainingProgress,
  autoTrainEnabled,
  autoTrainIntervalMin,
  autoTrainSaveDiscovered,
  autoTrainMarketScope,
  autoTrainTickCount,
  autoTrainDurationTicks,
  feedbackCount,
  latestDiscoveries,
  onToggleAutoTrain,
  onChangeAutoTrainIntervalMin,
  onToggleAutoTrainSaveDiscovered,
  onChangeAutoTrainMarketScope,
  onChangeAutoTrainTickCount,
  onChangeAutoTrainDurationTicks,
  onRunTrainNow,
  onSyncFeedbackNow,
}: AiRuleAnalyzerPanelProps) {
  const [tab, setTab] = useState<AnalyzerTab>("SINGLE");

  // Single rule inputs
  const [market, setMarket] = useState<string>("1HZ100V");
  const [contract, setContract] = useState<OverUnderContractName>("Under7");
  const [ruleText, setRuleText] = useState<string>(
    "3s in 100t low & 4s in 30t zero & 8s in 100t low"
  );
  const [d1Trades, setD1Trades] = useState<string>("");
  const [d1Win, setD1Win] = useState<string>("");
  const [d61Trades, setD61Trades] = useState<string>("");
  const [d61Win, setD61Win] = useState<string>("");
  const [d61Pnl, setD61Pnl] = useState<string>("");

  const [analyzingSingle, setAnalyzingSingle] = useState(false);
  const [analyzedSingle, setAnalyzedSingle] = useState<SavedTradingRule | null>(
    () => {
      const parsed = parseTradingRule({
        market: "1HZ100V",
        contract: "Under7",
        ruleText: "3s in 100t low & 4s in 30t zero & 8s in 100t low",
        metrics: {
          days1to60Trades: 1512,
          days1to60WinPct: 75.0,
          days61to90Trades: 721,
          days61to90WinPct: 72.95,
          days61to90PnlUsd: 15.4,
        },
      });
      return buildSavedTradingRule({
        parsed,
        analysis: analyzeRuleDeterministic(parsed),
        active: false,
        source: "ai_analyzer",
      });
    }
  );
  const [actionMsg, setActionMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [savingRule, setSavingRule] = useState(false);

  // CSV analyzer inputs
  const [csvInput, setCsvInput] = useState<string>("");
  const [csvResults, setCsvResults] = useState<SavedTradingRule[]>([]);
  const [batchSaving, setBatchSaving] = useState(false);

  // Library filters
  const [libSearch, setLibSearch] = useState("");
  const [libMarket, setLibMarket] = useState<string>("ALL");
  const [libContract, setLibContract] = useState<string>("ALL");
  const [libVerdict, setLibVerdict] = useState<string>("ALL");
  const [libSource, setLibSource] = useState<string>("ALL");
  const [libActiveOnly, setLibActiveOnly] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const activeCount = useMemo(
    () => savedRules.filter((r) => r.active).length,
    [savedRules]
  );

  const buildOptionalMetrics = () => {
    const parseNum = (v: string): number | undefined => {
      const trimmed = v.trim();
      if (!trimmed) return undefined;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : undefined;
    };
    return {
      days1to60Trades: parseNum(d1Trades),
      days1to60WinPct: parseNum(d1Win),
      days61to90Trades: parseNum(d61Trades),
      days61to90WinPct: parseNum(d61Win),
      days61to90PnlUsd: parseNum(d61Pnl),
    };
  };

  const handleAnalyzeSingle = async () => {
    setAnalyzingSingle(true);
    setActionMsg(null);
    try {
      const parsed = parseTradingRule({
        market,
        contract,
        ruleText,
        metrics: buildOptionalMetrics(),
      });
      const analysis = await analyzeRuleWithOptionalAI(parsed, aiProviders);
      const built = buildSavedTradingRule({
        parsed,
        analysis,
        active: false,
        source: "ai_analyzer",
      });
      setAnalyzedSingle(built);
    } finally {
      setAnalyzingSingle(false);
    }
  };

  const handleSaveSingle = async (activate: boolean) => {
    if (!analyzedSingle || !analyzedSingle.valid) return;
    setSavingRule(true);
    setActionMsg(null);
    try {
      const toSave: SavedTradingRule = {
        ...analyzedSingle,
        active: activate,
        updatedAt: new Date().toISOString(),
      };
      const ok = await onSaveRule(toSave);
      setAnalyzedSingle(toSave);
      setActionMsg({
        ok,
        text: ok
          ? activate
            ? isSi
              ? "Rule විශ්ලේෂණය කර Active ලෙස Firebase RTDB හි සුරකින ලදී!"
              : "Rule analyzed, activated, and saved to Firebase RTDB!"
            : isSi
              ? "Rule Firebase RTDB Library හි සුරකින ලදී."
              : "Rule saved to Firebase RTDB Library."
          : isSi
            ? "Firebase RTDB වෙත සුරැකීම අසාර්ථක විය."
            : "Failed to save rule to Firebase RTDB.",
      });
    } finally {
      setSavingRule(false);
    }
  };

  const handleAnalyzeCsv = (rawText?: string) => {
    const text = rawText ?? csvInput;
    setActionMsg(null);
    const parsedRows = parseCsvRules(text);
    const built = parsedRows.map((parsed) =>
      buildSavedTradingRule({
        parsed,
        analysis: analyzeRuleDeterministic(parsed),
        active: false,
        source: "ai_analyzer",
      })
    );
    setCsvResults(built);
    if (built.length === 0) {
      setActionMsg({
        ok: false,
        text: isSi
          ? "වලංගු CSV පේළි හමු නොවීය."
          : "No CSV rule rows detected.",
      });
    }
  };

  const handleCsvFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvInput(text);
    handleAnalyzeCsv(text);
    e.target.value = "";
  };

  const handleBatchSaveCsv = async (onlyPositivePnl: boolean, activate: boolean) => {
    const validRows = csvResults.filter((r) => {
      if (!r.valid) return false;
      if (onlyPositivePnl) {
        return (r.metrics.days61to90PnlUsd ?? -1) > 0;
      }
      return true;
    });
    if (validRows.length === 0) {
      setActionMsg({
        ok: false,
        text: isSi
          ? "සුරැකීමට ගැලපෙන වලංගු rules නැත."
          : "No matching valid rules to save.",
      });
      return;
    }
    setBatchSaving(true);
    setActionMsg(null);
    try {
      const payload = validRows.map((r) => ({
        ...r,
        active: activate,
        updatedAt: new Date().toISOString(),
      }));
      const ok = await onSaveRulesBatch(payload);
      setActionMsg({
        ok,
        text: ok
          ? `${payload.length} rule(s) ${activate ? "activated & " : ""}saved to Firebase RTDB!`
          : "Failed to save CSV rules to Firebase RTDB.",
      });
    } finally {
      setBatchSaving(false);
    }
  };

  const handlePreImportPresetToRtdb = async () => {
    setBatchSaving(true);
    setActionMsg(null);
    try {
      const preset = getPresetSavedRules();
      const ok = await onSaveRulesBatch(preset);
      setActionMsg({
        ok,
        text: ok
          ? `Imported ${preset.length} preset CSV rules into Firebase RTDB!`
          : "Failed to import preset rules into Firebase RTDB.",
      });
    } finally {
      setBatchSaving(false);
    }
  };

  const filteredLibrary = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return savedRules.filter((r) => {
      if (libActiveOnly && !r.active) return false;
      if (libMarket !== "ALL" && r.market !== libMarket) return false;
      if (libContract !== "ALL" && r.contract !== libContract) return false;
      if (libVerdict !== "ALL" && r.analysis.verdict !== libVerdict) return false;
      if (libSource !== "ALL" && r.source !== libSource) return false;
      if (
        q &&
        !r.market.toLowerCase().includes(q) &&
        !r.contract.toLowerCase().includes(q) &&
        !r.ruleText.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [savedRules, libSearch, libMarket, libContract, libVerdict, libSource, libActiveOnly]);

  const handleToggleLibraryRule = async (rule: SavedTradingRule) => {
    setTogglingId(rule.id);
    try {
      await onToggleRuleActive(rule.id, !rule.active);
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div className="rounded-xl border border-cyan-500/25 bg-[#0b101b] p-4 space-y-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/35 bg-cyan-500/15 text-cyan-300">
            <Brain className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                {isSi
                  ? "Inbuilt AI Rule Analyzer & Firebase Rule Library"
                  : "Inbuilt AI Rule Analyzer & Firebase Rule Library"}
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                  rtdbConnected
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                    : "border-amber-500/35 bg-amber-500/10 text-amber-300"
                }`}
              >
                <Database className="h-2.5 w-2.5" />
                <span>
                  {rtdbLoading
                    ? "RTDB Syncing..."
                    : rtdbConnected
                      ? `RTDB: ${savedRules.length} saved · ${activeCount} active`
                      : "RTDB Disconnected"}
                </span>
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {isSi
                ? "Rule text හෝ CSV table ඇතුළත් කර AI විශ්ලේෂණය ලබාගෙන, කෙලින්ම active rule ලෙස Firebase RTDB හි සුරකින්න."
                : "Analyze rule syntax or CSV backtest tables with inbuilt AI, add directly as active live rules, and reuse across sessions from Firebase RTDB."}
            </p>
          </div>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.08] bg-[#070a12] p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab("SINGLE")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition ${
              tab === "SINGLE"
                ? "bg-cyan-500/20 text-cyan-300"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isSi ? "Rule විශ්ලේෂකය" : "Single Rule"}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("CSV")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition ${
              tab === "CSV"
                ? "bg-cyan-500/20 text-cyan-300"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>{isSi ? "CSV Table" : "CSV Table"}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("LIBRARY")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition ${
              tab === "LIBRARY"
                ? "bg-emerald-500/20 text-emerald-300"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>
              {isSi ? "Saved Library" : "Saved Library"} ({savedRules.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab("TRAINER")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition ${
              tab === "TRAINER"
                ? "bg-purple-500/20 text-purple-300"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>
              {isSi ? "Auto-Train" : "Auto-Train"}
              {trainingState?.generation ? ` G${trainingState.generation}` : ""}
            </span>
            {autoTrainEnabled && (
              <span className="h-1.5 w-1.5 rounded-full bg-purple-400 animate-pulse" />
            )}
          </button>
        </div>
      </div>

      {rtdbError && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>{rtdbError}</span>
        </div>
      )}

      {actionMsg && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] ${
            actionMsg.ok
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/35 bg-rose-500/10 text-rose-300"
          }`}
        >
          {actionMsg.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <XCircle className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{actionMsg.text}</span>
        </div>
      )}

      {/* TAB 1: SINGLE RULE ANALYZER */}
      {tab === "SINGLE" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12 text-xs">
            <label className="md:col-span-3 block">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">
                Market
              </span>
              <select
                value={market}
                onChange={(e) => setMarket(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-2 text-white focus:border-cyan-500/50 focus:outline-none"
              >
                {OVER_UNDER_MARKETS.map((m) => (
                  <option key={m.symbol} value={m.symbol}>
                    {m.symbol} — {m.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="md:col-span-2 block">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">
                Contract
              </span>
              <select
                value={contract}
                onChange={(e) =>
                  setContract(e.target.value as OverUnderContractName)
                }
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-2 text-white focus:border-cyan-500/50 focus:outline-none"
              >
                {ALL_OVER_UNDER_CONTRACT_NAMES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="md:col-span-7 block">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">
                Rule Expression (join clauses with &amp;)
              </span>
              <input
                type="text"
                value={ruleText}
                onChange={(e) => setRuleText(e.target.value)}
                placeholder="e.g. d0==d[-3] & 0s in 30t zero & hourUTC=8"
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#070a12] px-3 py-2 font-mono text-white placeholder:text-slate-600 focus:border-cyan-500/50 focus:outline-none"
              />
            </label>
          </div>

          {/* Quick Example Chips + Optional Backtest Metrics */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500">Examples:</span>
              {SAMPLE_RULE_EXAMPLES.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => {
                    setMarket(ex.market);
                    setContract(ex.contract);
                    setRuleText(ex.rule);
                  }}
                  className="rounded border border-white/[0.08] bg-[#070a12] px-2 py-0.5 text-[10px] text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-200"
                >
                  {ex.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={analyzingSingle}
              onClick={() => void handleAnalyzeSingle()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              <Brain className="h-3.5 w-3.5" />
              <span>
                {analyzingSingle
                  ? "Analyzing..."
                  : isSi
                    ? "AI විශ්ලේෂණය කරන්න"
                    : "Analyze Rule"}
              </span>
            </button>
          </div>

          {/* Optional Metrics Inputs (progressive disclosure) */}
          <details className="rounded-lg border border-white/[0.07] bg-[#070a12] px-3 py-2 text-[11px]">
            <summary className="cursor-pointer select-none font-medium text-slate-400 hover:text-slate-200">
              {isSi
                ? "+ අමතර Backtest අගයන් (Days 1–60 / Days 61–90)"
                : "+ Optional Backtest Overrides (Days 1–60 / Days 61–90)"}
            </summary>
            <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
              <input
                type="number"
                value={d1Trades}
                onChange={(e) => setD1Trades(e.target.value)}
                placeholder="D1-60 trades"
                className="rounded-lg border border-white/[0.07] bg-[#0b101b] px-2.5 py-1.5 text-white placeholder:text-slate-600 focus:outline-none"
              />
              <input
                type="number"
                step="0.01"
                value={d1Win}
                onChange={(e) => setD1Win(e.target.value)}
                placeholder="D1-60 win%"
                className="rounded-lg border border-white/[0.07] bg-[#0b101b] px-2.5 py-1.5 text-white placeholder:text-slate-600 focus:outline-none"
              />
              <input
                type="number"
                value={d61Trades}
                onChange={(e) => setD61Trades(e.target.value)}
                placeholder="D61-90 trades"
                className="rounded-lg border border-white/[0.07] bg-[#0b101b] px-2.5 py-1.5 text-white placeholder:text-slate-600 focus:outline-none"
              />
              <input
                type="number"
                step="0.01"
                value={d61Win}
                onChange={(e) => setD61Win(e.target.value)}
                placeholder="D61-90 win%"
                className="rounded-lg border border-white/[0.07] bg-[#0b101b] px-2.5 py-1.5 text-white placeholder:text-slate-600 focus:outline-none"
              />
              <input
                type="number"
                step="0.01"
                value={d61Pnl}
                onChange={(e) => setD61Pnl(e.target.value)}
                placeholder="D61-90 P&L $"
                className="col-span-2 rounded-lg border border-white/[0.07] bg-[#0b101b] px-2.5 py-1.5 text-white placeholder:text-slate-600 focus:outline-none sm:col-span-1"
              />
            </div>
          </details>

          {/* Instant AI Analysis Output Card (with SVG Radial Confidence Ring) */}
          {analyzedSingle && (
            <div className="rounded-xl border border-white/[0.08] bg-[#070a12] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {/* Radial Confidence Gauge */}
                  <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
                    <svg
                      viewBox="0 0 64 64"
                      className="h-14 w-14 -rotate-90"
                      aria-hidden="true"
                    >
                      <circle
                        cx="32"
                        cy="32"
                        r="26"
                        fill="none"
                        stroke="rgba(255,255,255,0.08)"
                        strokeWidth="6"
                      />
                      <circle
                        cx="32"
                        cy="32"
                        r="26"
                        fill="none"
                        stroke={
                          analyzedSingle.analysis.verdict === "STRONG"
                            ? "#34d399"
                            : analyzedSingle.analysis.verdict === "MODERATE"
                              ? "#22d3ee"
                              : analyzedSingle.analysis.verdict === "CAUTION"
                                ? "#fbbf24"
                                : "#f43f5e"
                        }
                        strokeWidth="6"
                        strokeDasharray={163.36}
                        strokeDashoffset={
                          163.36 * (1 - Math.min(100, Math.max(0, analyzedSingle.analysis.score)) / 100)
                        }
                        strokeLinecap="round"
                      />
                    </svg>
                    <span className="absolute font-mono text-sm font-bold text-white tabular-nums">
                      {analyzedSingle.analysis.score}
                    </span>
                  </div>

                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-white">
                        {analyzedSingle.market}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${contractBadgeClasses(
                          analyzedSingle.contract
                        )}`}
                      >
                        {analyzedSingle.contract} ({analyzedSingle.contractType}{" "}
                        {analyzedSingle.barrier})
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[11px] font-bold ${verdictBadgeClasses(
                          analyzedSingle.analysis.verdict
                        )}`}
                      >
                        {analyzedSingle.analysis.verdict}
                      </span>
                      <span className="rounded border border-white/[0.08] bg-[#0b101b] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                        {analyzedSingle.analysis.providerUsed === "groq"
                          ? `Groq (${analyzedSingle.analysis.modelUsed ?? "AI"})`
                          : "Inbuilt AI"}
                      </span>
                    </div>
                    <div className="truncate font-mono text-xs text-cyan-200">
                      {analyzedSingle.ruleText}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!analyzedSingle.valid || savingRule}
                    onClick={() => void handleSaveSingle(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0b101b] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/40 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isSi ? "Library හි සුරකින්න" : "Save to Library"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!analyzedSingle.valid || savingRule}
                    onClick={() => void handleSaveSingle(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>
                      {isSi
                        ? "Active Rule ලෙස එක් කර සුරකින්න"
                        : "Add as Active Rule & Save to Firebase"}
                    </span>
                  </button>
                </div>
              </div>

              {/* Metrics Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 text-center text-[11px] tabular-nums">
                <div className="rounded-lg bg-[#0b101b] p-2">
                  <div className="text-[10px] text-slate-500">Tick Buffer</div>
                  <div className="font-mono font-bold text-white">
                    {analyzedSingle.requiredTicks} ticks
                  </div>
                </div>
                <div className="rounded-lg bg-[#0b101b] p-2">
                  <div className="text-[10px] text-slate-500">Base Win %</div>
                  <div className="font-mono font-bold text-slate-200">
                    {analyzedSingle.analysis.baselineWinPct}%
                  </div>
                </div>
                <div className="rounded-lg bg-[#0b101b] p-2">
                  <div className="text-[10px] text-slate-500">D1-60 Edge</div>
                  <div
                    className={`font-mono font-bold ${
                      (analyzedSingle.analysis.edgeDays1to60Pct ?? 0) >= 0
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }`}
                  >
                    {analyzedSingle.analysis.edgeDays1to60Pct !== null
                      ? `${analyzedSingle.analysis.edgeDays1to60Pct >= 0 ? "+" : ""}${analyzedSingle.analysis.edgeDays1to60Pct}%`
                      : "—"}
                  </div>
                </div>
                <div className="rounded-lg bg-[#0b101b] p-2">
                  <div className="text-[10px] text-slate-500">D61-90 Edge</div>
                  <div
                    className={`font-mono font-bold ${
                      (analyzedSingle.analysis.edgeDays61to90Pct ?? 0) >= 0
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }`}
                  >
                    {analyzedSingle.analysis.edgeDays61to90Pct !== null
                      ? `${analyzedSingle.analysis.edgeDays61to90Pct >= 0 ? "+" : ""}${analyzedSingle.analysis.edgeDays61to90Pct}%`
                      : "—"}
                  </div>
                </div>
                <div className="rounded-lg bg-[#0b101b] p-2">
                  <div className="text-[10px] text-slate-500">D61-90 P&amp;L</div>
                  <div
                    className={`font-mono font-bold ${
                      (analyzedSingle.metrics.days61to90PnlUsd ?? 0) >= 0
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }`}
                  >
                    {analyzedSingle.metrics.days61to90PnlUsd !== undefined
                      ? `${analyzedSingle.metrics.days61to90PnlUsd >= 0 ? "+" : ""}$${analyzedSingle.metrics.days61to90PnlUsd.toFixed(2)}`
                      : "—"}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.06] bg-[#0b101b] p-2.5 text-xs text-slate-200">
                {isSi
                  ? analyzedSingle.analysis.summarySi
                  : analyzedSingle.analysis.summaryEn}
              </div>

              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 text-[11px]">
                <div className="rounded-lg border border-white/[0.06] bg-[#0b101b] p-2.5 space-y-1">
                  <div className="font-semibold text-cyan-300">
                    Parsed Clauses ({analyzedSingle.clauses.length})
                  </div>
                  {analyzedSingle.clauses.length === 0 ? (
                    <div className="text-rose-400">
                      {analyzedSingle.parseErrors.join(" ")}
                    </div>
                  ) : (
                    <ul className="space-y-1 text-slate-300">
                      {analyzedSingle.clauses.map((c, idx) => (
                        <li key={`${c.raw}-${idx}`} className="flex items-start gap-1.5">
                          <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                          <span>
                            <span className="font-mono text-white">{c.raw}</span>{" "}
                            — {analyzedSingle.analysis.clauseExplanationsEn[idx]}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg border border-white/[0.06] bg-[#0b101b] p-2.5 space-y-1">
                  <div className="font-semibold text-amber-300">
                    AI Risk Notes ({analyzedSingle.analysis.riskWarningsEn.length})
                  </div>
                  {analyzedSingle.analysis.riskWarningsEn.length === 0 ? (
                    <div className="text-emerald-400">No major risk flags detected.</div>
                  ) : (
                    <ul className="space-y-1 text-amber-200/90">
                      {analyzedSingle.analysis.riskWarningsEn.map((w, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                          <span>{w}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CSV TABLE ANALYZER */}
      {tab === "CSV" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">
              Format:{" "}
              <span className="font-mono text-[11px] text-slate-300">
                market,contract,rule,days1-60 trades,days1-60 win%,days61-90 trades,days61-90 win%,days61-90 P&amp;L ($1)
              </span>
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#070a12] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-cyan-500/40">
                <Upload className="h-3.5 w-3.5" />
                <span>Upload .csv</span>
                <input
                  type="file"
                  accept=".csv,.txt"
                  onChange={(e) => void handleCsvFileUpload(e)}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                disabled={batchSaving}
                onClick={() => void handlePreImportPresetToRtdb()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-40"
              >
                <Database className="h-3.5 w-3.5" />
                <span>Import 152 Preset CSV Rules</span>
              </button>
            </div>
          </div>

          <textarea
            rows={5}
            value={csvInput}
            onChange={(e) => setCsvInput(e.target.value)}
            placeholder={`market,contract,rule,days1-60 trades,days1-60 win%,days61-90 trades,days61-90 win%,days61-90 P&L ($1)\n1HZ100V,Under7,3s in 100t low & 4s in 30t zero & 8s in 100t low,1512,75.0,721,72.95,15.4`}
            className="w-full rounded-xl border border-white/[0.08] bg-[#070a12] p-3 font-mono text-[11px] text-white placeholder:text-slate-600 focus:border-cyan-500/50 focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => handleAnalyzeCsv()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400"
            >
              <Brain className="h-3.5 w-3.5" />
              <span>Analyze CSV Table</span>
            </button>

            {csvResults.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={batchSaving}
                  onClick={() => void handleBatchSaveCsv(false, false)}
                  className="rounded-lg border border-white/[0.12] bg-[#070a12] px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-500/40 disabled:opacity-40"
                >
                  Save All Valid ({csvResults.filter((r) => r.valid).length})
                </button>
                <button
                  type="button"
                  disabled={batchSaving}
                  onClick={() => void handleBatchSaveCsv(true, true)}
                  className="rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
                >
                  Activate &amp; Save Positive P&amp;L (
                  {
                    csvResults.filter(
                      (r) => r.valid && (r.metrics.days61to90PnlUsd ?? -1) > 0
                    ).length
                  }
                  )
                </button>
              </div>
            )}
          </div>

          {csvResults.length > 0 && (
            <div className="max-h-72 overflow-auto rounded-xl border border-white/[0.08] bg-[#070a12]">
              <table className="w-full text-left text-[11px] tabular-nums">
                <thead className="sticky top-0 border-b border-white/[0.08] bg-[#0b101b] text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="p-2">Market</th>
                    <th className="p-2">Contract</th>
                    <th className="p-2">Rule</th>
                    <th className="p-2 text-right">D61-90 Win%</th>
                    <th className="p-2 text-right">P&amp;L</th>
                    <th className="p-2 text-center">AI Verdict</th>
                    <th className="p-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {csvResults.map((r, i) => (
                    <tr key={`${r.id}-${i}`} className="hover:bg-white/[0.02]">
                      <td className="p-2 font-mono font-bold text-white">
                        {r.market}
                      </td>
                      <td className="p-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${contractBadgeClasses(
                            r.contract
                          )}`}
                        >
                          {r.contract}
                        </span>
                      </td>
                      <td className="p-2 max-w-[260px] truncate font-mono text-[10px] text-slate-300">
                        {r.ruleText}
                        {!r.valid && (
                          <div className="text-rose-400">
                            {r.parseErrors.join(" ")}
                          </div>
                        )}
                      </td>
                      <td className="p-2 text-right font-mono text-slate-300">
                        {r.metrics.days61to90WinPct !== undefined
                          ? `${r.metrics.days61to90WinPct.toFixed(2)}%`
                          : "—"}
                      </td>
                      <td
                        className={`p-2 text-right font-mono font-semibold ${
                          (r.metrics.days61to90PnlUsd ?? 0) >= 0
                            ? "text-emerald-400"
                            : "text-rose-400"
                        }`}
                      >
                        {r.metrics.days61to90PnlUsd !== undefined
                          ? `${r.metrics.days61to90PnlUsd >= 0 ? "+" : ""}$${r.metrics.days61to90PnlUsd.toFixed(2)}`
                          : "—"}
                      </td>
                      <td className="p-2 text-center">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${verdictBadgeClasses(
                            r.analysis.verdict
                          )}`}
                        >
                          {r.analysis.verdict} ({r.analysis.score})
                        </span>
                      </td>
                      <td className="p-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={!r.valid}
                          onClick={() =>
                            void onSaveRule({
                              ...r,
                              active: true,
                              updatedAt: new Date().toISOString(),
                            })
                          }
                          className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-40"
                        >
                          Activate &amp; Save
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SAVED FIREBASE RULES LIBRARY */}
      {tab === "LIBRARY" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={libSearch}
                  onChange={(e) => setLibSearch(e.target.value)}
                  placeholder="Search rules..."
                  className="w-40 rounded-lg border border-white/[0.08] bg-[#070a12] py-1.5 pl-8 pr-2.5 text-white placeholder:text-slate-600 focus:outline-none"
                />
              </div>

              <select
                value={libMarket}
                onChange={(e) => setLibMarket(e.target.value)}
                className="rounded-lg border border-white/[0.08] bg-[#070a12] px-2 py-1.5 text-slate-200 focus:outline-none"
              >
                <option value="ALL">All Markets</option>
                {OVER_UNDER_MARKETS.map((m) => (
                  <option key={m.symbol} value={m.symbol}>
                    {m.symbol}
                  </option>
                ))}
              </select>

              <select
                value={libContract}
                onChange={(e) => setLibContract(e.target.value)}
                className="rounded-lg border border-white/[0.08] bg-[#070a12] px-2 py-1.5 text-slate-200 focus:outline-none"
              >
                <option value="ALL">All Contracts</option>
                {ALL_OVER_UNDER_CONTRACT_NAMES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={libVerdict}
                onChange={(e) => setLibVerdict(e.target.value)}
                className="rounded-lg border border-white/[0.08] bg-[#070a12] px-2 py-1.5 text-slate-200 focus:outline-none"
              >
                <option value="ALL">All Verdicts</option>
                <option value="STRONG">STRONG</option>
                <option value="MODERATE">MODERATE</option>
                <option value="CAUTION">CAUTION</option>
                <option value="AVOID">AVOID</option>
              </select>

              <select
                value={libSource}
                onChange={(e) => setLibSource(e.target.value)}
                className="rounded-lg border border-white/[0.08] bg-[#070a12] px-2 py-1.5 text-slate-200 focus:outline-none"
              >
                <option value="ALL">All Sources</option>
                <option value="ai_auto_trained">AUTO-AI</option>
                <option value="ai_analyzer">AI Analyzer</option>
                <option value="csv_preset">CSV Preset</option>
                <option value="manual">Manual</option>
              </select>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1.5 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={libActiveOnly}
                  onChange={(e) => setLibActiveOnly(e.target.checked)}
                  className="rounded border-slate-600 bg-[#0b101b] text-emerald-500"
                />
                <span>Active Only ({activeCount})</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              {savedRules.length === 0 && (
                <button
                  type="button"
                  disabled={batchSaving}
                  onClick={() => void handlePreImportPresetToRtdb()}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-40"
                >
                  <Database className="h-3 w-3" />
                  <span>Seed 152 Preset Rules</span>
                </button>
              )}
              <button
                type="button"
                disabled={rtdbLoading}
                onClick={() => void onRefreshRules()}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1.5 text-[11px] text-slate-300 transition hover:text-white disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${rtdbLoading ? "animate-spin" : ""}`}
                />
                <span>Reload</span>
              </button>
            </div>
          </div>

          {filteredLibrary.length === 0 ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#070a12] py-8 text-center text-xs text-slate-500">
              {rtdbLoading
                ? "Loading saved rules from Firebase RTDB..."
                : "No saved rules match your filters."}
            </div>
          ) : (
            <div className="max-h-80 overflow-auto rounded-xl border border-white/[0.08] bg-[#070a12]">
              <table className="w-full text-left text-[11px] tabular-nums">
                <thead className="sticky top-0 border-b border-white/[0.08] bg-[#0b101b] text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="p-2">Market / Contract</th>
                    <th className="p-2">Rule</th>
                    <th className="p-2 text-right">D61-90 Win% / P&amp;L</th>
                    <th className="p-2 text-center">AI</th>
                    <th className="p-2 text-right">Direct Reuse</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredLibrary.map((r) => (
                    <tr
                      key={r.id}
                      className={`hover:bg-white/[0.02] ${
                        r.active ? "bg-emerald-950/15" : ""
                      }`}
                    >
                      <td className="p-2 whitespace-nowrap">
                        <div className="font-mono font-bold text-white">
                          {r.market}
                        </div>
                        <span
                          className={`inline-block rounded border px-1.5 py-0.2 text-[10px] font-semibold ${contractBadgeClasses(
                            r.contract
                          )}`}
                        >
                          {r.contract}
                        </span>
                      </td>
                      <td className="p-2 max-w-[280px]">
                        <div className="truncate font-mono text-[10px] text-slate-200">
                          {r.ruleText}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                          <span>Req: {r.requiredTicks}t</span>
                          <span>·</span>
                          {r.source === "ai_auto_trained" ? (
                            <span className="rounded border border-purple-500/35 bg-purple-500/15 px-1 text-[9px] font-bold text-purple-300">
                              AUTO-AI
                            </span>
                          ) : (
                            <span>{r.source}</span>
                          )}
                        </div>
                      </td>
                      <td className="p-2 text-right whitespace-nowrap font-mono">
                        <div className="text-slate-300">
                          {r.metrics.days61to90WinPct !== undefined
                            ? `${r.metrics.days61to90WinPct.toFixed(2)}%`
                            : "—"}
                        </div>
                        <div
                          className={
                            (r.metrics.days61to90PnlUsd ?? 0) >= 0
                              ? "text-emerald-400"
                              : "text-rose-400"
                          }
                        >
                          {r.metrics.days61to90PnlUsd !== undefined
                            ? `${r.metrics.days61to90PnlUsd >= 0 ? "+" : ""}$${r.metrics.days61to90PnlUsd.toFixed(2)}`
                            : "—"}
                        </div>
                      </td>
                      <td className="p-2 text-center whitespace-nowrap">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${verdictBadgeClasses(
                            r.analysis.verdict
                          )}`}
                        >
                          {r.analysis.verdict} {r.analysis.score}
                        </span>
                      </td>
                      <td className="p-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={togglingId === r.id}
                            onClick={() => void handleToggleLibraryRule(r)}
                            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[10px] font-bold transition ${
                              r.active
                                ? "border border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                                : "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                            }`}
                          >
                            {r.active ? (
                              <>
                                <Square className="h-2.5 w-2.5" />
                                <span>Deactivate</span>
                              </>
                            ) : (
                              <>
                                <Play className="h-2.5 w-2.5" />
                                <span>Activate</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            title="Inspect in AI Analyzer"
                            onClick={() => {
                              setMarket(r.market);
                              setContract(r.contract);
                              setRuleText(r.ruleText);
                              setAnalyzedSingle(r);
                              setTab("SINGLE");
                            }}
                            className="rounded border border-white/[0.08] bg-[#0b101b] px-2 py-1 text-[10px] text-slate-300 hover:text-white"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            title="Delete from Firebase RTDB"
                            onClick={() => void onDeleteRule(r.id)}
                            className="rounded border border-rose-500/30 bg-rose-500/10 p-1 text-rose-300 hover:bg-rose-500/20"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: AUTO-TRAIN & NEW RULE DISCOVERY */}
      {tab === "TRAINER" && (
        <div className="space-y-3.5">
          {/* Model Status KPIs */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 text-xs">
            <div className="rounded-xl border border-purple-500/25 bg-purple-950/15 p-3">
              <div className="text-[10px] uppercase tracking-wider text-purple-300/80">
                Model Generation
              </div>
              <div className="mt-1 font-mono text-base font-bold text-white tabular-nums">
                Gen #{trainingState?.generation ?? 0}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-400">
                {trainingState?.providerUsed === "groq"
                  ? "Groq + Inbuilt"
                  : "Inbuilt Bayesian"}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#070a12] p-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Rules Learned
              </div>
              <div className="mt-1 font-mono text-base font-bold text-cyan-300 tabular-nums">
                {trainingState?.totalSavedRulesLearned ?? 0}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                Saved: {savedRules.length} ({savedRules.filter((r) => r.source === "ai_auto_trained").length} AI)
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#070a12] p-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Live Feedback (3x)
              </div>
              <div className="mt-1 font-mono text-base font-bold text-emerald-300 tabular-nums">
                {trainingState?.totalFeedbackTrades ?? feedbackCount}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                Synced to /ou_trade_feedback
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#070a12] p-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Ticks Analyzed
              </div>
              <div className="mt-1 font-mono text-base font-bold text-amber-300 tabular-nums">
                {(trainingState?.totalTicksAnalyzed ?? 0).toLocaleString()}
              </div>
              <div className="mt-0.5 truncate text-[10px] text-slate-500">
                {trainingState?.updatedAt
                  ? new Date(trainingState.updatedAt).toLocaleTimeString()
                  : "Not trained yet"}
              </div>
            </div>
          </div>

          {/* Trainer Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/[0.08] bg-[#070a12] p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={autoTrainMarketScope}
                onChange={(e) => onChangeAutoTrainMarketScope(e.target.value)}
                className="rounded-lg border border-white/[0.08] bg-[#0b101b] px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none"
              >
                <option value="ALL">All 19 Markets</option>
                {OVER_UNDER_MARKETS.map((m) => (
                  <option key={m.symbol} value={m.symbol}>
                    {m.symbol}
                  </option>
                ))}
              </select>

              <select
                value={autoTrainTickCount}
                onChange={(e) =>
                  onChangeAutoTrainTickCount(Number(e.target.value))
                }
                className="rounded-lg border border-white/[0.08] bg-[#0b101b] px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none"
              >
                <option value={1000}>1,000 ticks/mkt</option>
                <option value={2000}>2,000 ticks/mkt</option>
                <option value={3000}>3,000 ticks/mkt</option>
              </select>

              <select
                value={autoTrainDurationTicks}
                onChange={(e) =>
                  onChangeAutoTrainDurationTicks(Number(e.target.value))
                }
                className="rounded-lg border border-white/[0.08] bg-[#0b101b] px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none"
              >
                <option value={1}>1t Contract</option>
                <option value={5}>5t Contract</option>
              </select>

              <select
                value={autoTrainIntervalMin}
                onChange={(e) =>
                  onChangeAutoTrainIntervalMin(Number(e.target.value))
                }
                className="rounded-lg border border-white/[0.08] bg-[#0b101b] px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none"
              >
                <option value={15}>Every 15m</option>
                <option value={30}>Every 30m</option>
                <option value={60}>Every 60m</option>
              </select>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0b101b] px-2.5 py-1.5 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={autoTrainSaveDiscovered}
                  onChange={(e) =>
                    onToggleAutoTrainSaveDiscovered(e.target.checked)
                  }
                  className="rounded border-slate-600 bg-[#070a12] text-purple-500"
                />
                <span>{isSi ? "Auto-Save Rules" : "Auto-Save Rules"}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={trainingRunning}
                onClick={() => void onSyncFeedbackNow()}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#0b101b] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-cyan-500/40 disabled:opacity-50"
              >
                <Database className="h-3.5 w-3.5 text-cyan-400" />
                <span>{isSi ? "Sync Outcomes" : "Sync Outcomes"}</span>
              </button>

              <button
                type="button"
                disabled={trainingRunning}
                onClick={() => void onRunTrainNow()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/20 px-3 py-1.5 text-[11px] font-bold text-purple-200 transition hover:bg-purple-500/30 disabled:opacity-50"
              >
                <Zap
                  className={`h-3.5 w-3.5 ${trainingRunning ? "animate-pulse" : ""}`}
                />
                <span>
                  {trainingRunning
                    ? isSi
                      ? "Training..."
                      : "Training..."
                    : isSi
                      ? "Train & Discover Now"
                      : "Train & Discover Now"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onToggleAutoTrain(!autoTrainEnabled)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${
                  autoTrainEnabled
                    ? "bg-purple-500 text-slate-950 hover:bg-purple-400"
                    : "border border-purple-500/40 bg-purple-500/10 text-purple-300 hover:bg-purple-500/20"
                }`}
              >
                {autoTrainEnabled ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    <span>Auto-Train: ON</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    <span>Auto-Train: OFF</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {trainingProgress && (
            <div className="flex items-center gap-2 rounded-lg border border-purple-500/30 bg-purple-950/20 px-3 py-2 text-[11px] text-purple-200">
              <RefreshCw
                className={`h-3.5 w-3.5 shrink-0 ${trainingRunning ? "animate-spin" : ""}`}
              />
              <span>{trainingProgress}</span>
            </div>
          )}

          {/* Learned Insights & Clause Weights */}
          {trainingState && (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              <div className="lg:col-span-5 rounded-xl border border-white/[0.08] bg-[#070a12] p-3 space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-purple-300">
                  {isSi ? "AI ඉගෙනගත් තොරතුරු (Insights)" : "Learned Model Insights"}
                </div>
                {(isSi ? trainingState.insightsSi : trainingState.insightsEn).map(
                  (line, i) => (
                    <div key={i} className="text-[11px] text-slate-300 leading-relaxed">
                      • {line}
                    </div>
                  )
                )}
              </div>

              <div className="lg:col-span-7 rounded-xl border border-white/[0.08] bg-[#070a12] p-3 space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                  {isSi
                    ? "Clause Weights (Saved Rules + Live Trades)"
                    : "Learned Clause Family Weights"}
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {Object.values(trainingState.clauseStats)
                    .sort((a, b) => b.weight - a.weight)
                    .map((c) => {
                      const pct = Math.min(100, Math.max(8, (c.weight / 1.8) * 100));
                      return (
                        <div
                          key={c.key}
                          className="rounded-lg border border-white/[0.05] bg-[#0b101b] px-2.5 py-1.5"
                        >
                          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                            <span className="font-semibold text-white">
                              {formatClauseKindLabel(c.key)}
                            </span>
                            <span
                              className={
                                c.edgePct >= 0
                                  ? "text-emerald-400"
                                  : "text-rose-400"
                              }
                            >
                              {c.edgePct >= 0 ? "+" : ""}
                              {c.edgePct.toFixed(1)}% · {c.weight.toFixed(2)}x
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                            <div
                              className={`h-full rounded-full ${
                                c.weight >= 1.0 ? "bg-emerald-400" : "bg-amber-400"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            </div>
          )}

          {/* Newly Discovered Rules (Walk-Forward Validated) */}
          <div className="rounded-xl border border-white/[0.08] bg-[#070a12] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-white">
                {isSi
                  ? `සොයාගත් නව Rules (Train 65% / Val 35% Validated): ${latestDiscoveries.length}`
                  : `Discovered New Rules (65% Train / 35% Unseen Val): ${latestDiscoveries.length}`}
              </span>
              <span className="text-[10px] text-slate-500">
                {isSi
                  ? "Est P&L යනු $1 stake සඳහා approximate Payout ගණනයකි — Demo එකේ මුලින් test කරන්න."
                  : "Est P&L uses approximate Deriv $1 payout multipliers — always verify on Demo first."}
              </span>
            </div>

            {latestDiscoveries.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                {isSi
                  ? "තවම නව rules සොයාගෙන නැත — Train & Discover Now click කරන්න."
                  : "No newly discovered rules yet — click Train & Discover Now to mine live ticks."}
              </div>
            ) : (
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-left text-[11px] tabular-nums">
                  <thead className="sticky top-0 border-b border-white/[0.08] bg-[#0b101b] text-[10px] uppercase text-slate-400">
                    <tr>
                      <th className="p-2">Market / Contract</th>
                      <th className="p-2">Discovered Rule</th>
                      <th className="p-2 text-right">Train Win%</th>
                      <th className="p-2 text-right">Val Win% / Edge</th>
                      <th className="p-2 text-right">Est Val P&amp;L</th>
                      <th className="p-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {latestDiscoveries.map((d) => {
                      const alreadySaved = savedRules.some((r) => r.id === d.rule.id);
                      const isActive = savedRules.some(
                        (r) => r.id === d.rule.id && r.active
                      );
                      return (
                        <tr key={d.rule.id} className="hover:bg-white/[0.02]">
                          <td className="p-2 whitespace-nowrap">
                            <div className="font-mono font-bold text-white">
                              {d.rule.market}
                            </div>
                            <span
                              className={`inline-block rounded border px-1.5 py-0.2 text-[10px] font-semibold ${contractBadgeClasses(
                                d.rule.contract
                              )}`}
                            >
                              {d.rule.contract}
                            </span>
                          </td>
                          <td className="p-2 max-w-[260px]">
                            <div className="truncate font-mono text-[10px] text-purple-200">
                              {d.rule.ruleText}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Conf {d.modelConfidenceScore} · Decay{" "}
                              {d.decayPct >= 0 ? "+" : ""}
                              {d.decayPct}pp · Req {d.rule.requiredTicks}t
                            </div>
                          </td>
                          <td className="p-2 text-right whitespace-nowrap font-mono text-slate-300">
                            {d.trainWinPct.toFixed(1)}% ({d.trainTrades})
                          </td>
                          <td className="p-2 text-right whitespace-nowrap font-mono">
                            <span className="text-emerald-300 font-semibold">
                              {d.valWinPct.toFixed(1)}%
                            </span>{" "}
                            <span className="text-slate-500">
                              ({d.valTrades}) +{d.valEdgePct.toFixed(1)}%
                            </span>
                          </td>
                          <td
                            className={`p-2 text-right whitespace-nowrap font-mono font-bold ${
                              d.estValPnlUsd >= 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                            }`}
                          >
                            {d.estValPnlUsd >= 0 ? "+" : ""}$
                            {d.estValPnlUsd.toFixed(2)}
                          </td>
                          <td className="p-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {!alreadySaved && (
                                <button
                                  type="button"
                                  onClick={() => void onSaveRule(d.rule)}
                                  className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-[#0b101b] px-2 py-1 text-[10px] text-slate-200 hover:border-cyan-500/40"
                                >
                                  <Plus className="h-2.5 w-2.5" />
                                  <span>Save</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  if (alreadySaved) {
                                    void onToggleRuleActive(d.rule.id, !isActive);
                                  } else {
                                    void onSaveRule({
                                      ...d.rule,
                                      active: true,
                                      updatedAt: new Date().toISOString(),
                                    });
                                  }
                                }}
                                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[10px] font-bold transition ${
                                  isActive
                                    ? "border border-amber-500/40 bg-amber-500/15 text-amber-300"
                                    : "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                                }`}
                              >
                                {isActive ? "Active" : "Activate"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Training Run History (Persisted in Firebase RTDB /ou_training_runs) */}
          {trainingRuns.length > 0 && (
            <div className="rounded-xl border border-white/[0.08] bg-[#070a12] p-3 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Recent Firebase Training Runs ({trainingRuns.length})
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1">
                {trainingRuns.map((run) => (
                  <div
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#0b101b] px-2.5 py-1.5 font-mono text-[10px] tabular-nums"
                  >
                    <div className="flex items-center gap-2 min-w-0 truncate">
                      <span className="font-bold text-purple-300">
                        Gen #{run.generation}
                      </span>
                      <span className="text-slate-500">
                        {new Date(run.timestamp).toLocaleTimeString()}
                      </span>
                      <span className="text-slate-300">
                        {run.marketsScanned} mkts · {run.ticksAnalyzed.toLocaleString()}t ·{" "}
                        {run.discoveredCount} found ({run.savedCount} saved)
                      </span>
                    </div>
                    <span className="truncate text-emerald-300/90 max-w-[260px]">
                      {run.topRuleSummary}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

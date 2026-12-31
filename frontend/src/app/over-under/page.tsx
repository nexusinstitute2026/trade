"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  discoverRulesFromTicks,
  enrichTrainingInsightsWithGroq,
  evaluateAutoTradeEligibility,
  evaluateRuleOnTicks,
  extractLastDigit,
  matchesOver0Triple,
  matchesUnder9Triple,
  OVER_UNDER_MARKET_MAP,
  OVER_UNDER_MARKETS,
  trainModelFromEvidence,
  type AutoTradeEligibilityResult,
  type DiscoveredRuleCandidate,
  type OverUnderBotEval,
  type OverUnderBotId,
  type OverUnderContractName,
  type OverUnderMarketGroup,
  type OverUnderMarketSignal,
  type RuleEvaluationResult,
  type SavedTradingRule,
  type TradeFeedbackRecord,
  type TrainingModelState,
  type TrainingRunLog,
} from "@profithub/shared";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  FileBarChart2,
  Hash,
  History,
  Lock,
  Pause,
  Play,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Trophy,
  XCircle,
  Zap,
} from "lucide-react";
import { AiRuleAnalyzerPanel } from "@/components/AiRuleAnalyzerPanel";
import { ControlBar } from "@/components/ControlBar";
import { DerivAuthWidget } from "@/components/DerivAuthWidget";
import { SettingsModal } from "@/components/SettingsModal";
import { BotManager } from "@/components/BotManager";
import {
  OverUnderReportModal,
  type OverUnderTxReportItem,
} from "@/components/OverUnderReportModal";
import { useScannerEngine } from "@/hooks/useScannerEngine";
import { getTranslations } from "@/lib/i18n";
import {
  deleteRuleFromRtdb,
  loadSavedRulesFromRtdb,
  loadTradeFeedbackFromRtdb,
  loadTrainingRunsFromRtdb,
  loadTrainingStateFromRtdb,
  saveRulesBatchToRtdb,
  saveRuleToRtdb,
  saveTradeFeedbackBatchToRtdb,
  saveTrainingRunToRtdb,
  saveTrainingStateToRtdb,
  toggleRuleActiveInRtdb,
} from "@/lib/rtdbRulesClient";
import {
  fetchOverUnderDeepBacktest,
  fetchOverUnderLast10MinRanking,
  fetchTicksHistoryForTraining,
  type OverUnderDeepBacktest,
  type OverUnderLast10mEntry,
} from "@/lib/overUnderHistoryClient";
import {
  clearDerivOAuthSession,
  createDerivOtpWsUrl,
  handleDerivOAuthCallback,
  loadDerivOAuthSession,
  saveDerivOAuthSession,
  startDerivOAuthLogin,
  type DerivOAuthSession,
} from "@/lib/derivOAuth";
import {
  executeAndTrackDerivContract,
  executeBrowserDerivTrade,
  fetchDerivProfitTable,
  type BrowserTradeResult,
} from "@/lib/derivBrowserTrader";

type LiveTxRecord = OverUnderTxReportItem;

const REPORT_STORAGE_KEY = "profithub_ou_trade_report_v1";
const REPORT_MAX_RECORDS = 500;

interface TradeEntryMeta {
  pattern?: "AAB" | "BAA" | "MANUAL" | "DIRECT" | "CUSTOM_RULE";
  triple?: string;
  barrierPct30AtEntry?: number;
  wins10mAtEntry?: number;
  reason?: string;
  pipSize?: number;
  triggerSpot?: number;
  contractType?: "DIGITOVER" | "DIGITUNDER";
  barrier?: number;
  durationTicks?: number;
  contractName?: OverUnderContractName;
  ruleId?: string;
  ruleText?: string;
}

interface CustomRuleTickBuffer {
  digits: number[];
  epochs: number[];
  pipSize: number;
  lastPrice: number;
}

async function fetch1000TicksForCustomRuleMarket(
  symbol: string,
  appId: string
): Promise<CustomRuleTickBuffer> {
  const isNumericLegacyId = /^\d+$/.test(appId.trim());
  const endpoints = [
    "wss://api.derivws.com/trading/v1/options/ws/public",
    ...(isNumericLegacyId
      ? [`wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId.trim())}`]
      : []),
  ];
  let lastErr: Error | null = null;
  for (const url of endpoints) {
    try {
      return await new Promise<CustomRuleTickBuffer>((resolve, reject) => {
        const ws = new WebSocket(url);
        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error(`ticks_history timeout for ${symbol}`));
        }, 12_000);

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              ticks_history: symbol,
              adjust_start_time: 1,
              count: 1000,
              end: "latest",
              style: "ticks",
            })
          );
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as {
              error?: { message?: string };
              pip_size?: number;
              history?: { prices?: number[]; times?: number[] };
            };
            if (msg.error) {
              clearTimeout(timer);
              ws.close();
              reject(new Error(msg.error.message || "Deriv ticks_history error"));
              return;
            }
            if (msg.history?.prices && msg.history?.times) {
              clearTimeout(timer);
              ws.close();
              const pipSize =
                msg.pip_size ??
                OVER_UNDER_MARKET_MAP[symbol]?.defaultPipSize ??
                2;
              const prices = msg.history.prices;
              const times = msg.history.times;
              const len = Math.min(prices.length, times.length);
              const digits: number[] = [];
              const epochs: number[] = [];
              let lastPrice = 0;
              for (let i = 0; i < len; i++) {
                const quote = prices[i];
                const epoch = times[i];
                if (!Number.isFinite(quote) || !Number.isFinite(epoch)) continue;
                lastPrice = quote;
                digits.push(extractLastDigit(quote, pipSize));
                epochs.push(epoch);
              }
              resolve({
                digits: digits.slice(-1000),
                epochs: epochs.slice(-1000),
                pipSize,
                lastPrice,
              });
            }
          } catch (err) {
            clearTimeout(timer);
            ws.close();
            reject(err instanceof Error ? err : new Error("Invalid Deriv history"));
          }
        };

        ws.onerror = () => {
          clearTimeout(timer);
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error(`WebSocket failed for ${symbol}`));
        };
      });
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastErr ?? new Error(`Failed to fetch 1,000 ticks for ${symbol}`);
}

interface CycleAuditEntry {
  symbol: string;
  marketName: string;
  botId: OverUnderBotId;
  outcome: "ARMED" | "PURCHASED" | "SKIPPED" | "BLOCKED";
  reason: string;
}

interface ArmedCandidate {
  symbol: string;
  marketName: string;
  botId: OverUnderBotId;
  wins10m: number;
  barrierPct30: number;
  pipSize: number;
  state: "WATCHING" | "BUYING" | "OPEN" | "WON_LOCKED" | "LOSS" | "BANNED";
  lastPattern?: "AAB" | "BAA";
  lastTriple?: string;
}

const AUTO_SCAN_INTERVAL_SEC = 5 * 60;
const DEFAULT_WATCH_WINDOW_SEC = 60;
const LOSS_BAN_STORAGE_KEY = "profithub_ou_loss_bans_v1";
const LOSS_BAN_DURATION_KEY = "profithub_ou_loss_ban_minutes_v1";
const UNBAN_FOREVER_EXP = 8_640_000_000_000_000;

function formatBanExpiry(exp: number, nowMs: number): string {
  if (exp >= UNBAN_FOREVER_EXP - 1) return "UNTIL UNBAN";
  return formatRemainingMs(exp - nowMs);
}

function loadActiveLossBans(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(LOSS_BAN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const now = Date.now();
    const active: Record<string, number> = {};
    for (const [sym, exp] of Object.entries(parsed)) {
      if (typeof exp === "number" && exp > now) {
        active[sym] = exp;
      }
    }
    return active;
  } catch {
    return {};
  }
}

function saveLossBans(bans: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LOSS_BAN_STORAGE_KEY, JSON.stringify(bans));
  } catch {
    // ignore storage errors
  }
}

function formatRemainingMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

type BotFilter = "ALL" | "OVER_0" | "UNDER_9" | "TRIGGER_READY";
type WindowKey = "w30" | "w50" | "w100";

const GROUP_OPTIONS: Array<{ id: "ALL" | OverUnderMarketGroup; label: string }> = [
  { id: "ALL", label: "All Markets (19)" },
  { id: "VOLATILITY_1S", label: "Volatility (1s)" },
  { id: "VOLATILITY_STANDARD", label: "Volatility" },
  { id: "JUMP", label: "Jump Indices" },
  { id: "DAILY_RESET", label: "Daily Reset Indices" },
];

function triggerBadgeClasses(state: OverUnderBotEval["triggerState"]): string {
  if (state === "TRIGGER_READY") {
    return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
  }
  if (state === "ARMED_PAIR") {
    return "border-amber-500/40 bg-amber-500/15 text-amber-300";
  }
  return "border-white/[0.08] bg-[#070a12] text-slate-400";
}

function suitabilityBadgeClasses(
  suit: OverUnderBotEval["suitability"]
): string {
  if (suit === "FAVORABLE") {
    return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
  }
  if (suit === "AVOID") {
    return "border-rose-500/35 bg-rose-500/10 text-rose-300";
  }
  return "border-white/[0.08] bg-white/[0.03] text-slate-300";
}

function DigitDistributionChart({
  freq,
  windowLabel,
}: {
  freq: Record<number, number>;
  windowLabel: string;
}) {
  const maxVal = Math.max(18, ...Object.values(freq));
  return (
    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
      <div className="mb-2.5 flex items-center justify-between text-[11px]">
        <span className="font-medium text-slate-400">
          Digit Frequency ({windowLabel})
        </span>
        <span className="text-[10px] text-slate-500">
          10% random baseline
        </span>
      </div>
      <div className="grid grid-cols-10 gap-1.5 items-end h-28">
        {Array.from({ length: 10 }, (_, d) => {
          const pct = freq[d] ?? 10;
          const heightPct = Math.max(6, Math.min(100, (pct / maxVal) * 100));
          const isBarrier0 = d === 0;
          const isBarrier9 = d === 9;
          const barColor = isBarrier0
            ? pct <= 8
              ? "bg-emerald-500/70"
              : pct >= 13
                ? "bg-rose-500/80"
                : "bg-cyan-500/70"
            : isBarrier9
              ? pct <= 8
                ? "bg-emerald-500/70"
                : pct >= 13
                  ? "bg-rose-500/80"
                  : "bg-indigo-500/70"
              : "bg-slate-700/80";

          return (
            <div key={d} className="flex flex-col items-center gap-1 h-full justify-end">
              <span
                className={`text-[10px] tabular-nums ${
                  isBarrier0 || isBarrier9
                    ? "font-semibold text-white"
                    : "text-slate-500"
                }`}
              >
                {pct.toFixed(0)}%
              </span>
              <div className="flex w-full items-end h-20 rounded-sm bg-white/[0.02] overflow-hidden">
                <div
                  className={`w-full rounded-sm transition-all duration-300 ${barColor}`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>
              <span
                className={`inline-flex h-5 w-5 items-center justify-center rounded text-[11px] font-semibold tabular-nums ${
                  isBarrier0
                    ? "border border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
                    : isBarrier9
                      ? "border border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
                      : "text-slate-400"
                }`}
              >
                {d}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BotConditionCard({
  bot,
  isSi,
  selected,
  onSelect,
}: {
  bot: OverUnderBotEval;
  isSi: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const isOver0 = bot.botId === "OVER_0";
  const accentBorder = selected
    ? isOver0
      ? "border-cyan-500/50 ring-1 ring-cyan-500/20"
      : "border-indigo-500/50 ring-1 ring-indigo-500/20"
    : "border-white/[0.07] hover:border-white/[0.15]";

  const checkItem = (ok: boolean, label: string) => (
    <div
      className={`flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] font-mono ${
        ok
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border-white/[0.06] bg-[#0b101b] text-slate-500"
      }`}
    >
      {ok ? (
        <CheckCircle2 className="h-3 w-3 shrink-0" />
      ) : (
        <XCircle className="h-3 w-3 shrink-0 text-slate-600" />
      )}
      <span>{label}</span>
    </div>
  );

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full rounded-xl border bg-[#070a12] p-3.5 text-left transition ${accentBorder}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-white">
              {isOver0 ? "Over 0" : "Under 9"}
            </span>
            <span className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
              {bot.fileName}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {bot.contractType} · {isSi ? "බාධකය" : "Barrier"} {bot.prediction} ·{" "}
            {bot.durationTicks}t · ${bot.defaultStakeUsd}
          </div>
        </div>
        <div className="text-right">
          <div className="text-lg font-bold text-white tabular-nums">
            {bot.score}
          </div>
          <span
            className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${suitabilityBadgeClasses(
              bot.suitability
            )}`}
          >
            {bot.suitability}
          </span>
        </div>
      </div>

      {/* Exact XML Condition Clauses */}
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {checkItem(bot.checks.d1InRange, isOver0 ? "d1 ≤ 3" : "d1 ≥ 7")}
        {checkItem(bot.checks.d1EqualsD2, "d1 = d2")}
        {checkItem(bot.checks.d3InRange, isOver0 ? "d3 < 3" : "d3 > 7")}
      </div>

      {/* Barrier Frequency & Hit Rate */}
      <div className="mt-3 grid grid-cols-3 gap-1.5 text-center text-[11px]">
        <div className="rounded bg-[#0b101b] py-1.5">
          <div className="text-[10px] text-slate-500">
            d={bot.prediction} (30t)
          </div>
          <div className="font-semibold text-slate-200 tabular-nums">
            {bot.barrierPct30.toFixed(1)}%
          </div>
        </div>
        <div className="rounded bg-[#0b101b] py-1.5">
          <div className="text-[10px] text-slate-500">
            d={bot.prediction} (50t)
          </div>
          <div
            className={`font-semibold tabular-nums ${
              bot.barrierPct50 <= 8
                ? "text-emerald-400"
                : bot.barrierPct50 >= 13
                  ? "text-rose-400"
                  : "text-slate-200"
            }`}
          >
            {bot.barrierPct50.toFixed(1)}%
          </div>
        </div>
        <div className="rounded bg-[#0b101b] py-1.5">
          <div className="text-[10px] text-slate-500">Hit (50t)</div>
          <div
            className={`font-semibold tabular-nums ${
              bot.hitRate50 >= 92
                ? "text-emerald-400"
                : bot.hitRate50 < 88
                  ? "text-rose-400"
                  : "text-slate-200"
            }`}
          >
            {bot.hitRate50.toFixed(1)}%
          </div>
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
        <span
          className={`rounded border px-2 py-0.5 text-[10px] font-semibold uppercase ${triggerBadgeClasses(
            bot.triggerState
          )}`}
        >
          {bot.triggerState === "TRIGGER_READY"
            ? isSi
              ? "TRIGGER සක්‍රීයයි"
              : "Trigger Ready"
            : bot.triggerState === "ARMED_PAIR"
              ? isSi
                ? "යුගලය සූදානම්"
                : "Armed Pair"
              : isSi
                ? "නිරීක්ෂණය"
                : "Watching"}
        </span>
        <span className="truncate text-slate-400">
          {isSi ? bot.reasonsSi[0] : bot.reasonsEn[0]}
        </span>
      </div>
    </button>
  );
}

export default function OverUnderPage() {
  const {
    config,
    updateConfig,
    settings,
    saveSettings,
    bots,
    toggleBot,
    addCustomBot,
    runtimeMode,
    payload,
    sessionPnL,
    sessionStatus,
    resetSession,
    autoTrade,
    saveAutoTrade,
  } = useScannerEngine();

  const t = getTranslations(config.language);
  const isSi = config.language === "si";

  const [botFilter, setBotFilter] = useState<BotFilter>("ALL");
  const [groupFilter, setGroupFilter] = useState<"ALL" | OverUnderMarketGroup>(
    "ALL"
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [selectedBotId, setSelectedBotId] = useState<OverUnderBotId>("OVER_0");
  const [distWindow, setDistWindow] = useState<WindowKey>("w50");

  const [deepBacktest, setDeepBacktest] =
    useState<OverUnderDeepBacktest | null>(null);
  const [loadingBacktest, setLoadingBacktest] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);

  const [last10mEntries, setLast10mEntries] = useState<OverUnderLast10mEntry[]>(
    []
  );
  const [last10mMode, setLast10mMode] = useState<
    "COMBINED" | "OVER_0" | "UNDER_9"
  >("COMBINED");
  const [loadingLast10m, setLoadingLast10m] = useState(false);
  const [last10mScannedAt, setLast10mScannedAt] = useState<number | null>(null);

  const [stakeUsd, setStakeUsd] = useState<number>(0.35);
  const [executingTrade, setExecutingTrade] = useState(false);
  const [tradeResult, setTradeResult] = useState<BrowserTradeResult | null>(
    null
  );

  const [botManagerOpen, setBotManagerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Deriv OAuth session & live auto-trader state
  const [oauthSession, setOauthSession] = useState<DerivOAuthSession | null>(
    null
  );
  const [oauthLoading, setOauthLoading] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);

  const [autoEnabled, setAutoEnabled] = useState(false);
  const [autoMinTriggers, setAutoMinTriggers] = useState(9);
  const [autoMaxTradesPerCycle, setAutoMaxTradesPerCycle] = useState(10);
  const [autoWatchWindowSec, setAutoWatchWindowSec] = useState(
    DEFAULT_WATCH_WINDOW_SEC
  );
  const [autoEnforceBarrierFilter, setAutoEnforceBarrierFilter] = useState(true);
  const [autoRequireLiveTrigger, setAutoRequireLiveTrigger] = useState(true);
  const [autoRestartAfterWin, setAutoRestartAfterWin] = useState(true);
  const [nextAutoScanSec, setNextAutoScanSec] = useState(
    AUTO_SCAN_INTERVAL_SEC
  );
  const [cycleRunning, setCycleRunning] = useState(false);
  const [cycleAuditLog, setCycleAuditLog] = useState<CycleAuditEntry[]>([]);
  const [liveTxs, setLiveTxs] = useState<LiveTxRecord[]>([]);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportHydrated, setReportHydrated] = useState(false);
  const [syncingResults, setSyncingResults] = useState(false);
  const liveTxsRef = useRef<LiveTxRecord[]>([]);
  const syncingResultsRef = useRef(false);
  const [armedCandidates, setArmedCandidates] = useState<ArmedCandidate[]>([]);
  const [armedRemainingSec, setArmedRemainingSec] = useState(0);
  const [cyclePurchasesCount, setCyclePurchasesCount] = useState(0);
  const [watchTickCount, setWatchTickCount] = useState(0);
  const [watchBlocked30tCount, setWatchBlocked30tCount] = useState(0);
  const watchTickCountRef = useRef(0);
  const watchBlocked30tCountRef = useRef(0);
  const [lossBans, setLossBans] = useState<Record<string, number>>({});
  const [lossBanMinutes, setLossBanMinutes] = useState<number>(20);
  const [banClockMs, setBanClockMs] = useState(() => Date.now());
  const lossBansRef = useRef<Record<string, number>>({});
  const lossBanMinutesRef = useRef<number>(20);
  const pendingExitTrackersRef = useRef<
    Map<string, { txId: string; ticksLeft: number; pipSize: number }>
  >(new Map());

  // Inbuilt AI Rules & RTDB State + 1,000-Tick Custom Rule Engine
  const [savedRules, setSavedRules] = useState<SavedTradingRule[]>([]);
  const [rtdbLoading, setRtdbLoading] = useState(false);
  const [rtdbConnected, setRtdbConnected] = useState(false);
  const [rtdbError, setRtdbError] = useState<string | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<"MAIN" | "CUSTOM">("MAIN");

  // Auto-Trainer & Rule Discovery State (persisted to Firebase RTDB)
  const [trainingState, setTrainingState] = useState<TrainingModelState | null>(null);
  const [trainingRuns, setTrainingRuns] = useState<TrainingRunLog[]>([]);
  const [feedbackItems, setFeedbackItems] = useState<TradeFeedbackRecord[]>([]);
  const [latestDiscoveries, setLatestDiscoveries] = useState<DiscoveredRuleCandidate[]>([]);
  const [trainingRunning, setTrainingRunning] = useState(false);
  const [trainingProgress, setTrainingProgress] = useState<string | null>(null);
  const [autoTrainEnabled, setAutoTrainEnabled] = useState(false);
  const [autoTrainIntervalMin, setAutoTrainIntervalMin] = useState(30);
  const [autoTrainSaveDiscovered, setAutoTrainSaveDiscovered] = useState(true);
  const [autoTrainMarketScope, setAutoTrainMarketScope] = useState<string>("ALL");
  const [autoTrainTickCount, setAutoTrainTickCount] = useState(2000);
  const [autoTrainDurationTicks, setAutoTrainDurationTicks] = useState(1);

  const trainingRunningRef = useRef(false);
  const savedRulesRef = useRef<SavedTradingRule[]>([]);
  const trainingStateRef = useRef<TrainingModelState | null>(null);
  const feedbackItemsRef = useRef<TradeFeedbackRecord[]>([]);
  const syncedFeedbackIdsRef = useRef<Set<string>>(new Set());
  const [customRuleEvals, setCustomRuleEvals] = useState<
    Record<string, RuleEvaluationResult>
  >({});
  const [customBufferCounts, setCustomBufferCounts] = useState<
    Record<string, number>
  >({});
  const [customWsConnected, setCustomWsConnected] = useState(false);
  const [customAutoExecute, setCustomAutoExecute] = useState(false);
  const [customRuleDurationTicks, setCustomRuleDurationTicks] = useState(1);
  const [customRuleStakeUsd, setCustomRuleStakeUsd] = useState(0.35);
  const [customRuleMaxOpen, setCustomRuleMaxOpen] = useState(5);
  const [customRuleCooldownSec, setCustomRuleCooldownSec] = useState(10);
  const [customRuleLossBanMinutes, setCustomRuleLossBanMinutes] = useState(20);
  const [customRuleBans, setCustomRuleBans] = useState<Record<string, number>>({});
  const [customRuleAuditLog, setCustomRuleAuditLog] = useState<
    Array<{
      ruleId: string;
      symbol: string;
      contract: string;
      outcome: "PURCHASED" | "SKIPPED" | "BLOCKED" | "WIN" | "LOSS";
      reason: string;
      time: string;
    }>
  >([]);

  const customTickBuffersRef = useRef<Map<string, CustomRuleTickBuffer>>(
    new Map()
  );
  const customRuleWsRef = useRef<WebSocket | null>(null);
  const activeCustomRulesRef = useRef<SavedTradingRule[]>([]);
  const customAutoExecuteRef = useRef(false);
  const customRuleDurationRef = useRef(1);
  const customRuleStakeRef = useRef(0.35);
  const customRuleMaxOpenRef = useRef(5);
  const customRuleCooldownRef = useRef(10);
  const customRuleLossBanMinRef = useRef(20);
  const customRuleBansRef = useRef<Record<string, number>>({});
  const customRuleLastFireMsRef = useRef<Map<string, number>>(new Map());
  const lastCustomRuleTriggerEpochRef = useRef<Map<string, number>>(new Map());
  const inFlightCustomRuleRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    customRuleStakeRef.current = customRuleStakeUsd;
  }, [customRuleStakeUsd]);

  useEffect(() => {
    customRuleMaxOpenRef.current = customRuleMaxOpen;
  }, [customRuleMaxOpen]);

  useEffect(() => {
    customRuleCooldownRef.current = customRuleCooldownSec;
  }, [customRuleCooldownSec]);

  useEffect(() => {
    customRuleLossBanMinRef.current = customRuleLossBanMinutes;
    try {
      localStorage.setItem(
        "profithub_ou_custom_rule_ban_min_v1",
        String(customRuleLossBanMinutes)
      );
    } catch {
      // ignore
    }
  }, [customRuleLossBanMinutes]);

  useEffect(() => {
    customRuleBansRef.current = customRuleBans;
  }, [customRuleBans]);

  useEffect(() => {
    try {
      const savedMin = Number(
        localStorage.getItem("profithub_ou_custom_rule_ban_min_v1")
      );
      if (
        Number.isFinite(savedMin) &&
        (savedMin === -1 || savedMin === 0 || savedMin >= 1)
      ) {
        setCustomRuleLossBanMinutes(savedMin);
        customRuleLossBanMinRef.current = savedMin;
      }
      const raw = localStorage.getItem("profithub_ou_custom_rule_bans_v1");
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, number>;
        const now = Date.now();
        const active: Record<string, number> = {};
        for (const [k, exp] of Object.entries(parsed)) {
          if (typeof exp === "number" && exp > now) active[k] = exp;
        }
        setCustomRuleBans(active);
        customRuleBansRef.current = active;
      }
    } catch {
      // ignore
    }
  }, []);

  const saveCustomRuleBans = (bans: Record<string, number>) => {
    try {
      localStorage.setItem(
        "profithub_ou_custom_rule_bans_v1",
        JSON.stringify(bans)
      );
    } catch {
      // ignore
    }
  };

  const banCustomRuleOnLoss = useCallback(
    (ruleId: string, symbol: string, contract: string) => {
      const mins = customRuleLossBanMinRef.current;
      if (mins === 0) return;
      const isForever = mins === -1;
      const exp = isForever
        ? UNBAN_FOREVER_EXP
        : Date.now() + Math.max(1, mins) * 60_000;
      const next = { ...customRuleBansRef.current, [ruleId]: exp };
      customRuleBansRef.current = next;
      saveCustomRuleBans(next);
      setCustomRuleBans(next);
      setBanClockMs(Date.now());
      setCustomRuleAuditLog((prev) =>
        [
          {
            ruleId,
            symbol,
            contract,
            outcome: "BLOCKED" as const,
            reason: isForever
              ? "LOSS! Rule banned until you unban."
              : `LOSS! Rule banned for ${mins}m.`,
            time: new Date().toLocaleTimeString(),
          },
          ...prev,
        ].slice(0, 60)
      );
    },
    []
  );

  const openSymbolsRef = useRef<Set<string>>(new Set());
  const cycleWonSymbolsRef = useRef<Set<string>>(new Set());
  const cyclePurchasesCountRef = useRef(0);
  const cycleIdRef = useRef(0);
  const cycleRunningRef = useRef(false);
  const armedCandidatesRef = useRef<ArmedCandidate[]>([]);
  const armedExpiresAtRef = useRef(0);
  const digitBuffersRef = useRef<Map<string, number[]>>(new Map());
  const digitCounts30Ref = useRef<Map<string, number[]>>(new Map());
  const digitPipMapRef = useRef<Map<string, number>>(new Map());
  const liveTickWsRef = useRef<WebSocket | null>(null);
  const stakeUsdRef = useRef(stakeUsd);
  const autoMaxTradesPerCycleRef = useRef(autoMaxTradesPerCycle);
  const autoEnforceBarrierFilterRef = useRef(autoEnforceBarrierFilter);
  const autoRestartAfterWinRef = useRef(autoRestartAfterWin);
  const isSiRef = useRef(isSi);

  useEffect(() => {
    stakeUsdRef.current = stakeUsd;
  }, [stakeUsd]);

  useEffect(() => {
    autoEnforceBarrierFilterRef.current = autoEnforceBarrierFilter;
  }, [autoEnforceBarrierFilter]);

  useEffect(() => {
    autoRestartAfterWinRef.current = autoRestartAfterWin;
  }, [autoRestartAfterWin]);

  useEffect(() => {
    autoMaxTradesPerCycleRef.current = autoMaxTradesPerCycle;
  }, [autoMaxTradesPerCycle]);

  useEffect(() => {
    isSiRef.current = isSi;
  }, [isSi]);

  useEffect(() => {
    armedCandidatesRef.current = armedCandidates;
  }, [armedCandidates]);

  useEffect(() => {
    liveTxsRef.current = liveTxs;
  }, [liveTxs]);

  // Persist trade report history in localStorage (client-only hydrate to avoid mismatch)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(REPORT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LiveTxRecord[];
        if (Array.isArray(parsed)) {
          setLiveTxs(parsed.slice(0, REPORT_MAX_RECORDS));
        }
      }
    } catch {
      // ignore storage parse error
    } finally {
      setReportHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!reportHydrated) return;
    try {
      localStorage.setItem(
        REPORT_STORAGE_KEY,
        JSON.stringify(liveTxs.slice(0, REPORT_MAX_RECORDS))
      );
    } catch {
      // ignore quota errors
    }
  }, [liveTxs, reportHydrated]);

  useEffect(() => {
    const initial = loadActiveLossBans();
    lossBansRef.current = initial;
    setLossBans(initial);
    try {
      const savedMin = Number(localStorage.getItem(LOSS_BAN_DURATION_KEY));
      if (
        Number.isFinite(savedMin) &&
        (savedMin === -1 || savedMin >= 1)
      ) {
        lossBanMinutesRef.current = savedMin;
        setLossBanMinutes(savedMin);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    lossBanMinutesRef.current = lossBanMinutes;
    try {
      localStorage.setItem(LOSS_BAN_DURATION_KEY, String(lossBanMinutes));
    } catch {
      // ignore storage errors
    }
  }, [lossBanMinutes]);

  useEffect(() => {
    lossBansRef.current = lossBans;
  }, [lossBans]);

  // Periodically prune expired 20-min loss bans & update UI countdowns
  useEffect(() => {
    if (Object.keys(lossBans).length === 0) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setBanClockMs(now);
      let changed = false;
      const next: Record<string, number> = {};
      for (const [sym, exp] of Object.entries(lossBansRef.current)) {
        if (exp > now) {
          next[sym] = exp;
        } else {
          changed = true;
        }
      }
      if (changed) {
        lossBansRef.current = next;
        saveLossBans(next);
        setLossBans(next);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lossBans]);

  const banMarketOnLoss = useCallback(
    (symbol: string, marketName: string, botId: OverUnderBotId, source?: string) => {
      const mins = lossBanMinutesRef.current;
      const isForever = mins === -1;
      const expiresAt = isForever
        ? UNBAN_FOREVER_EXP
        : Date.now() + Math.max(1, mins) * 60_000;
      const next = { ...lossBansRef.current, [symbol]: expiresAt };
      lossBansRef.current = next;
      saveLossBans(next);
      setLossBans(next);
      setBanClockMs(Date.now());
      setArmedCandidates((prev) =>
        prev.map((c) => (c.symbol === symbol ? { ...c, state: "BANNED" } : c))
      );
      const durLabelSi = isForever
        ? "ඔබ Unban කරන තුරු"
        : `විනාඩි ${mins}ක්`;
      const durLabelEn = isForever
        ? "until you unban"
        : `for ${mins} min`;
      setCycleAuditLog((prev) =>
        [
          {
            symbol,
            marketName,
            botId,
            outcome: "BLOCKED" as const,
            reason: isSiRef.current
              ? `LOSS${source ? ` (${source})` : ""}! ${symbol} ${durLabelSi} බෑන් කර ඇත.`
              : `LOSS${source ? ` (${source})` : ""}! ${symbol} banned ${durLabelEn}.`,
          },
          ...prev,
        ].slice(0, 60)
      );
    },
    []
  );

  const syncOpenContractsFromDeriv = useCallback(async () => {
    if (syncingResultsRef.current) return;
    const hasOpenWithId = liveTxsRef.current.some(
      (t) => t.status === "OPEN" && typeof t.contractId === "number"
    );
    if (!hasOpenWithId) return;

    const activeAcc = oauthSession?.accounts.find(
      (a) => a.accountId === oauthSession.selectedAccountId
    );
    const hasOAuth = Boolean(oauthSession && activeAcc);
    const hasManualToken = Boolean(autoTrade.derivToken.trim());
    if (!hasOAuth && !hasManualToken) return;

    syncingResultsRef.current = true;
    setSyncingResults(true);
    try {
      let otpWsUrl: string | undefined;
      if (hasOAuth && oauthSession!.authMode === "pkce") {
        otpWsUrl = await createDerivOtpWsUrl(
          oauthSession!.accessToken,
          activeAcc!.accountId
        );
      }
      const tokenToUse =
        hasOAuth && oauthSession!.authMode === "legacy"
          ? activeAcc!.legacyToken || oauthSession!.accessToken
          : autoTrade.derivToken;

      const rows = await fetchDerivProfitTable({
        otpWsUrl,
        token: otpWsUrl ? undefined : tokenToUse,
        appId: settings.derivAppId,
        limit: 100,
      });
      const byId = new Map(rows.map((r) => [r.contractId, r]));
      const newlyWonSymbols: Array<{ symbol: string; marketName: string; botId: OverUnderBotId }> = [];
      const newlyLostSymbols: Array<{ symbol: string; marketName: string; botId: OverUnderBotId }> = [];

      setLiveTxs((prev) =>
        prev.map((tx) => {
          if (tx.status !== "OPEN" || !tx.contractId) return tx;
          const settled = byId.get(tx.contractId);
          if (!settled) return tx;

          const isCurrentCycle =
            tx.cycleId === undefined || tx.cycleId === cycleIdRef.current;
          if (isCurrentCycle) {
            openSymbolsRef.current.delete(tx.symbol);
            if (settled.won) {
              newlyWonSymbols.push({
                symbol: tx.symbol,
                marketName: tx.marketName,
                botId: tx.botId,
              });
            } else {
              newlyLostSymbols.push({
                symbol: tx.symbol,
                marketName: tx.marketName,
                botId: tx.botId,
              });
            }
          }

          return {
            ...tx,
            status: settled.won ? "WIN" : "LOSS",
            buyPrice: settled.buyPrice,
            payout: settled.payout,
            profit: settled.profit,
            error: undefined,
          };
        })
      );

      if (newlyWonSymbols.length > 0) {
        const wonSet = new Set(newlyWonSymbols.map((w) => w.symbol));
        for (const sym of wonSet) {
          cycleWonSymbolsRef.current.add(sym);
        }
        setArmedCandidates((prev) =>
          prev.map((c) =>
            wonSet.has(c.symbol) ? { ...c, state: "WON_LOCKED" } : c
          )
        );
        setCycleAuditLog((prev) =>
          [
            ...newlyWonSymbols.map((w) => ({
              symbol: w.symbol,
              marketName: w.marketName,
              botId: w.botId,
              outcome: "BLOCKED" as const,
              reason: isSiRef.current
                ? "WIN (profit_table sync)! 5-min cycle අවසන් වන තුරු lock."
                : "WON (synced)! Market locked until next 5-min scan.",
            })),
            ...prev,
          ].slice(0, 60)
        );
      }

      if (newlyLostSymbols.length > 0) {
        const seen = new Set<string>();
        for (const lost of newlyLostSymbols) {
          if (seen.has(lost.symbol)) continue;
          seen.add(lost.symbol);
          banMarketOnLoss(lost.symbol, lost.marketName, lost.botId, "sync");
        }
      }
    } catch {
      // ignore transient sync errors; next interval will retry
    } finally {
      syncingResultsRef.current = false;
      setSyncingResults(false);
    }
  }, [oauthSession, autoTrade.derivToken, settings.derivAppId, banMarketOnLoss]);

  // Auto-reconcile any OPEN contracts against Deriv's official profit_table every 15s
  useEffect(() => {
    const timer = setInterval(() => {
      if (
        liveTxsRef.current.some(
          (t) => t.status === "OPEN" && typeof t.contractId === "number"
        )
      ) {
        void syncOpenContractsFromDeriv();
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, [syncOpenContractsFromDeriv]);

  const stopTickWatcher = useCallback(() => {
    if (liveTickWsRef.current) {
      try {
        liveTickWsRef.current.onclose = null;
        liveTickWsRef.current.onerror = null;
        liveTickWsRef.current.onmessage = null;
        liveTickWsRef.current.close();
      } catch {
        // ignore close errors
      }
      liveTickWsRef.current = null;
    }
  }, []);

  // Ensure live tick WS is closed on unmount
  useEffect(() => {
    return () => {
      stopTickWatcher();
    };
  }, [stopTickWatcher]);

  // Load saved OAuth session & handle ?code=... / legacy callback on mount
  useEffect(() => {
    let active = true;
    const init = async () => {
      const existing = loadDerivOAuthSession();
      if (existing && active) {
        setOauthSession(existing);
      }
      setOauthLoading(true);
      try {
        const res = await handleDerivOAuthCallback();
        if (!active) return;
        if (res.error) setOauthError(res.error);
        if (res.session) {
          setOauthSession(res.session);
          setOauthError(null);
        }
      } finally {
        if (active) setOauthLoading(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, []);

  const handleDerivLogin = async () => {
    setOauthError(null);
    setOauthLoading(true);
    try {
      await startDerivOAuthLogin({ clientId: settings.derivAppId || "" });
    } catch (err) {
      setOauthLoading(false);
      setOauthError(
        err instanceof Error ? err.message : "Failed to start Deriv login."
      );
    }
  };

  const handleDerivLogout = () => {
    clearDerivOAuthSession();
    setOauthSession(null);
    setAutoEnabled(false);
    stopTickWatcher();
    armedExpiresAtRef.current = 0;
    setArmedRemainingSec(0);
    setArmedCandidates([]);
  };

  const handleSelectOAuthAccount = (accountId: string) => {
    setOauthSession((prev) => {
      if (!prev) return null;
      const next = { ...prev, selectedAccountId: accountId };
      saveDerivOAuthSession(next);
      return next;
    });
  };

  // Merge live WebSocket signals (16 shared markets) with scanned signals (adds 1HZ90V, RDBEAR, RDBULL)
  const allSignals: OverUnderMarketSignal[] = useMemo(() => {
    const map = new Map<string, OverUnderMarketSignal>();
    for (const e of last10mEntries) {
      if (OVER_UNDER_MARKET_MAP[e.symbol]) {
        map.set(e.symbol, e.liveSignal);
      }
    }
    for (const s of payload?.overUnderSignals ?? []) {
      if (OVER_UNDER_MARKET_MAP[s.symbol]) {
        map.set(s.symbol, s);
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const aTrig =
        a.over0.triggerState === "TRIGGER_READY" ||
        a.under9.triggerState === "TRIGGER_READY"
          ? 2
          : a.over0.triggerState === "ARMED_PAIR" ||
              a.under9.triggerState === "ARMED_PAIR"
            ? 1
            : 0;
      const bTrig =
        b.over0.triggerState === "TRIGGER_READY" ||
        b.under9.triggerState === "TRIGGER_READY"
          ? 2
          : b.over0.triggerState === "ARMED_PAIR" ||
              b.under9.triggerState === "ARMED_PAIR"
            ? 1
            : 0;
      if (bTrig !== aTrig) return bTrig - aTrig;
      return b.bestScore - a.bestScore;
    });
  }, [payload?.overUnderSignals, last10mEntries]);

  const over0ReadyCount = allSignals.filter(
    (s) => s.over0.triggerState === "TRIGGER_READY"
  ).length;
  const under9ReadyCount = allSignals.filter(
    (s) => s.under9.triggerState === "TRIGGER_READY"
  ).length;
  const armedCount = allSignals.filter(
    (s) =>
      s.over0.triggerState === "ARMED_PAIR" ||
      s.under9.triggerState === "ARMED_PAIR"
  ).length;

  const filteredSignals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allSignals.filter((s) => {
      if (groupFilter !== "ALL" && s.group !== groupFilter) return false;
      if (
        q &&
        !s.symbol.toLowerCase().includes(q) &&
        !s.marketName.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (botFilter === "TRIGGER_READY") {
        return (
          s.over0.triggerState === "TRIGGER_READY" ||
          s.under9.triggerState === "TRIGGER_READY" ||
          s.over0.triggerState === "ARMED_PAIR" ||
          s.under9.triggerState === "ARMED_PAIR"
        );
      }
      return true;
    });

    if (botFilter === "OVER_0") {
      return [...list].sort((a, b) => b.over0.score - a.over0.score);
    }
    if (botFilter === "UNDER_9") {
      return [...list].sort((a, b) => b.under9.score - a.under9.score);
    }
    return list;
  }, [allSignals, groupFilter, searchQuery, botFilter]);

  const activeSignal = useMemo(() => {
    if (selectedSymbol) {
      const found = allSignals.find((s) => s.symbol === selectedSymbol);
      if (found) return found;
    }
    return filteredSignals[0] ?? allSignals[0] ?? null;
  }, [selectedSymbol, allSignals, filteredSignals]);

  const runDeepBacktest = useCallback(
    async (symbol: string) => {
      setLoadingBacktest(true);
      setBacktestError(null);
      try {
        const res = await fetchOverUnderDeepBacktest({
          symbol,
          count: 1000,
          durationTicks: 5,
          appId: settings.derivAppId,
        });
        setDeepBacktest(res);
      } catch (err) {
        setBacktestError(
          err instanceof Error ? err.message : "Failed to fetch 1,000 ticks"
        );
      } finally {
        setLoadingBacktest(false);
      }
    },
    [settings.derivAppId]
  );

  const runLast10mScan = useCallback(async () => {
    setLoadingLast10m(true);
    try {
      const res = await fetchOverUnderLast10MinRanking({
        appId: settings.derivAppId,
        windowSeconds: 600,
        durationTicks: 5,
      });
      setLast10mEntries(res.entries);
      setLast10mScannedAt(res.scannedAt);
    } finally {
      setLoadingLast10m(false);
    }
  }, [settings.derivAppId]);

  // Run exact last-10-min scan automatically on mount
  useEffect(() => {
    void runLast10mScan();
  }, [runLast10mScan]);

  const executeTrackedTrade = useCallback(
    async (
      symbol: string,
      marketName: string,
      botId: OverUnderBotId,
      tradeStake: number,
      cycleId?: number,
      meta?: TradeEntryMeta
    ) => {
      const activeAcc = oauthSession?.accounts.find(
        (a) => a.accountId === oauthSession.selectedAccountId
      );
      const hasOAuth = Boolean(oauthSession && activeAcc);
      const hasManualToken = Boolean(autoTrade.derivToken.trim());
      if (!hasOAuth && !hasManualToken) {
        openSymbolsRef.current.delete(symbol);
        if (cycleId !== undefined && cycleId === cycleIdRef.current) {
          cyclePurchasesCountRef.current = Math.max(
            0,
            cyclePurchasesCountRef.current - 1
          );
          setCyclePurchasesCount(cyclePurchasesCountRef.current);
        }
        setOauthError(
          isSi
            ? "පළමුව Deriv වෙතින් Login වන්න හෝ Settings හි Token එක් කරන්න."
            : "Please Login with Deriv first or add a token in Settings."
        );
        return;
      }
      if (hasOAuth && !activeAcc!.isVirtual) {
        openSymbolsRef.current.delete(symbol);
        if (cycleId !== undefined && cycleId === cycleIdRef.current) {
          cyclePurchasesCountRef.current = Math.max(
            0,
            cyclePurchasesCountRef.current - 1
          );
          setCyclePurchasesCount(cyclePurchasesCountRef.current);
        }
        setOauthError(
          isSi
            ? "Demo-Only ආරක්ෂක අගුල ON — Auto-Trade ක්‍රියාත්මක වන්නේ Demo (VRTC) ගිණුමේ පමණි."
            : "Demo-Only Lock is ON — Auto-Trade runs strictly on Demo (VRTC) accounts."
        );
        return;
      }

      const txId = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const effectiveContractType =
        meta?.contractType ??
        (botId === "OVER_0" ? "DIGITOVER" : "DIGITUNDER");
      const effectiveBarrier =
        meta?.barrier ?? (botId === "OVER_0" ? 0 : 9);
      const effectiveDuration = Math.max(1, meta?.durationTicks ?? 5);
      const pipSize =
        meta?.pipSize ??
        digitPipMapRef.current.get(symbol) ??
        OVER_UNDER_MARKET_MAP[symbol]?.defaultPipSize ??
        2;
      if (!meta?.ruleId) {
        openSymbolsRef.current.add(symbol);
      } else {
        inFlightCustomRuleRef.current.add(meta.ruleId);
      }

      // Register fallback N-tick exit tracker from live tick stream in case Deriv omits exit_tick
      if (typeof meta?.triggerSpot === "number" && Number.isFinite(meta.triggerSpot)) {
        pendingExitTrackersRef.current.set(symbol, {
          txId,
          ticksLeft: effectiveDuration,
          pipSize,
        });
      }

      setLiveTxs((prev) =>
        [
          {
            id: txId,
            time: new Date().toLocaleTimeString(),
            timestamp: Date.now(),
            symbol,
            marketName,
            botId,
            contractType: effectiveContractType,
            barrier: effectiveBarrier,
            contractName: meta?.contractName,
            durationTicks: effectiveDuration,
            ruleId: meta?.ruleId,
            ruleText: meta?.ruleText,
            stakeUsd: tradeStake,
            pipSize,
            entrySpot:
              typeof meta?.triggerSpot === "number" && Number.isFinite(meta.triggerSpot)
                ? meta.triggerSpot
                : undefined,
            entryDigit:
              typeof meta?.triggerSpot === "number" && Number.isFinite(meta.triggerSpot)
                ? extractLastDigit(meta.triggerSpot, pipSize)
                : undefined,
            pattern: meta?.pattern,
            triple: meta?.triple,
            barrierPct30AtEntry: meta?.barrierPct30AtEntry,
            wins10mAtEntry: meta?.wins10mAtEntry,
            reason: meta?.reason,
            cycleId,
            status: "BUYING" as const,
          },
          ...prev,
        ].slice(0, REPORT_MAX_RECORDS)
      );

      let otpWsUrl: string | undefined;
      if (hasOAuth && oauthSession!.authMode === "pkce") {
        try {
          otpWsUrl = await createDerivOtpWsUrl(
            oauthSession!.accessToken,
            activeAcc!.accountId
          );
        } catch (err) {
          if (!meta?.ruleId) {
            openSymbolsRef.current.delete(symbol);
          } else {
            inFlightCustomRuleRef.current.delete(meta.ruleId);
          }
          if (cycleId !== undefined && cycleId === cycleIdRef.current) {
            cyclePurchasesCountRef.current = Math.max(
              0,
              cyclePurchasesCountRef.current - 1
            );
            setCyclePurchasesCount(cyclePurchasesCountRef.current);
            setArmedCandidates((prev) =>
              prev.map((c) =>
                c.symbol === symbol && c.botId === botId && c.state !== "WON_LOCKED"
                  ? {
                      ...c,
                      state:
                        Date.now() < armedExpiresAtRef.current
                          ? "WATCHING"
                          : "LOSS",
                    }
                  : c
              )
            );
          }
          const msg =
            err instanceof Error ? err.message : "Failed to get Deriv OTP URL";
          setLiveTxs((prev) =>
            prev.map((t) =>
              t.id === txId ? { ...t, status: "ERROR", error: msg } : t
            )
          );
          return;
        }
      }

      const tokenToUse =
        hasOAuth && oauthSession!.authMode === "legacy"
          ? activeAcc!.legacyToken || oauthSession!.accessToken
          : autoTrade.derivToken;

      await executeAndTrackDerivContract({
        otpWsUrl,
        token: otpWsUrl ? undefined : tokenToUse,
        appId: settings.derivAppId,
        symbol,
        contractType: effectiveContractType,
        predictionDigit: effectiveBarrier,
        durationTicks: effectiveDuration,
        stakeUsd: tradeStake,
        maxStakeUsd: autoTrade.maxStakeUsd,
        demoOnly: true,
        currency: activeAcc?.currency || "USD",
        isVirtual: hasOAuth ? activeAcc!.isVirtual : undefined,
        onUpdate: (u) => {
          setLiveTxs((prev) =>
            prev.map((t) => {
              if (t.id !== txId) return t;
              const nextEntrySpot = u.entrySpot ?? t.entrySpot;
              const nextExitSpot = u.exitSpot ?? t.exitSpot;
              const effPip = t.pipSize ?? pipSize;
              return {
                ...t,
                status: u.status,
                contractId: u.contractId ?? t.contractId,
                buyPrice: u.buyPrice ?? t.buyPrice,
                payout: u.payout ?? t.payout,
                profit: u.profit ?? t.profit,
                entrySpot: nextEntrySpot,
                exitSpot: nextExitSpot,
                entryDigit:
                  typeof nextEntrySpot === "number"
                    ? extractLastDigit(nextEntrySpot, effPip)
                    : t.entryDigit,
                exitDigit:
                  typeof nextExitSpot === "number"
                    ? extractLastDigit(nextExitSpot, effPip)
                    : t.exitDigit,
                error: u.error ?? t.error,
              };
            })
          );
          if (u.balanceAfter !== undefined && hasOAuth && activeAcc) {
            setOauthSession((prev) => {
              if (!prev) return null;
              const next: DerivOAuthSession = {
                ...prev,
                accounts: prev.accounts.map((a) =>
                  a.accountId === activeAcc.accountId
                    ? { ...a, balance: u.balanceAfter! }
                    : a
                ),
              };
              saveDerivOAuthSession(next);
              return next;
            });
          }

          const isCurrentCycle =
            cycleId === undefined || cycleId === cycleIdRef.current;

          if (u.status === "OPEN" && isCurrentCycle && !meta?.ruleId) {
            setArmedCandidates((prev) =>
              prev.map((c) =>
                c.symbol === symbol && c.botId === botId && c.state !== "WON_LOCKED"
                  ? { ...c, state: "OPEN" }
                  : c
              )
            );
            if (u.error?.includes("timed out")) {
              setTimeout(() => {
                void syncOpenContractsFromDeriv();
              }, 2000);
            }
          } else if (u.status === "WIN") {
            if (meta?.ruleId) {
              inFlightCustomRuleRef.current.delete(meta.ruleId);
              setCustomRuleAuditLog((prev) =>
                [
                  {
                    ruleId: meta.ruleId!,
                    symbol,
                    contract: meta.contractName ?? botId,
                    outcome: "WIN" as const,
                    reason: `WIN +$${(u.profit ?? 0).toFixed(2)}`,
                    time: new Date().toLocaleTimeString(),
                  },
                  ...prev,
                ].slice(0, 60)
              );
            } else {
              openSymbolsRef.current.delete(symbol);
            }
            if (isCurrentCycle && !meta?.ruleId) {
              // Lock the entire market for the rest of this 5-minute cycle
              cycleWonSymbolsRef.current.add(symbol);
              setArmedCandidates((prev) =>
                prev.map((c) =>
                  c.symbol === symbol ? { ...c, state: "WON_LOCKED" } : c
                )
              );
              setCycleAuditLog((prev) =>
                [
                  {
                    symbol,
                    marketName,
                    botId,
                    outcome: "BLOCKED" as const,
                    reason: isSiRef.current
                      ? "WIN! මෙම 5-min cycle එක අවසන් වන තුරු නැවත trade නොගනී."
                      : "WON! Market locked until the next 5-min scan.",
                  },
                  ...prev,
                ].slice(0, 60)
              );
            }
          } else if (u.status === "LOSS") {
            if (meta?.ruleId) {
              inFlightCustomRuleRef.current.delete(meta.ruleId);
              setCustomRuleAuditLog((prev) =>
                [
                  {
                    ruleId: meta.ruleId!,
                    symbol,
                    contract: meta.contractName ?? botId,
                    outcome: "LOSS" as const,
                    reason: `LOSS $${(u.profit ?? -tradeStake).toFixed(2)}`,
                    time: new Date().toLocaleTimeString(),
                  },
                  ...prev,
                ].slice(0, 60)
              );
              banCustomRuleOnLoss(
                meta.ruleId,
                symbol,
                meta.contractName ?? botId
              );
            } else {
              openSymbolsRef.current.delete(symbol);
              // Ban this market for configured duration after any loss
              banMarketOnLoss(symbol, marketName, botId);
            }
          } else if (u.status === "ERROR") {
            if (meta?.ruleId) {
              inFlightCustomRuleRef.current.delete(meta.ruleId);
            } else {
              openSymbolsRef.current.delete(symbol);
            }
            if (isCurrentCycle && !meta?.ruleId) {
              if (cycleId !== undefined) {
                cyclePurchasesCountRef.current = Math.max(
                  0,
                  cyclePurchasesCountRef.current - 1
                );
                setCyclePurchasesCount(cyclePurchasesCountRef.current);
              }
              const stillWatching = Date.now() < armedExpiresAtRef.current;
              setArmedCandidates((prev) =>
                prev.map((c) =>
                  c.symbol === symbol && c.botId === botId && c.state !== "WON_LOCKED"
                    ? { ...c, state: stillWatching ? "WATCHING" : "LOSS" }
                    : c
                )
              );
            }
          }
        },
      });
    },
    [
      oauthSession,
      autoTrade.derivToken,
      autoTrade.maxStakeUsd,
      settings.derivAppId,
      isSi,
      syncOpenContractsFromDeriv,
      banMarketOnLoss,
      banCustomRuleOnLoss,
    ]
  );

  const startTickWatcher = useCallback(
    (symbols: string[], activeCycleId: number) => {
      stopTickWatcher();
      const uniqueSymbols = Array.from(new Set(symbols));
      if (uniqueSymbols.length === 0) return;

      const isNumericLegacyId = /^\d+$/.test((settings.derivAppId || "").trim());
      const endpoints = [
        "wss://api.derivws.com/trading/v1/options/ws/public",
        ...(isNumericLegacyId
          ? [
              `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(
                settings.derivAppId.trim()
              )}`,
            ]
          : []),
      ];

      const connect = (idx: number) => {
        if (activeCycleId !== cycleIdRef.current) return;
        if (Date.now() >= armedExpiresAtRef.current) return;
        const url = endpoints[idx];
        const ws = new WebSocket(url);
        let opened = false;
        liveTickWsRef.current = ws;

        ws.onopen = () => {
          opened = true;
          if (
            activeCycleId !== cycleIdRef.current ||
            Date.now() >= armedExpiresAtRef.current
          ) {
            ws.close();
            return;
          }
          for (const sym of uniqueSymbols) {
            try {
              ws.send(JSON.stringify({ ticks: sym, subscribe: 1 }));
            } catch {
              // ignore send errors
            }
          }
        };

        ws.onmessage = (ev) => {
          if (activeCycleId !== cycleIdRef.current) {
            stopTickWatcher();
            return;
          }
          if (Date.now() >= armedExpiresAtRef.current) {
            stopTickWatcher();
            return;
          }
          try {
            const msg = JSON.parse(String(ev.data)) as {
              msg_type?: string;
              tick?: { symbol?: string; quote?: number; pip_size?: number };
            };
            if (msg.msg_type !== "tick" || !msg.tick?.symbol) return;
            if (typeof msg.tick.quote !== "number") return;

            const symbol = msg.tick.symbol;
            watchTickCountRef.current += 1;
            const pipSize =
              msg.tick.pip_size ??
              digitPipMapRef.current.get(symbol) ??
              OVER_UNDER_MARKET_MAP[symbol]?.defaultPipSize ??
              2;
            digitPipMapRef.current.set(symbol, pipSize);

            const digit = extractLastDigit(msg.tick.quote, pipSize);

            // Live 5-tick exit spot fallback for any in-flight trade on this symbol
            const pendingExit = pendingExitTrackersRef.current.get(symbol);
            if (pendingExit) {
              pendingExit.ticksLeft -= 1;
              if (pendingExit.ticksLeft <= 0) {
                pendingExitTrackersRef.current.delete(symbol);
                const fallbackQuote = msg.tick.quote;
                const fallbackDigit = digit;
                const targetTxId = pendingExit.txId;
                setLiveTxs((prev) =>
                  prev.map((t) =>
                    t.id === targetTxId && typeof t.exitSpot !== "number"
                      ? {
                          ...t,
                          exitSpot: fallbackQuote,
                          exitDigit: fallbackDigit,
                        }
                      : t
                  )
                );
              }
            }

            let buf = digitBuffersRef.current.get(symbol);
            let counts = digitCounts30Ref.current.get(symbol);
            if (!buf) {
              buf = [];
              digitBuffersRef.current.set(symbol, buf);
            }
            if (!counts) {
              counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
              digitCounts30Ref.current.set(symbol, counts);
            }
            buf.push(digit);
            counts[digit]++;
            if (buf.length > 30) {
              const removed = buf.shift()!;
              counts[removed]--;
            }

            const len = buf.length;
            if (len < 3) return;
            // Skip if market is in a 20-min loss ban, already WON this 5-min cycle, or has an open/buying contract
            const banUntil = lossBansRef.current[symbol];
            if (banUntil && banUntil > Date.now()) return;
            if (cycleWonSymbolsRef.current.has(symbol)) return;
            if (openSymbolsRef.current.has(symbol)) return;
            if (cyclePurchasesCountRef.current >= autoMaxTradesPerCycleRef.current) {
              return;
            }

            const d1 = buf[len - 3];
            const d2 = buf[len - 2];
            const d3 = buf[len - 1];
            const matchingForSymbol = armedCandidatesRef.current.filter(
              (c) => c.symbol === symbol && c.state !== "WON_LOCKED"
            );
            for (const cand of matchingForSymbol) {
              const matched =
                cand.botId === "OVER_0"
                  ? matchesOver0Triple(d1, d2, d3)
                  : matchesUnder9Triple(d1, d2, d3);
              if (!matched) continue;

              // Zero-delay O(1) 30-tick <10% barrier check at the exact purchase moment
              if (autoEnforceBarrierFilterRef.current) {
                const barrierDigit = cand.botId === "OVER_0" ? 0 : 9;
                if (counts[barrierDigit] * 10 >= len) {
                  watchBlocked30tCountRef.current += 1;
                  const pctNow = ((counts[barrierDigit] / len) * 100).toFixed(1);
                  const tripleNow = `${d1}${d2}${d3}`;
                  setCycleAuditLog((prev) =>
                    [
                      {
                        symbol,
                        marketName: cand.marketName,
                        botId: cand.botId,
                        outcome: "SKIPPED" as const,
                        reason: isSiRef.current
                          ? `[Buy වෙලේදී] 30t <10% blocked ${matched} [${tripleNow}] · d=${barrierDigit}: ${pctNow}% (≥10%)`
                          : `[At Buy] 30t <10% blocked ${matched} [${tripleNow}] · d=${barrierDigit}: ${pctNow}% (≥10%)`,
                      },
                      ...prev,
                    ].slice(0, 60)
                  );
                  continue;
                }
              }

              // Synchronous reservation prevents duplicate buys & enforces max/cycle even when 10+ markets trigger simultaneously
              openSymbolsRef.current.add(symbol);
              cyclePurchasesCountRef.current += 1;

              // Kick off the buy FIRST before any React state updates for zero added latency
              const safeStake = Math.max(0.35, Number(stakeUsdRef.current) || 0.35);
              const triple = `${d1}${d2}${d3}`;
              const barrierDigit = cand.botId === "OVER_0" ? 0 : 9;
              const barrierPctNum = Number(((counts[barrierDigit] / len) * 100).toFixed(1));
              const barrierPctNow = barrierPctNum.toFixed(1);
              const entryReason = isSiRef.current
                ? `Live XML ${matched} [${triple}] · 30t d=${barrierDigit}:${barrierPctNow}% · 10m ${cand.wins10m}W/0L`
                : `Live XML ${matched} [${triple}] · 30t d=${barrierDigit}:${barrierPctNow}% · 10m ${cand.wins10m}W/0L`;
              void executeTrackedTrade(
                symbol,
                cand.marketName,
                cand.botId,
                safeStake,
                activeCycleId,
                {
                  pattern: matched,
                  triple,
                  barrierPct30AtEntry: barrierPctNum,
                  wins10mAtEntry: cand.wins10m,
                  reason: entryReason,
                  pipSize,
                  triggerSpot: msg.tick.quote,
                }
              );

              setCyclePurchasesCount(cyclePurchasesCountRef.current);
              setArmedCandidates((prev) =>
                prev.map((c) =>
                  c.symbol === symbol && c.botId === cand.botId
                    ? {
                        ...c,
                        state: "BUYING",
                        lastPattern: matched,
                        lastTriple: triple,
                      }
                    : c
                )
              );

              setCycleAuditLog((prev) =>
                [
                  {
                    symbol,
                    marketName: cand.marketName,
                    botId: cand.botId,
                    outcome: "PURCHASED" as const,
                    reason: isSiRef.current
                      ? `Live XML ${matched} [${triple}] · 30t d=${barrierDigit}:${barrierPctNow}% → 5t buy`
                      : `Live XML ${matched} [${triple}] · 30t d=${barrierDigit}:${barrierPctNow}% → buying 5t`,
                  },
                  ...prev,
                ].slice(0, 60)
              );
              break;
            }
          } catch {
            // ignore parse errors on non-tick frames
          }
        };

        ws.onerror = () => {
          if (!opened && idx + 1 < endpoints.length) {
            try {
              ws.close();
            } catch {
              // ignore
            }
            connect(idx + 1);
          }
        };
      };

      connect(0);
    },
    [settings.derivAppId, stopTickWatcher, executeTrackedTrade]
  );

  const run5MinAutoCycle = useCallback(
    async (allowPurchase: boolean) => {
      if (cycleRunningRef.current) return;
      cycleRunningRef.current = true;
      setCycleRunning(true);
      setLoadingLast10m(true);

      // Start fresh 5-minute cycle state
      stopTickWatcher();
      const activeCycleId = cycleIdRef.current + 1;
      cycleIdRef.current = activeCycleId;
      cycleWonSymbolsRef.current.clear();
      openSymbolsRef.current.clear();
      cyclePurchasesCountRef.current = 0;
      setCyclePurchasesCount(0);
      watchTickCountRef.current = 0;
      watchBlocked30tCountRef.current = 0;
      setWatchTickCount(0);
      setWatchBlocked30tCount(0);
      armedExpiresAtRef.current = 0;
      setArmedRemainingSec(0);
      setArmedCandidates([]);
      digitBuffersRef.current.clear();
      digitCounts30Ref.current.clear();

      try {
        const res = await fetchOverUnderLast10MinRanking({
          appId: settings.derivAppId,
          windowSeconds: 600,
          durationTicks: 5,
        });
        setLast10mEntries(res.entries);
        setLast10mScannedAt(res.scannedAt);

        const audit: CycleAuditEntry[] = [];
        const armed: ArmedCandidate[] = [];
        const immediateBuys: Array<{
          symbol: string;
          marketName: string;
          botId: OverUnderBotId;
        }> = [];

        for (const entry of res.entries) {
          const marketLabel = isSi ? entry.marketNameSi : entry.marketName;
          const pipSize =
            OVER_UNDER_MARKET_MAP[entry.symbol]?.defaultPipSize ?? 2;
          digitPipMapRef.current.set(entry.symbol, pipSize);

          const checks: Array<{
            botId: OverUnderBotId;
            res: AutoTradeEligibilityResult;
            barrierPct30: number;
            wins10m: number;
          }> = [
            {
              botId: "OVER_0",
              res: evaluateAutoTradeEligibility({
                symbol: entry.symbol,
                botId: "OVER_0",
                backtest10m: entry.over0,
                barrierPct30: entry.liveSignal.over0.barrierPct30,
                minTriggers10m: autoMinTriggers,
                maxBarrierPct30Exclusive: 10,
                // In Live XML Watch mode, 30t <10% is checked at the exact purchase tick (O(1), zero delay)
                enforceBarrierFilter: autoRequireLiveTrigger ? false : autoEnforceBarrierFilter,
                triggerState: entry.liveSignal.over0.triggerState,
                // When arming for live watch window, do NOT require trigger at scan instant
                requireLiveTrigger: false,
              }),
              barrierPct30: entry.liveSignal.over0.barrierPct30,
              wins10m: entry.over0.wins,
            },
            {
              botId: "UNDER_9",
              res: evaluateAutoTradeEligibility({
                symbol: entry.symbol,
                botId: "UNDER_9",
                backtest10m: entry.under9,
                barrierPct30: entry.liveSignal.under9.barrierPct30,
                minTriggers10m: autoMinTriggers,
                maxBarrierPct30Exclusive: 10,
                enforceBarrierFilter: autoRequireLiveTrigger ? false : autoEnforceBarrierFilter,
                triggerState: entry.liveSignal.under9.triggerState,
                requireLiveTrigger: false,
              }),
              barrierPct30: entry.liveSignal.under9.barrierPct30,
              wins10m: entry.under9.wins,
            },
          ];

          for (const c of checks) {
            if (!c.res.eligible) {
              if (c.res.reasonCode !== "NO_TRIGGERS_10M") {
                audit.push({
                  symbol: entry.symbol,
                  marketName: marketLabel,
                  botId: c.botId,
                  outcome: "SKIPPED",
                  reason: isSi ? c.res.reasonSi : c.res.reasonEn,
                });
              }
              continue;
            }

            const banUntil = lossBansRef.current[entry.symbol];
            if (banUntil && banUntil > Date.now()) {
              const remStr = formatBanExpiry(banUntil, Date.now());
              audit.push({
                symbol: entry.symbol,
                marketName: marketLabel,
                botId: c.botId,
                outcome: "BLOCKED",
                reason: isSi
                  ? `LOSS BAN · ${remStr}`
                  : `Loss Ban · ${remStr}`,
              });
              continue;
            }

            if (!allowPurchase) {
              audit.push({
                symbol: entry.symbol,
                marketName: marketLabel,
                botId: c.botId,
                outcome: "ARMED",
                reason: isSi
                  ? `සුදුසුයි (Auto-Trade OFF): ${c.res.reasonSi}`
                  : `Would arm (Auto-Trade OFF): ${c.res.reasonEn}`,
              });
              continue;
            }

            if (autoRequireLiveTrigger) {
              // Seed rolling 30-tick buffer + O(1) digit counts so purchase-time 30t <10% check is instant
              const seed30 = entry.liveSignal.recentDigits.slice(-30);
              const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
              for (const d of seed30) {
                if (d >= 0 && d <= 9) counts[d]++;
              }
              digitBuffersRef.current.set(entry.symbol, [...seed30]);
              digitCounts30Ref.current.set(entry.symbol, counts);
              armed.push({
                symbol: entry.symbol,
                marketName: marketLabel,
                botId: c.botId,
                wins10m: c.wins10m,
                barrierPct30: c.barrierPct30,
                pipSize,
                state: "WATCHING",
              });
              audit.push({
                symbol: entry.symbol,
                marketName: marketLabel,
                botId: c.botId,
                outcome: "ARMED",
                reason: isSi
                  ? `${c.res.reasonSi} · ${autoWatchWindowSec}s live XML watch`
                  : `${c.res.reasonEn} · armed for ${autoWatchWindowSec}s live XML`,
              });
            } else {
              // Immediate buy mode (Wait XML Trigger explicitly turned OFF)
              if (cyclePurchasesCountRef.current >= autoMaxTradesPerCycle) {
                audit.push({
                  symbol: entry.symbol,
                  marketName: marketLabel,
                  botId: c.botId,
                  outcome: "BLOCKED",
                  reason: `Max markets/cycle (${autoMaxTradesPerCycle}) reached`,
                });
                continue;
              }
              if (openSymbolsRef.current.has(entry.symbol)) {
                audit.push({
                  symbol: entry.symbol,
                  marketName: marketLabel,
                  botId: c.botId,
                  outcome: "BLOCKED",
                  reason: isSi
                    ? "මෙම market එකේ trade එකක් දැනටමත් ක්‍රියාත්මකයි"
                    : "Contract already active on this market",
                });
                continue;
              }
              openSymbolsRef.current.add(entry.symbol);
              cyclePurchasesCountRef.current += 1;
              immediateBuys.push({
                symbol: entry.symbol,
                marketName: marketLabel,
                botId: c.botId,
              });
              audit.push({
                symbol: entry.symbol,
                marketName: marketLabel,
                botId: c.botId,
                outcome: "PURCHASED",
                reason: isSi ? c.res.reasonSi : c.res.reasonEn,
              });
            }
          }
        }

        setCycleAuditLog(audit);
        setCyclePurchasesCount(cyclePurchasesCountRef.current);

        if (allowPurchase && autoRequireLiveTrigger && armed.length > 0) {
          const expiresAt = Date.now() + autoWatchWindowSec * 1000;
          armedExpiresAtRef.current = expiresAt;
          armedCandidatesRef.current = armed;
          setArmedCandidates(armed);
          setArmedRemainingSec(autoWatchWindowSec);
          startTickWatcher(
            armed.map((a) => a.symbol),
            activeCycleId
          );
        } else if (allowPurchase && immediateBuys.length > 0) {
          const safeStake = Math.max(0.35, Number(stakeUsdRef.current) || 0.35);
          for (const item of immediateBuys) {
            void executeTrackedTrade(
              item.symbol,
              item.marketName,
              item.botId,
              safeStake,
              activeCycleId,
              {
                pattern: "DIRECT",
                reason: "Direct buy (Live XML Watch OFF)",
              }
            );
          }
        }
      } finally {
        setLoadingLast10m(false);
        setCycleRunning(false);
        cycleRunningRef.current = false;
        setNextAutoScanSec(AUTO_SCAN_INTERVAL_SEC);
      }
    },
    [
      settings.derivAppId,
      autoMinTriggers,
      autoEnforceBarrierFilter,
      autoRequireLiveTrigger,
      autoMaxTradesPerCycle,
      autoWatchWindowSec,
      isSi,
      stopTickWatcher,
      startTickWatcher,
      executeTrackedTrade,
    ]
  );

  // 1-second tick for both the 5-minute cycle countdown and the 1-minute armed watch window
  useEffect(() => {
    if (!autoEnabled) {
      stopTickWatcher();
      armedExpiresAtRef.current = 0;
      setArmedRemainingSec(0);
      return;
    }
    const timer = setInterval(() => {
      const now = Date.now();
      setWatchTickCount(watchTickCountRef.current);
      setWatchBlocked30tCount(watchBlocked30tCountRef.current);
      if (armedExpiresAtRef.current > 0) {
        const rem = Math.max(
          0,
          Math.ceil((armedExpiresAtRef.current - now) / 1000)
        );
        setArmedRemainingSec(rem);
        if (rem <= 0) {
          armedExpiresAtRef.current = 0;
          stopTickWatcher();
        }
      }

      // If watch window has ended, all trades settled, and at least 1 market WON in this cycle,
      // automatically restart the next scan immediately instead of waiting for the full 5 min.
      if (
        autoRestartAfterWinRef.current &&
        !cycleRunningRef.current &&
        armedExpiresAtRef.current === 0 &&
        armedCandidatesRef.current.length > 0 &&
        openSymbolsRef.current.size === 0 &&
        cycleWonSymbolsRef.current.size > 0
      ) {
        void run5MinAutoCycle(true);
        setNextAutoScanSec(AUTO_SCAN_INTERVAL_SEC);
        return;
      }

      setNextAutoScanSec((prev) => {
        if (prev <= 1) {
          void run5MinAutoCycle(true);
          return AUTO_SCAN_INTERVAL_SEC;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [autoEnabled, run5MinAutoCycle, stopTickWatcher]);

  // --- Inbuilt AI Rule Analyzer + Firebase RTDB + 1,000-Tick Custom Rule Engine ---
  const activeCustomRules = useMemo(
    () => savedRules.filter((r) => r.active && r.valid),
    [savedRules]
  );

  const activeCustomMarketKey = useMemo(
    () =>
      Array.from(new Set(activeCustomRules.map((r) => r.market)))
        .sort()
        .join(","),
    [activeCustomRules]
  );

  useEffect(() => {
    activeCustomRulesRef.current = activeCustomRules;
  }, [activeCustomRules]);

  useEffect(() => {
    customAutoExecuteRef.current = customAutoExecute;
  }, [customAutoExecute]);

  useEffect(() => {
    customRuleDurationRef.current = customRuleDurationTicks;
  }, [customRuleDurationTicks]);

  const refreshSavedRules = useCallback(async () => {
    setRtdbLoading(true);
    setRtdbError(null);
    try {
      const res = await loadSavedRulesFromRtdb(settings.firebaseConfig);
      setRtdbConnected(res.ok);
      if (res.ok) {
        setSavedRules(res.rules);
      } else {
        setRtdbError(res.error ?? "Failed to load rules from Firebase RTDB.");
      }
    } finally {
      setRtdbLoading(false);
    }
  }, [settings.firebaseConfig]);

  // Auto-load saved rules + AI training state from trading-with-lk RTDB on mount / config change
  useEffect(() => {
    void refreshSavedRules();
  }, [refreshSavedRules]);

  useEffect(() => {
    savedRulesRef.current = savedRules;
  }, [savedRules]);

  useEffect(() => {
    trainingStateRef.current = trainingState;
  }, [trainingState]);

  useEffect(() => {
    feedbackItemsRef.current = feedbackItems;
  }, [feedbackItems]);

  // Restore Auto-Train preferences from localStorage on client mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem("profithub_ou_autotrain_cfg_v1");
      if (!raw) return;
      const cfg = JSON.parse(raw) as {
        enabled?: boolean;
        intervalMin?: number;
        saveDiscovered?: boolean;
        marketScope?: string;
        tickCount?: number;
        durationTicks?: number;
      };
      if (typeof cfg.enabled === "boolean") setAutoTrainEnabled(cfg.enabled);
      if (typeof cfg.intervalMin === "number" && cfg.intervalMin >= 5) {
        setAutoTrainIntervalMin(cfg.intervalMin);
      }
      if (typeof cfg.saveDiscovered === "boolean") {
        setAutoTrainSaveDiscovered(cfg.saveDiscovered);
      }
      if (typeof cfg.marketScope === "string" && cfg.marketScope.length > 0) {
        setAutoTrainMarketScope(cfg.marketScope);
      }
      if (typeof cfg.tickCount === "number" && cfg.tickCount >= 500) {
        setAutoTrainTickCount(cfg.tickCount);
      }
      if (typeof cfg.durationTicks === "number" && cfg.durationTicks >= 1) {
        setAutoTrainDurationTicks(cfg.durationTicks);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        "profithub_ou_autotrain_cfg_v1",
        JSON.stringify({
          enabled: autoTrainEnabled,
          intervalMin: autoTrainIntervalMin,
          saveDiscovered: autoTrainSaveDiscovered,
          marketScope: autoTrainMarketScope,
          tickCount: autoTrainTickCount,
          durationTicks: autoTrainDurationTicks,
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [
    autoTrainEnabled,
    autoTrainIntervalMin,
    autoTrainSaveDiscovered,
    autoTrainMarketScope,
    autoTrainTickCount,
    autoTrainDurationTicks,
  ]);

  // Load learned AI model state, training runs, and trade feedback from Firebase RTDB
  useEffect(() => {
    let active = true;
    const loadTraining = async () => {
      const [stateRes, runsRes, fbRes] = await Promise.all([
        loadTrainingStateFromRtdb(settings.firebaseConfig),
        loadTrainingRunsFromRtdb(20, settings.firebaseConfig),
        loadTradeFeedbackFromRtdb(400, settings.firebaseConfig),
      ]);
      if (!active) return;
      if (stateRes.ok && stateRes.state) setTrainingState(stateRes.state);
      if (runsRes.ok) setTrainingRuns(runsRes.runs);
      if (fbRes.ok) {
        setFeedbackItems(fbRes.items);
        for (const item of fbRes.items) syncedFeedbackIdsRef.current.add(item.id);
      }
    };
    void loadTraining();
    return () => {
      active = false;
    };
  }, [settings.firebaseConfig]);

  const syncTradeFeedbackToRtdb = useCallback(async (): Promise<TradeFeedbackRecord[]> => {
    const newRecords: TradeFeedbackRecord[] = [];
    for (const tx of liveTxsRef.current) {
      if (tx.status !== "WIN" && tx.status !== "LOSS") continue;
      const fbId = String(tx.contractId ?? tx.id).replace(/[.#$/[\]]/g, "_");
      if (syncedFeedbackIdsRef.current.has(fbId)) continue;
      const contract: OverUnderContractName =
        tx.botId === "OVER_0" ? "Over0" : "Under9";
      const customMatch = tx.ruleId
        ? savedRulesRef.current.find((r) => r.id === tx.ruleId)
        : undefined;
      newRecords.push({
        id: fbId,
        symbol: tx.symbol,
        contract: customMatch?.contract ?? contract,
        contractType: customMatch?.contractType ?? (tx.botId === "OVER_0" ? "DIGITOVER" : "DIGITUNDER"),
        barrier: customMatch?.barrier ?? (tx.botId === "OVER_0" ? 0 : 9),
        won: tx.status === "WIN",
        profit: Number((tx.profit ?? 0).toFixed(2)),
        timestamp: tx.timestamp ?? Date.now(),
        pattern: tx.pattern,
        ...(tx.ruleId ? { ruleId: tx.ruleId } : {}),
        ...(tx.ruleText ? { ruleText: tx.ruleText } : {}),
      });
    }

    if (newRecords.length > 0) {
      const saveRes = await saveTradeFeedbackBatchToRtdb(
        newRecords,
        settings.firebaseConfig
      );
      if (saveRes.ok) {
        for (const rec of newRecords) {
          syncedFeedbackIdsRef.current.add(rec.id);
        }
        const merged = [...newRecords, ...feedbackItemsRef.current].slice(0, 400);
        setFeedbackItems(merged);
        return merged;
      }
    }
    return feedbackItemsRef.current;
  }, [settings.firebaseConfig]);

  // Automatically push newly settled live WIN/LOSS outcomes to Firebase RTDB for continuous learning
  const settledLiveCount = useMemo(
    () => liveTxs.filter((t) => t.status === "WIN" || t.status === "LOSS").length,
    [liveTxs]
  );

  useEffect(() => {
    if (settledLiveCount === 0) return;
    const t = setTimeout(() => {
      void syncTradeFeedbackToRtdb();
    }, 2500);
    return () => clearTimeout(t);
  }, [settledLiveCount, syncTradeFeedbackToRtdb]);

  const handleSyncFeedbackNow = useCallback(async () => {
    setTrainingProgress(
      isSi
        ? "Live trade outcomes Firebase RTDB වෙත sync කරමින්..."
        : "Syncing live trade outcomes to Firebase RTDB..."
    );
    const items = await syncTradeFeedbackToRtdb();
    setTrainingProgress(
      isSi
        ? `Live trade outcomes ${items.length}ක් Firebase RTDB සමඟ sync විය.`
        : `Synced ${items.length} trade outcome(s) with Firebase RTDB.`
    );
  }, [syncTradeFeedbackToRtdb, isSi]);

  const runAutoTrainAndDiscover = useCallback(async () => {
    if (trainingRunningRef.current) return;
    trainingRunningRef.current = true;
    setTrainingRunning(true);
    try {
      setTrainingProgress(
        isSi
          ? "Step 1/4: Live trade outcomes Firebase වෙත sync කරමින්..."
          : "Step 1/4: Syncing live trade outcomes to Firebase RTDB..."
      );
      const syncedFeedback = await syncTradeFeedbackToRtdb();
      const fbRes = await loadTradeFeedbackFromRtdb(400, settings.firebaseConfig);
      const allFeedback = fbRes.ok && fbRes.items.length > 0 ? fbRes.items : syncedFeedback;
      if (fbRes.ok) {
        setFeedbackItems(fbRes.items);
        for (const item of fbRes.items) syncedFeedbackIdsRef.current.add(item.id);
      }

      setTrainingProgress(
        isSi
          ? "Step 2/4: Saved rules + live outcomes වලින් model weights train කරමින්..."
          : "Step 2/4: Training Bayesian clause weights from saved rules & live outcomes..."
      );
      const rulesSnapshot = savedRulesRef.current;
      const baseModel = trainModelFromEvidence({
        currentState: trainingStateRef.current,
        savedRules: rulesSnapshot,
        feedback: allFeedback,
        ticksAnalyzedAdded: 0,
      });

      const targetMarkets =
        autoTrainMarketScope === "ALL"
          ? OVER_UNDER_MARKETS.map((m) => m.symbol)
          : [autoTrainMarketScope];

      const existingIds = new Set(rulesSnapshot.map((r) => r.id));
      const allDiscoveries: DiscoveredRuleCandidate[] = [];
      let totalTicksFetched = 0;
      let totalCandidatesTested = 0;
      let marketsScanned = 0;

      const batchSize = 3;
      for (let i = 0; i < targetMarkets.length; i += batchSize) {
        const batch = targetMarkets.slice(i, i + batchSize);
        setTrainingProgress(
          isSi
            ? `Step 3/4: Live Deriv ticks fetch & rule mining (${Math.min(i + batch.length, targetMarkets.length)}/${targetMarkets.length})...`
            : `Step 3/4: Mining live ticks & validating new rules (${Math.min(i + batch.length, targetMarkets.length)}/${targetMarkets.length})...`
        );
        await Promise.all(
          batch.map(async (sym) => {
            try {
              const hist = await fetchTicksHistoryForTraining({
                symbol: sym,
                count: autoTrainTickCount,
                appId: settings.derivAppId,
              });
              marketsScanned++;
              totalTicksFetched += hist.digits.length;
              const mined = discoverRulesFromTicks({
                symbol: sym,
                digits: hist.digits,
                epochs: hist.epochs,
                durationTicks: autoTrainDurationTicks,
                modelState: baseModel,
                existingRuleIds: existingIds,
                minTrainTrades: autoTrainTickCount >= 2000 ? 14 : 10,
                minValTrades: autoTrainTickCount >= 2000 ? 7 : 5,
                maxResultsPerMarket: 2,
              });
              totalCandidatesTested += mined.candidatesTested;
              allDiscoveries.push(...mined.discoveries);
            } catch {
              // Skip individual market timeout cleanly
            }
          })
        );
      }

      // Rank discoveries globally across all scanned markets
      allDiscoveries.sort((a, b) => {
        const aScore = a.modelConfidenceScore + (a.estValPnlUsd > 0 ? 12 : 0);
        const bScore = b.modelConfidenceScore + (b.estValPnlUsd > 0 ? 12 : 0);
        if (Math.abs(bScore - aScore) > 0.5) return bScore - aScore;
        return b.estValPnlUsd - a.estValPnlUsd;
      });
      const topDiscoveries = allDiscoveries.slice(0, 20);
      setLatestDiscoveries(topDiscoveries);

      // Update total ticks + optionally enrich insights via Groq
      setTrainingProgress(
        isSi
          ? "Step 4/4: Model state සහ නව rules Firebase RTDB වෙත save කරමින්..."
          : "Step 4/4: Saving learned model state & new rules to Firebase RTDB..."
      );
      let nextModel: TrainingModelState = {
        ...baseModel,
        totalTicksAnalyzed: baseModel.totalTicksAnalyzed + totalTicksFetched,
      };
      nextModel = await enrichTrainingInsightsWithGroq(
        nextModel,
        settings.aiProviders
      );
      await saveTrainingStateToRtdb(nextModel, settings.firebaseConfig);
      setTrainingState(nextModel);

      // Optionally persist top positive-P&L validated rules straight to Firebase /ou_rules
      let savedCount = 0;
      if (autoTrainSaveDiscovered && topDiscoveries.length > 0) {
        const toPersist = topDiscoveries
          .filter((d) => d.estValPnlUsd > 0 && d.rule.valid)
          .slice(0, 10)
          .map((d) => d.rule);
        if (toPersist.length > 0) {
          const saveRes = await saveRulesBatchToRtdb(
            toPersist,
            settings.firebaseConfig
          );
          if (saveRes.ok) {
            savedCount = saveRes.count;
            setSavedRules((prev) => {
              const map = new Map(prev.map((r) => [r.id, r]));
              for (const r of toPersist) map.set(r.id, r);
              return Array.from(map.values()).sort((a, b) => {
                if (a.active !== b.active) return a.active ? -1 : 1;
                return b.analysis.score - a.analysis.score;
              });
            });
          }
        }
      }

      const best = topDiscoveries[0];
      const runLog: TrainingRunLog = {
        id: `run_${Date.now()}`,
        generation: nextModel.generation,
        timestamp: new Date().toISOString(),
        marketsScanned,
        ticksAnalyzed: totalTicksFetched,
        feedbackTradesUsed: allFeedback.length,
        candidatesTested: totalCandidatesTested,
        discoveredCount: topDiscoveries.length,
        savedCount,
        durationTicks: autoTrainDurationTicks,
        topRuleSummary: best
          ? `${best.rule.market} ${best.rule.contract} (${best.valWinPct.toFixed(1)}%, ${best.estValPnlUsd >= 0 ? "+" : ""}$${best.estValPnlUsd.toFixed(2)})`
          : "No validated positive-edge rule this cycle",
      };
      await saveTrainingRunToRtdb(runLog, settings.firebaseConfig);
      setTrainingRuns((prev) => [runLog, ...prev].slice(0, 20));

      setTrainingProgress(
        isSi
          ? `Gen #${nextModel.generation} අවසන්! ${marketsScanned} mkts · ${totalTicksFetched.toLocaleString()} ticks · නව rules ${topDiscoveries.length}ක් හමුවුණා (${savedCount} saved to Firebase).`
          : `Gen #${nextModel.generation} complete! ${marketsScanned} mkts · ${totalTicksFetched.toLocaleString()} ticks · ${topDiscoveries.length} new rule(s) found (${savedCount} saved to Firebase RTDB).`
      );
    } finally {
      trainingRunningRef.current = false;
      setTrainingRunning(false);
    }
  }, [
    isSi,
    syncTradeFeedbackToRtdb,
    settings.firebaseConfig,
    settings.derivAppId,
    settings.aiProviders,
    autoTrainMarketScope,
    autoTrainTickCount,
    autoTrainDurationTicks,
    autoTrainSaveDiscovered,
  ]);

  // Periodic background Auto-Train scheduler when Auto-Train is enabled
  useEffect(() => {
    if (!autoTrainEnabled) return;
    const ms = Math.max(5, autoTrainIntervalMin) * 60_000;
    const timer = setInterval(() => {
      if (!trainingRunningRef.current) {
        void runAutoTrainAndDiscover();
      }
    }, ms);
    return () => clearInterval(timer);
  }, [autoTrainEnabled, autoTrainIntervalMin, runAutoTrainAndDiscover]);

  const handleSaveRule = useCallback(
    async (rule: SavedTradingRule): Promise<boolean> => {
      const res = await saveRuleToRtdb(rule, settings.firebaseConfig);
      if (res.ok) {
        setRtdbConnected(true);
        setRtdbError(null);
        setSavedRules((prev) => {
          const without = prev.filter((r) => r.id !== rule.id);
          return [rule, ...without];
        });
      } else {
        setRtdbError(res.error ?? "Failed to save rule to Firebase RTDB.");
      }
      return res.ok;
    },
    [settings.firebaseConfig]
  );

  const handleSaveRulesBatch = useCallback(
    async (rules: SavedTradingRule[]): Promise<boolean> => {
      const res = await saveRulesBatchToRtdb(rules, settings.firebaseConfig);
      if (res.ok) {
        setRtdbConnected(true);
        setRtdbError(null);
        setSavedRules((prev) => {
          const map = new Map(prev.map((r) => [r.id, r]));
          for (const rule of rules) {
            map.set(rule.id, rule);
          }
          return Array.from(map.values()).sort((a, b) => {
            if (a.active !== b.active) return a.active ? -1 : 1;
            return b.analysis.score - a.analysis.score;
          });
        });
      } else {
        setRtdbError(res.error ?? "Failed to save rules batch to RTDB.");
      }
      return res.ok;
    },
    [settings.firebaseConfig]
  );

  const handleToggleRuleActive = useCallback(
    async (ruleId: string, active: boolean) => {
      const res = await toggleRuleActiveInRtdb(
        ruleId,
        active,
        settings.firebaseConfig
      );
      if (res.ok) {
        setSavedRules((prev) =>
          prev.map((r) =>
            r.id === ruleId
              ? { ...r, active, updatedAt: new Date().toISOString() }
              : r
          )
        );
      } else {
        setRtdbError(res.error ?? "Failed to toggle rule active state.");
      }
    },
    [settings.firebaseConfig]
  );

  const handleDeleteRule = useCallback(
    async (ruleId: string) => {
      const res = await deleteRuleFromRtdb(ruleId, settings.firebaseConfig);
      if (res.ok) {
        setSavedRules((prev) => prev.filter((r) => r.id !== ruleId));
      } else {
        setRtdbError(res.error ?? "Failed to delete rule from RTDB.");
      }
    },
    [settings.firebaseConfig]
  );

  const evaluateAndMaybeExecuteCustomRules = useCallback(
    (symbol: string, latestEpoch: number, latestQuote: number, pipSize: number) => {
      const buf = customTickBuffersRef.current.get(symbol);
      if (!buf) return;
      const rulesForMarket = activeCustomRulesRef.current.filter(
        (r) => r.market === symbol
      );
      if (rulesForMarket.length === 0) return;

      const nextEvals: Record<string, RuleEvaluationResult> = {};
      for (const rule of rulesForMarket) {
        const res = evaluateRuleOnTicks(rule, buf.digits, buf.epochs);
        nextEvals[rule.id] = res;

        if (
          res.matched &&
          customAutoExecuteRef.current &&
          !inFlightCustomRuleRef.current.has(rule.id) &&
          lastCustomRuleTriggerEpochRef.current.get(rule.id) !== latestEpoch
        ) {
          const nowMs = Date.now();
          const banUntil = customRuleBansRef.current[rule.id];
          if (banUntil && banUntil > nowMs) {
            setCustomRuleAuditLog((prev) =>
              [
                {
                  ruleId: rule.id,
                  symbol: rule.market,
                  contract: rule.contract,
                  outcome: "BLOCKED" as const,
                  reason: `Loss Ban active (${formatBanExpiry(banUntil, nowMs)})`,
                  time: new Date().toLocaleTimeString(),
                },
                ...prev,
              ].slice(0, 60)
            );
            continue;
          }
          if (inFlightCustomRuleRef.current.size >= customRuleMaxOpenRef.current) {
            setCustomRuleAuditLog((prev) =>
              [
                {
                  ruleId: rule.id,
                  symbol: rule.market,
                  contract: rule.contract,
                  outcome: "BLOCKED" as const,
                  reason: `Max Open (${customRuleMaxOpenRef.current}) reached`,
                  time: new Date().toLocaleTimeString(),
                },
                ...prev,
              ].slice(0, 60)
            );
            continue;
          }
          const lastFire = customRuleLastFireMsRef.current.get(rule.id) ?? 0;
          const cooldownMs = Math.max(0, customRuleCooldownRef.current) * 1000;
          if (cooldownMs > 0 && nowMs - lastFire < cooldownMs) {
            setCustomRuleAuditLog((prev) =>
              [
                {
                  ruleId: rule.id,
                  symbol: rule.market,
                  contract: rule.contract,
                  outcome: "SKIPPED" as const,
                  reason: `Cooldown (${Math.ceil((cooldownMs - (nowMs - lastFire)) / 1000)}s left)`,
                  time: new Date().toLocaleTimeString(),
                },
                ...prev,
              ].slice(0, 60)
            );
            continue;
          }

          lastCustomRuleTriggerEpochRef.current.set(rule.id, latestEpoch);
          customRuleLastFireMsRef.current.set(rule.id, nowMs);
          const botIdFallback: OverUnderBotId =
            rule.contractType === "DIGITOVER" ? "OVER_0" : "UNDER_9";
          const safeStake = Math.max(
            0.35,
            Number(customRuleStakeRef.current) || 0.35
          );
          setCustomRuleAuditLog((prev) =>
            [
              {
                ruleId: rule.id,
                symbol: rule.market,
                contract: rule.contract,
                outcome: "PURCHASED" as const,
                reason: `${rule.ruleText} → ${customRuleDurationRef.current}t Demo buy`,
                time: new Date().toLocaleTimeString(),
              },
              ...prev,
            ].slice(0, 60)
          );
          void executeTrackedTrade(
            rule.market,
            OVER_UNDER_MARKET_MAP[rule.market]?.name ?? rule.market,
            botIdFallback,
            safeStake,
            undefined,
            {
              pattern: "CUSTOM_RULE",
              contractType: rule.contractType,
              barrier: rule.barrier,
              durationTicks: customRuleDurationRef.current,
              contractName: rule.contract,
              ruleId: rule.id,
              ruleText: rule.ruleText,
              pipSize,
              triggerSpot: latestQuote,
              reason: `AI Rule Matched (${rule.contract}): ${rule.ruleText}`,
            }
          );
        }
      }
      setCustomRuleEvals((prev) => ({ ...prev, ...nextEvals }));
    },
    [executeTrackedTrade]
  );

  // Dedicated 1,000-tick rolling digit + epoch buffer & single multiplexed WS for active custom rules
  useEffect(() => {
    if (customRuleWsRef.current) {
      try {
        customRuleWsRef.current.onclose = null;
        customRuleWsRef.current.onerror = null;
        customRuleWsRef.current.onmessage = null;
        customRuleWsRef.current.close();
      } catch {
        // ignore
      }
      customRuleWsRef.current = null;
    }
    setCustomWsConnected(false);

    if (!activeCustomMarketKey) {
      setCustomRuleEvals({});
      return;
    }

    const activeMarkets = activeCustomMarketKey.split(",").filter(Boolean);
    let cancelled = false;

    const initAndSubscribe = async () => {
      // 1. Batched 1,000-tick backfill for all active-rule markets (5 markets per batch)
      const batchSize = 5;
      for (let i = 0; i < activeMarkets.length; i += batchSize) {
        if (cancelled) return;
        const batch = activeMarkets.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (sym) => {
            const existing = customTickBuffersRef.current.get(sym);
            if (!existing || existing.digits.length < 1000) {
              try {
                const filled = await fetch1000TicksForCustomRuleMarket(
                  sym,
                  settings.derivAppId
                );
                if (cancelled) return;
                customTickBuffersRef.current.set(sym, filled);
                setCustomBufferCounts((prev) => ({
                  ...prev,
                  [sym]: filled.digits.length,
                }));
                const lastEp = filled.epochs[filled.epochs.length - 1] ?? 0;
                evaluateAndMaybeExecuteCustomRules(
                  sym,
                  lastEp,
                  filled.lastPrice,
                  filled.pipSize
                );
              } catch {
                // fallback to live tick accumulation if history request fails
              }
            } else {
              const lastEp = existing.epochs[existing.epochs.length - 1] ?? 0;
              setCustomBufferCounts((prev) => ({
                ...prev,
                [sym]: existing.digits.length,
              }));
              evaluateAndMaybeExecuteCustomRules(
                sym,
                lastEp,
                existing.lastPrice,
                existing.pipSize
              );
            }
          })
        );
      }

      if (cancelled) return;

      // 2. Single multiplexed public WS subscription for all active-rule markets
      const isNumericLegacyId = /^\d+$/.test((settings.derivAppId || "").trim());
      const endpoints = [
        "wss://api.derivws.com/trading/v1/options/ws/public",
        ...(isNumericLegacyId
          ? [
              `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(
                settings.derivAppId.trim()
              )}`,
            ]
          : []),
      ];

      const connectMultiplexed = (idx: number) => {
        if (cancelled) return;
        const ws = new WebSocket(endpoints[idx]);
        let opened = false;
        customRuleWsRef.current = ws;

        ws.onopen = () => {
          opened = true;
          if (cancelled) {
            ws.close();
            return;
          }
          setCustomWsConnected(true);
          for (const sym of activeMarkets) {
            try {
              ws.send(JSON.stringify({ ticks: sym, subscribe: 1 }));
            } catch {
              // ignore send error
            }
          }
        };

        ws.onmessage = (ev) => {
          if (cancelled) return;
          try {
            const msg = JSON.parse(String(ev.data)) as {
              msg_type?: string;
              tick?: {
                symbol?: string;
                quote?: number;
                epoch?: number;
                pip_size?: number;
              };
            };
            if (msg.msg_type !== "tick" || !msg.tick?.symbol) return;
            if (typeof msg.tick.quote !== "number") return;

            const sym = msg.tick.symbol;
            const pipSize =
              msg.tick.pip_size ??
              customTickBuffersRef.current.get(sym)?.pipSize ??
              OVER_UNDER_MARKET_MAP[sym]?.defaultPipSize ??
              2;
            const digit = extractLastDigit(msg.tick.quote, pipSize);
            const epoch =
              typeof msg.tick.epoch === "number"
                ? msg.tick.epoch
                : Math.floor(Date.now() / 1000);

            let buf = customTickBuffersRef.current.get(sym);
            if (!buf) {
              buf = {
                digits: [],
                epochs: [],
                pipSize,
                lastPrice: msg.tick.quote,
              };
              customTickBuffersRef.current.set(sym, buf);
            }
            buf.digits.push(digit);
            buf.epochs.push(epoch);
            buf.pipSize = pipSize;
            buf.lastPrice = msg.tick.quote;
            if (buf.digits.length > 1000) {
              buf.digits.shift();
              buf.epochs.shift();
            }

            setCustomBufferCounts((prev) =>
              prev[sym] === buf!.digits.length
                ? prev
                : { ...prev, [sym]: buf!.digits.length }
            );

            evaluateAndMaybeExecuteCustomRules(
              sym,
              epoch,
              msg.tick.quote,
              pipSize
            );
          } catch {
            // ignore non-tick frame parse errors
          }
        };

        ws.onerror = () => {
          setCustomWsConnected(false);
          if (!opened && idx + 1 < endpoints.length) {
            try {
              ws.close();
            } catch {
              // ignore
            }
            connectMultiplexed(idx + 1);
          }
        };

        ws.onclose = () => {
          setCustomWsConnected(false);
        };
      };

      connectMultiplexed(0);
    };

    void initAndSubscribe();

    return () => {
      cancelled = true;
      if (customRuleWsRef.current) {
        try {
          customRuleWsRef.current.onclose = null;
          customRuleWsRef.current.onerror = null;
          customRuleWsRef.current.onmessage = null;
          customRuleWsRef.current.close();
        } catch {
          // ignore
        }
        customRuleWsRef.current = null;
      }
      setCustomWsConnected(false);
    };
  }, [
    activeCustomMarketKey,
    settings.derivAppId,
    evaluateAndMaybeExecuteCustomRules,
  ]);

  const rankedLast10m = useMemo(() => {
    const mapped = last10mEntries.map((e) => {
      if (last10mMode === "OVER_0") {
        return {
          entry: e,
          wins: e.over0.wins,
          losses: e.over0.losses,
          total: e.over0.totalTriggers,
          winRate: e.over0.winRatePct,
          bot: "OVER_0" as OverUnderBotId,
        };
      }
      if (last10mMode === "UNDER_9") {
        return {
          entry: e,
          wins: e.under9.wins,
          losses: e.under9.losses,
          total: e.under9.totalTriggers,
          winRate: e.under9.winRatePct,
          bot: "UNDER_9" as OverUnderBotId,
        };
      }
      return {
        entry: e,
        wins: e.totalCombinedWins,
        losses: e.totalCombinedLosses,
        total: e.totalCombinedTriggers,
        winRate:
          e.totalCombinedTriggers > 0
            ? Number(
                ((e.totalCombinedWins / e.totalCombinedTriggers) * 100).toFixed(
                  1
                )
              )
            : 0,
        bot: e.bestBot,
      };
    });
    return mapped.sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      return a.losses - b.losses;
    });
  }, [last10mEntries, last10mMode]);

  const top10mWinner = rankedLast10m[0] ?? null;

  // Automatically run 1,000-tick backtest when selected market changes
  useEffect(() => {
    if (!activeSignal?.symbol) return;
    if (deepBacktest?.symbol === activeSignal.symbol) return;
    void runDeepBacktest(activeSignal.symbol);
  }, [activeSignal?.symbol, deepBacktest?.symbol, runDeepBacktest]);

  const handleSelectMarket = (sig: OverUnderMarketSignal) => {
    setSelectedSymbol(sig.symbol);
    setTradeResult(null);
    if (botFilter === "OVER_0") {
      setSelectedBotId("OVER_0");
    } else if (botFilter === "UNDER_9") {
      setSelectedBotId("UNDER_9");
    } else if (sig.recommendedBot !== "NONE") {
      setSelectedBotId(sig.recommendedBot);
    }
  };

  const handleExecuteTrade = async () => {
    if (!activeSignal) return;
    const bot =
      selectedBotId === "OVER_0" ? activeSignal.over0 : activeSignal.under9;
    const safeStake = Math.max(0.35, Number(stakeUsd) || 0.35);

    setExecutingTrade(true);
    setTradeResult(null);
    try {
      if (runtimeMode === "backend" && settings.backendUrl.trim()) {
        const res = await fetch(`${settings.backendUrl}/api/trade/execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: autoTrade.derivToken,
            symbol: activeSignal.symbol,
            contractType: bot.contractType,
            stakeUsd: safeStake,
            maxStakeUsd: autoTrade.maxStakeUsd,
            demoOnly: autoTrade.demoOnly,
            predictionDigit: bot.prediction,
            durationTicks: bot.durationTicks,
            durationUnit: "t",
          }),
        });
        const data = (await res.json()) as BrowserTradeResult;
        setTradeResult(data);
      } else {
        const res = await executeBrowserDerivTrade({
          token: autoTrade.derivToken,
          symbol: activeSignal.symbol,
          contractType: bot.contractType,
          stakeUsd: safeStake,
          maxStakeUsd: autoTrade.maxStakeUsd,
          demoOnly: autoTrade.demoOnly,
          predictionDigit: bot.prediction,
          durationTicks: bot.durationTicks,
          durationUnit: "t",
          appId: settings.derivAppId,
        });
        setTradeResult(res);
      }
    } catch (err) {
      setTradeResult({
        ok: false,
        error: err instanceof Error ? err.message : "Trade execution failed",
      });
    } finally {
      setExecutingTrade(false);
    }
  };

  const activeBotEval = activeSignal
    ? selectedBotId === "OVER_0"
      ? activeSignal.over0
      : activeSignal.under9
    : null;

  const activeFreq = activeSignal
    ? distWindow === "w30"
      ? activeSignal.freq30
      : distWindow === "w100"
        ? activeSignal.freq100
        : activeSignal.freq50
    : null;

  const activeBacktest =
    deepBacktest && activeSignal && deepBacktest.symbol === activeSignal.symbol
      ? selectedBotId === "OVER_0"
        ? deepBacktest.over0
        : deepBacktest.under9
      : null;

  const navItemClass = (isActive: boolean) =>
    `flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
      isActive
        ? "bg-white/[0.08] text-white border border-white/[0.08]"
        : "text-slate-400 border border-transparent hover:bg-white/[0.04] hover:text-slate-200"
    }`;

  const mobilePillClass = (isActive: boolean) =>
    `inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
      isActive
        ? "bg-white/[0.1] text-white border border-white/[0.1]"
        : "text-slate-400 border border-white/[0.06] bg-[#0b101b] hover:text-slate-200"
    }`;

  const activeDigits = activeSignal?.recentDigits ?? [];
  const dLen = activeDigits.length;
  const d1 = dLen >= 3 ? activeDigits[dLen - 3] : null;
  const d2 = dLen >= 2 ? activeDigits[dLen - 2] : null;
  const d3 = dLen >= 1 ? activeDigits[dLen - 1] : null;

  return (
    <div className="min-h-screen bg-[#060911] text-slate-100 selection:bg-cyan-500/30 selection:text-cyan-200">
      <ControlBar
        t={t}
        config={config}
        onUpdateConfig={updateConfig}
        runtimeMode={runtimeMode}
        derivConnected={payload?.derivConnected ?? false}
        marketsWarmedUp={payload?.marketsWarmedUp ?? 0}
        totalMarkets={payload?.totalMarkets ?? 24}
        sessionPnL={sessionPnL}
        sessionStatus={sessionStatus}
        onResetSession={resetSession}
        onOpenBotManager={() => setBotManagerOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="mx-auto flex max-w-[1440px] flex-col lg:flex-row">
        {/* Desktop Left Sidebar */}
        <aside className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col lg:justify-between border-r border-white/[0.07] bg-[#060911] px-3 py-5 min-h-[calc(100vh-3.5rem)] sticky top-14 self-start">
          <div className="space-y-5">
            <div>
              <div className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {isSi ? "මෙහෙයුම්" : "Workspace"}
              </div>
              <nav className="space-y-1">
                <Link href="/" className={navItemClass(false)}>
                  <Zap className="h-4 w-4 text-slate-500" />
                  <span>{isSi ? "Signal දසුන" : "Signal Overview"}</span>
                </Link>

                <Link href="/rise-fall/" className={navItemClass(false)}>
                  <TrendingUp className="h-4 w-4 text-emerald-400/80" />
                  <span>
                    {isSi ? "Rise & Fall පර්යන්තය" : "Rise & Fall Terminal"}
                  </span>
                </Link>

                <Link href="/over-under/" className={navItemClass(true)}>
                  <Hash className="h-4 w-4 text-cyan-400" />
                  <span>
                    {isSi ? "Over 0 / Under 9" : "Over 0 / Under 9"}
                  </span>
                </Link>
              </nav>
            </div>

            {/* Live Trigger Summary */}
            <div className="rounded-lg border border-white/[0.07] bg-[#0b101b] p-3 space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-slate-400">
                  <Activity className="h-3.5 w-3.5 text-cyan-400" />
                  {isSi ? "සජීවී Triggers" : "Live Triggers"}
                </span>
                <span className="font-mono text-[10px] text-slate-500">
                  {allSignals.length} mkts
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 border-t border-white/[0.06] pt-2 text-center">
                <div className="rounded bg-[#070a12] py-1.5">
                  <div className="text-[10px] text-slate-500">OVR 0</div>
                  <div className="text-xs font-semibold text-cyan-400 tabular-nums">
                    {over0ReadyCount}
                  </div>
                </div>
                <div className="rounded bg-[#070a12] py-1.5">
                  <div className="text-[10px] text-slate-500">UND 9</div>
                  <div className="text-xs font-semibold text-indigo-400 tabular-nums">
                    {under9ReadyCount}
                  </div>
                </div>
                <div className="rounded bg-[#070a12] py-1.5">
                  <div className="text-[10px] text-slate-500">ARMED</div>
                  <div className="text-xs font-semibold text-amber-300 tabular-nums">
                    {armedCount}
                  </div>
                </div>
              </div>
            </div>

            {/* Bot Rules Reference */}
            <div className="rounded-lg border border-white/[0.07] bg-[#0b101b] p-3 text-[11px] space-y-2">
              <div className="font-semibold uppercase tracking-wider text-[10px] text-slate-400">
                {isSi ? "XML කොන්දේසි" : "XML Rules"}
              </div>
              <div className="rounded bg-[#070a12] p-2">
                <div className="font-semibold text-cyan-300">over 0.xml</div>
                <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                  AAB (221) · BAA (122) · ≤3 &amp; &lt;3
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">
                  DIGITOVER 0 · 5 ticks
                </div>
              </div>
              <div className="rounded bg-[#070a12] p-2">
                <div className="font-semibold text-indigo-300">
                  under 9 .xml
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                  AAB (889) · BAA (988) · ≥7 &amp; &gt;7
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">
                  DIGITUNDER 9 · 5 ticks
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-1 pt-4 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={() => setBotManagerOpen(true)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-slate-400 transition hover:bg-white/[0.04] hover:text-slate-200"
            >
              <Bot className="h-3.5 w-3.5 text-slate-500" />
              <span>{isSi ? "Bots කළමනාකරණය" : "Manage Bots"}</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-slate-400 transition hover:bg-white/[0.04] hover:text-slate-200"
            >
              <Settings className="h-3.5 w-3.5 text-slate-500" />
              <span>{t.settings}</span>
            </button>
          </div>
        </aside>

        {/* Mobile Pill Nav */}
        <nav className="flex lg:hidden items-center gap-1.5 overflow-x-auto border-b border-white/[0.07] bg-[#060911] px-4 py-2.5">
          <Link href="/" className={mobilePillClass(false)}>
            <Zap className="h-3.5 w-3.5 text-slate-400" />
            <span>Overview</span>
          </Link>
          <Link href="/rise-fall/" className={mobilePillClass(false)}>
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
            <span>Rise & Fall</span>
          </Link>
          <Link href="/over-under/" className={mobilePillClass(true)}>
            <Hash className="h-3.5 w-3.5 text-cyan-400" />
            <span>Over 0 / Under 9</span>
          </Link>
        </nav>

        {/* Main Canvas */}
        <main className="flex-1 min-w-0 p-4 lg:p-6 space-y-4">
          {/* V2 Hero Telemetry Ribbon (4 Equal-Height Cards) */}
          {(() => {
            const settledTxs = liveTxs.filter(
              (tx) => tx.status === "WIN" || tx.status === "LOSS"
            );
            const netPnlToday = settledTxs.reduce(
              (sum, tx) => sum + (tx.profit ?? 0),
              0
            );
            const winToday = settledTxs.filter((tx) => tx.status === "WIN").length;
            const lossToday = settledTxs.filter((tx) => tx.status === "LOSS").length;
            return (
              <section
                aria-label="Terminal telemetry overview"
                className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
              >
                {/* Card 1: Session P&L */}
                <article className="flex flex-col justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0b101b] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {isSi ? "Session P&L අද" : "Session P&L Today"}
                    </span>
                    <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      90.0% Base
                    </span>
                  </div>
                  <div className="flex items-end justify-between gap-3">
                    <span
                      className={`font-mono text-2xl font-bold tabular-nums leading-none ${
                        netPnlToday >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {netPnlToday >= 0 ? "+" : ""}${netPnlToday.toFixed(2)}
                    </span>
                    <svg viewBox="0 0 96 28" className="h-7 w-24 shrink-0" aria-hidden="true">
                      <polyline
                        fill="none"
                        stroke={netPnlToday >= 0 ? "#34d399" : "#f43f5e"}
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={
                          netPnlToday >= 0
                            ? "2,22 18,18 32,20 48,12 64,14 80,7 94,4"
                            : "2,6 18,10 32,8 48,16 64,14 80,20 94,24"
                        }
                      />
                    </svg>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-mono tabular-nums">
                      {winToday}W / {lossToday}L · Demo
                    </span>
                    <button
                      type="button"
                      onClick={() => setReportOpen(true)}
                      className="font-semibold text-cyan-300 hover:underline"
                    >
                      Full Report
                    </button>
                  </div>
                </article>

                {/* Card 2: Live Triggers */}
                <article className="flex flex-col justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0b101b] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Live Triggers
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {allSignals.length} / 19 mkts
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] py-1.5 text-center">
                      <span className="block text-[9px] uppercase text-slate-500">OVR 0</span>
                      <span className="font-mono text-lg font-bold text-cyan-300 tabular-nums">
                        {over0ReadyCount}
                      </span>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] py-1.5 text-center">
                      <span className="block text-[9px] uppercase text-slate-500">UND 9</span>
                      <span className="font-mono text-lg font-bold text-emerald-300 tabular-nums">
                        {under9ReadyCount}
                      </span>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] py-1.5 text-center">
                      <span className="block text-[9px] uppercase text-slate-500">ARMED</span>
                      <span className="font-mono text-lg font-bold text-amber-300 tabular-nums">
                        {armedCount}
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {armedRemainingSec > 0
                      ? `Live Watch: ${armedRemainingSec}s left`
                      : "Watching live Deriv tick stream"}
                  </span>
                </article>

                {/* Card 3: Dual Auto-Trader Status */}
                <article className="flex flex-col justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0b101b] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Auto-Traders
                    </span>
                    <span className="font-mono text-[10px] text-purple-300 tabular-nums">
                      AI Rules: {activeCustomRules.length}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#070a12] px-2.5 py-1.5 text-[11px]">
                      <span className="text-slate-300">XML 5-Min Bot</span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          autoEnabled
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-white/[0.05] text-slate-500"
                        }`}
                      >
                        {autoEnabled ? "ON" : "OFF"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#070a12] px-2.5 py-1.5 text-[11px]">
                      <span className="text-slate-300">Custom Rule Bot</span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          customAutoExecute
                            ? "bg-purple-500/25 text-purple-200"
                            : "bg-white/[0.05] text-slate-500"
                        }`}
                      >
                        {customAutoExecute ? "ON" : "OFF"}
                      </span>
                    </div>
                  </div>
                </article>

                {/* Card 4: Active XML Bots */}
                <article className="flex flex-col justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0b101b] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Active XML Bots
                    </span>
                    <button
                      type="button"
                      onClick={() => setBotManagerOpen(true)}
                      className="text-[10px] font-semibold text-emerald-300 hover:underline"
                    >
                      Manage Bots
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#070a12] px-2.5 py-1.5">
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-semibold text-cyan-300">
                          over 0.xml
                        </div>
                        <div className="font-mono text-[9px] text-slate-500">
                          AAB(221) · BAA(122) · ≤3
                        </div>
                      </div>
                      <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                        OVR 0
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#070a12] px-2.5 py-1.5">
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-semibold text-emerald-300">
                          under 9 .xml
                        </div>
                        <div className="font-mono text-[9px] text-slate-500">
                          AAB(889) · BAA(988) · ≥7
                        </div>
                      </div>
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                        UND 9
                      </span>
                    </div>
                  </div>
                </article>
              </section>
            );
          })()}

          {/* Focused Workspace Switcher: Main XML vs Custom AI Rules */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/[0.08] bg-[#0b101b] p-2">
            <div className="inline-flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setWorkspaceTab("MAIN")}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                  workspaceTab === "MAIN"
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                    : "border border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>
                  {isSi ? "Main · XML 5-Min Trader" : "Main · XML 5-Min Trader"}
                </span>
                {autoEnabled && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setWorkspaceTab("CUSTOM")}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                  workspaceTab === "CUSTOM"
                    ? "bg-purple-500/20 text-purple-200 border border-purple-500/40"
                    : "border border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {isSi
                    ? `Custom · AI Rules Trader (${activeCustomRules.length})`
                    : `Custom · AI Rules Trader (${activeCustomRules.length})`}
                </span>
                {customAutoExecute && (
                  <span className="h-1.5 w-1.5 rounded-full bg-purple-400 animate-pulse" />
                )}
              </button>
            </div>

            <span className="px-2 text-[11px] text-slate-500">
              {workspaceTab === "MAIN"
                ? isSi
                  ? "Custom AI Rules background එකේ ක්‍රියාත්මක වේ — tab මාරු කළාට නතර නොවේ."
                  : "Custom AI Rules stay running in the background while viewing Main."
                : isSi
                  ? "XML 5-Min Bot background එකේ ක්‍රියාත්මක වේ — tab මාරු කළාට නතර නොවේ."
                  : "XML 5-Min Bot stays running in the background while viewing Custom."}
            </span>
          </div>

          {/* Statistical Honesty Strip */}
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/20 bg-amber-950/15 px-3.5 py-2.5 text-[11px] text-amber-200/90">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <div>
              <span className="font-semibold text-amber-300">
                {isSi ? "සංඛ්‍යාලේඛන සටහන: " : "Statistical Note: "}
              </span>
              {isSi
                ? "Over 0 සහ Under 9 සඳහා අහඹු පදනම් ජයග්‍රාහී අනුපාතය 90.0% වේ. 1 loss එකක් පියවා ගැනීමට දළ වශයෙන් ජයග්‍රහණ ~10-11ක් අවශ්‍ය විය හැක."
                : "Over 0 and Under 9 both carry a 90.0% random baseline hit rate. Low payout means 1 loss typically requires ~10–11 wins to recover. Always test on Demo first."}
            </div>
          </div>

          {/* === MAIN WORKSPACE: XML 5-MIN DEMO AUTO-TRADER === */}
          <div className={workspaceTab === "MAIN" ? "space-y-4" : "hidden"}>
          {/* Deriv OAuth Account Bar & 5-Min Demo Auto-Trader */}
          <div className="rounded-xl border border-white/[0.08] bg-[#0b101b] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
                  {isSi
                    ? "Deriv Login සහ 5-Min Demo Auto-Trader"
                    : "Deriv Account & 5-Min Demo Auto-Trader"}
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {isSi
                    ? "සෑම විනාඩි 5කට වරක් අවසන් මි.10 100% win markets තෝරා, ඊළඟ විනාඩි 1 තුළ live XML trigger ආපු ගමන් 5t Demo buy කරයි (WIN වූ market එක එම 5m cycle එක අවසන් වන තුරු lock වේ)."
                    : "Every 5 min: selects 100% win markets (last 10m), watches live ticks for 1 min, buys 5t immediately on XML trigger, and locks any market after a WIN until the next cycle."}
                </p>
              </div>

              <DerivAuthWidget
                session={oauthSession}
                demoOnly={true}
                isSi={isSi}
                loading={oauthLoading}
                onLogin={() => void handleDerivLogin()}
                onLogout={handleDerivLogout}
                onSelectAccount={handleSelectOAuthAccount}
              />
            </div>

            {oauthError && (
              <div className="flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{oauthError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.06] pt-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                  <span className="text-slate-500">Stake $</span>
                  <input
                    type="number"
                    min={0.35}
                    step={0.1}
                    value={stakeUsd}
                    onChange={(e) =>
                      setStakeUsd(Math.max(0.35, Number(e.target.value) || 0.35))
                    }
                    className="w-14 bg-transparent text-right font-semibold text-white tabular-nums focus:outline-none"
                  />
                </label>

                <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                  <span className="text-slate-500">Min Wins (10m)</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={autoMinTriggers}
                    onChange={(e) =>
                      setAutoMinTriggers(
                        Math.max(1, Math.min(30, Number(e.target.value) || 9))
                      )
                    }
                    className="w-10 bg-transparent text-right font-semibold text-white tabular-nums focus:outline-none"
                  />
                </label>

                <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                  <span className="text-slate-500">Max Mkts</span>
                  <input
                    type="number"
                    min={1}
                    max={19}
                    value={autoMaxTradesPerCycle}
                    onChange={(e) =>
                      setAutoMaxTradesPerCycle(
                        Math.max(1, Math.min(19, Number(e.target.value) || 10))
                      )
                    }
                    className="w-10 bg-transparent text-right font-semibold text-white tabular-nums focus:outline-none"
                  />
                </label>

                <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                  <span className="text-slate-500">Watch (s)</span>
                  <input
                    type="number"
                    min={15}
                    max={240}
                    step={15}
                    value={autoWatchWindowSec}
                    onChange={(e) =>
                      setAutoWatchWindowSec(
                        Math.max(15, Math.min(240, Number(e.target.value) || 60))
                      )
                    }
                    className="w-11 bg-transparent text-right font-semibold text-white tabular-nums focus:outline-none"
                  />
                </label>

                <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                  <span className="text-slate-500">Loss Ban</span>
                  <select
                    value={lossBanMinutes}
                    onChange={(e) => setLossBanMinutes(Number(e.target.value))}
                    className="bg-transparent font-semibold text-white focus:outline-none"
                  >
                    <option className="bg-[#0b101b]" value={5}>5m</option>
                    <option className="bg-[#0b101b]" value={10}>10m</option>
                    <option className="bg-[#0b101b]" value={20}>20m</option>
                    <option className="bg-[#0b101b]" value={30}>30m</option>
                    <option className="bg-[#0b101b]" value={60}>60m</option>
                    <option className="bg-[#0b101b]" value={-1}>
                      {isSi ? "Until Unban" : "Until Unban"}
                    </option>
                  </select>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={autoEnforceBarrierFilter}
                    onChange={(e) =>
                      setAutoEnforceBarrierFilter(e.target.checked)
                    }
                    className="rounded border-slate-600 bg-[#0b101b] text-cyan-500"
                  />
                  <span>
                    {autoEnforceBarrierFilter
                      ? isSi
                        ? "30t <10%: ON"
                        : "30t <10%: ON"
                      : isSi
                        ? "30t <10%: OFF"
                        : "30t <10%: OFF"}
                  </span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={autoRequireLiveTrigger}
                    onChange={(e) =>
                      setAutoRequireLiveTrigger(e.target.checked)
                    }
                    className="rounded border-slate-600 bg-[#0b101b] text-emerald-500"
                  />
                  <span>Live XML Watch</span>
                </label>

                <label
                  title={
                    isSi
                      ? "Watch කාලය අවසන් වී market එකක් WIN වුණොත්, 5-min timer එක ඉවර වෙනකම් නොඉඳ ඊළඟ scan එක auto-start කරයි."
                      : "When watch window finishes and at least one market wins, immediately restart the next scan cycle."
                  }
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1 text-[11px] text-slate-300"
                >
                  <input
                    type="checkbox"
                    checked={autoRestartAfterWin}
                    onChange={(e) =>
                      setAutoRestartAfterWin(e.target.checked)
                    }
                    className="rounded border-slate-600 bg-[#0b101b] text-amber-500"
                  />
                  <span>Auto-Restart (Win)</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {autoEnabled && (
                  <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 font-mono text-[11px] font-semibold text-cyan-300 tabular-nums">
                    Next: {Math.floor(nextAutoScanSec / 60)}:
                    {String(nextAutoScanSec % 60).padStart(2, "0")}
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-500/20"
                >
                  <FileBarChart2 className="h-3.5 w-3.5" />
                  <span>
                    {isSi ? "Full Report" : "Full Report"}
                    {liveTxs.length > 0 ? ` (${liveTxs.length})` : ""}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={cycleRunning}
                  onClick={() => void run5MinAutoCycle(autoEnabled)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#070a12] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/40 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${cycleRunning ? "animate-spin" : ""}`}
                  />
                  <span>{isSi ? "දැන් Scan කරන්න" : "Run Cycle Now"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = !autoEnabled;
                    setAutoEnabled(next);
                    if (next) {
                      setNextAutoScanSec(AUTO_SCAN_INTERVAL_SEC);
                      void run5MinAutoCycle(true);
                    } else {
                      stopTickWatcher();
                      armedExpiresAtRef.current = 0;
                      setArmedRemainingSec(0);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    autoEnabled
                      ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                      : "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                  }`}
                >
                  {autoEnabled ? (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      <span>Auto-Trade: ON</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      <span>Auto-Trade: OFF</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Active Loss Bans */}
            {Object.entries(lossBans).some(([, exp]) => exp > banClockMs) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-950/20 px-3 py-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-rose-300">
                    {isSi ? "Loss Bans:" : "Loss Bans:"}
                  </span>
                  {Object.entries(lossBans)
                    .filter(([, exp]) => exp > banClockMs)
                    .map(([sym, exp]) => (
                      <span
                        key={sym}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-200 tabular-nums"
                      >
                        <span className="text-white">{sym}</span>
                        <span>{formatBanExpiry(exp, banClockMs)}</span>
                        <button
                          type="button"
                          title={`Unban ${sym}`}
                          onClick={() => {
                            const next = { ...lossBansRef.current };
                            delete next[sym];
                            lossBansRef.current = next;
                            saveLossBans(next);
                            setLossBans(next);
                            setArmedCandidates((prev) =>
                              prev.map((c) =>
                                c.symbol === sym && c.state === "BANNED"
                                  ? {
                                      ...c,
                                      state:
                                        armedRemainingSec > 0
                                          ? "WATCHING"
                                          : "LOSS",
                                    }
                                  : c
                              )
                            );
                          }}
                          className="ml-0.5 rounded px-1 text-rose-300 transition hover:bg-rose-500/30 hover:text-white"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    lossBansRef.current = {};
                    saveLossBans({});
                    setLossBans({});
                  }}
                  className="rounded border border-rose-500/30 px-2 py-0.5 text-[10px] font-medium text-rose-300 transition hover:bg-rose-500/15"
                >
                  {isSi ? "Unban All" : "Unban All"}
                </button>
              </div>
            )}

            {/* Live 1-Min Armed Watch Window Strip */}
            {armedCandidates.length > 0 && (
              <div className="rounded-lg border border-cyan-500/25 bg-cyan-950/15 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        armedRemainingSec > 0
                          ? "bg-cyan-400 animate-pulse"
                          : "bg-slate-500"
                      }`}
                    />
                    <span className="font-semibold text-cyan-200">
                      {armedRemainingSec > 0
                        ? isSi
                          ? `Live XML Watch සක්‍රීයයි · Markets ${armedCandidates.length}ක් නිරීක්ෂණය වේ`
                          : `Live XML Watch Active · ${armedCandidates.length} armed candidate(s)`
                        : isSi
                          ? "Watch කාලය අවසන් — ඊළඟ 5-min scan එක එනතුරු රැඳී සිටී"
                          : "Watch window ended — waiting for next 5-min scan"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] tabular-nums">
                    {armedRemainingSec > 0 && (
                      <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 font-bold text-cyan-300">
                        Watch: {Math.floor(armedRemainingSec / 60)}:
                        {String(armedRemainingSec % 60).padStart(2, "0")}
                      </span>
                    )}
                    <span className="rounded border border-white/[0.08] bg-[#070a12] px-1.5 py-0.5 text-slate-300">
                      Bought: {cyclePurchasesCount}/{autoMaxTradesPerCycle}
                    </span>
                    <span className="rounded border border-white/[0.08] bg-[#070a12] px-1.5 py-0.5 text-slate-400">
                      Ticks: {watchTickCount}
                    </span>
                    {watchBlocked30tCount > 0 && (
                      <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-amber-300">
                        30t Skip: {watchBlocked30tCount}
                      </span>
                    )}
                    <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">
                      Won &amp; Locked:{" "}
                      {new Set(
                        armedCandidates
                          .filter((c) => c.state === "WON_LOCKED")
                          .map((c) => c.symbol)
                      ).size}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {armedCandidates.map((c) => {
                    const chipStyle =
                      c.state === "WON_LOCKED"
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : c.state === "BANNED"
                          ? "border-rose-500/45 bg-rose-500/20 text-rose-200"
                          : c.state === "BUYING" || c.state === "OPEN"
                            ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                            : c.state === "LOSS"
                              ? "border-rose-500/35 bg-rose-500/10 text-rose-300"
                              : armedRemainingSec > 0
                                ? "border-cyan-500/30 bg-[#070a12] text-cyan-200"
                                : "border-white/[0.06] bg-[#070a12] text-slate-500";
                    const banExp = lossBans[c.symbol];
                    const statusLabel =
                      c.state === "WON_LOCKED"
                        ? "WIN · LOCKED"
                        : c.state === "BANNED"
                          ? `BANNED ${banExp && banExp > banClockMs ? formatBanExpiry(banExp, banClockMs) : "LOCK"}`
                          : c.state === "BUYING"
                            ? `${c.lastPattern ?? "XML"} ${c.lastTriple ?? ""} · BUYING`
                            : c.state === "OPEN"
                              ? `${c.lastPattern ?? "XML"} ${c.lastTriple ?? ""} · OPEN`
                              : c.state === "LOSS"
                                ? "LOSS"
                                : armedRemainingSec > 0
                                  ? "WATCHING"
                                  : "IDLE";
                    return (
                      <span
                        key={`${c.symbol}:${c.botId}`}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[10px] ${chipStyle}`}
                      >
                        <span className="font-bold text-white">{c.symbol}</span>
                        <span className="opacity-80">
                          {c.botId === "OVER_0" ? "O0" : "U9"}
                        </span>
                        <span className="opacity-60">{c.wins10m}W/0L</span>
                        <span className="opacity-50">·</span>
                        <span className="font-semibold">{statusLabel}</span>
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Live Transactions & 5-Min Cycle Audit Log */}
            {(liveTxs.length > 0 || cycleAuditLog.length > 0) && (
              <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] pt-3 lg:grid-cols-12">
                <div className="lg:col-span-7 rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                  <div className="mb-2 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-200">
                      {isSi ? "සජීවී ගනුදෙනු (Live Transactions)" : "Live Transactions Feed"}
                    </span>
                    <div className="flex items-center gap-2 font-mono text-[10px] text-slate-400 tabular-nums">
                      <span>
                        W:{liveTxs.filter((t) => t.status === "WIN").length} · L:
                        {liveTxs.filter((t) => t.status === "LOSS").length} · Open:
                        {
                          liveTxs.filter(
                            (t) => t.status === "OPEN" || t.status === "BUYING"
                          ).length
                        }
                      </span>
                      {liveTxs.some(
                        (t) => t.status === "OPEN" && typeof t.contractId === "number"
                      ) && (
                        <button
                          type="button"
                          disabled={syncingResults}
                          onClick={() => void syncOpenContractsFromDeriv()}
                          className="inline-flex items-center gap-1 rounded border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300 transition hover:bg-cyan-500/20 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-2.5 w-2.5 ${syncingResults ? "animate-spin" : ""}`}
                          />
                          <span>{isSi ? "Sync Wins" : "Sync Results"}</span>
                        </button>
                      )}
                    </div>
                  </div>
                  {liveTxs.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-slate-500">
                      {isSi
                        ? "තවම auto-trade කිසිවක් සිදු වී නැත."
                        : "No live Demo transactions yet."}
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-1.5">
                      {liveTxs.slice(0, 40).map((tx) => (
                        <div
                          key={tx.id}
                          className="rounded border border-white/[0.05] bg-[#0b101b] px-2.5 py-1.5 text-[11px] tabular-nums"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-[10px] text-slate-500">
                                {tx.time}
                              </span>
                              <span className="font-semibold text-white">
                                {tx.symbol}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  tx.contractType === "DIGITOVER" ||
                                  tx.botId === "OVER_0"
                                    ? "bg-cyan-500/15 text-cyan-300"
                                    : "bg-indigo-500/15 text-indigo-300"
                                }`}
                              >
                                {tx.contractName ??
                                  (tx.botId === "OVER_0" ? "OVR 0" : "UND 9")}
                              </span>
                              <span className="text-slate-400">
                                ${tx.stakeUsd.toFixed(2)}
                              </span>
                              {tx.contractId && (
                                <span className="font-mono text-[10px] text-slate-500">
                                  #{tx.contractId}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {typeof tx.profit === "number" &&
                                (tx.status === "WIN" || tx.status === "LOSS") && (
                                  <span
                                    className={`font-mono font-bold ${
                                      tx.profit >= 0
                                        ? "text-emerald-400"
                                        : "text-rose-400"
                                    }`}
                                  >
                                    {tx.profit >= 0 ? "+" : ""}$
                                    {tx.profit.toFixed(2)}
                                  </span>
                                )}
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                  tx.status === "WIN"
                                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                                    : tx.status === "LOSS" || tx.status === "ERROR"
                                      ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                                      : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                                }`}
                              >
                                {tx.status}
                              </span>
                            </div>
                          </div>
                          {tx.error && (
                            <div className="mt-1 font-mono text-[10px] text-rose-300/90 break-words">
                              {tx.error}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                  <div className="mb-2 text-[11px] font-semibold text-slate-200">
                    {isSi ? "අවසන් Cycle තීරණ (Audit Log)" : "Latest 5-Min Cycle Decisions"}
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {cycleAuditLog.slice(0, 20).map((a, idx) => (
                      <div
                        key={`${a.symbol}-${a.botId}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded bg-[#0b101b] px-2 py-1 text-[10px]"
                      >
                        <div className="min-w-0 truncate text-slate-300">
                          <span className="font-mono font-semibold text-white">
                            {a.symbol}
                          </span>{" "}
                          ({a.botId === "OVER_0" ? "O0" : "U9"}) · {a.reason}
                        </div>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 font-semibold ${
                            a.outcome === "PURCHASED"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : a.outcome === "ARMED"
                                ? "bg-cyan-500/20 text-cyan-300"
                                : a.outcome === "BLOCKED"
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-white/[0.05] text-slate-500"
                          }`}
                        >
                          {a.outcome}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          </div>
          {/* === END MAIN TOP === */}

          {/* === CUSTOM WORKSPACE: AI RULE ANALYZER & CUSTOM RULE DEMO AUTO-TRADER === */}
          <div className={workspaceTab === "CUSTOM" ? "space-y-4" : "hidden"}>
          {/* Shared Deriv Account Bar inside Custom Workspace */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-500/25 bg-[#0b101b] px-4 py-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-purple-200">
                {isSi
                  ? "Custom AI Rules · Demo Workspace"
                  : "Custom AI Rules · Demo Workspace"}
              </div>
              <div className="text-[11px] text-slate-400">
                {isSi
                  ? "Deriv Demo ගිණුමෙන් සෘජුවම AI rule conditions මත trade කරන්න."
                  : "Analyze, auto-train, save to Firebase RTDB, and auto-trade custom rules strictly on their own conditions."}
              </div>
            </div>
            <DerivAuthWidget
              session={oauthSession}
              demoOnly={true}
              isSi={isSi}
              loading={oauthLoading}
              onLogin={() => void handleDerivLogin()}
              onLogout={handleDerivLogout}
              onSelectAccount={handleSelectOAuthAccount}
            />
          </div>

          {/* Inbuilt AI Rule Analyzer & Firebase Saved Rules */}
          <AiRuleAnalyzerPanel
            savedRules={savedRules}
            rtdbLoading={rtdbLoading}
            rtdbConnected={rtdbConnected}
            rtdbError={rtdbError}
            aiProviders={settings.aiProviders}
            isSi={isSi}
            onSaveRule={handleSaveRule}
            onSaveRulesBatch={handleSaveRulesBatch}
            onToggleRuleActive={handleToggleRuleActive}
            onDeleteRule={handleDeleteRule}
            onRefreshRules={refreshSavedRules}
            trainingState={trainingState}
            trainingRuns={trainingRuns}
            trainingRunning={trainingRunning}
            trainingProgress={trainingProgress}
            autoTrainEnabled={autoTrainEnabled}
            autoTrainIntervalMin={autoTrainIntervalMin}
            autoTrainSaveDiscovered={autoTrainSaveDiscovered}
            autoTrainMarketScope={autoTrainMarketScope}
            autoTrainTickCount={autoTrainTickCount}
            autoTrainDurationTicks={autoTrainDurationTicks}
            feedbackCount={feedbackItems.length}
            latestDiscoveries={latestDiscoveries}
            onToggleAutoTrain={(enabled) => {
              setAutoTrainEnabled(enabled);
              if (enabled && !trainingRunningRef.current) {
                void runAutoTrainAndDiscover();
              }
            }}
            onChangeAutoTrainIntervalMin={setAutoTrainIntervalMin}
            onToggleAutoTrainSaveDiscovered={setAutoTrainSaveDiscovered}
            onChangeAutoTrainMarketScope={setAutoTrainMarketScope}
            onChangeAutoTrainTickCount={setAutoTrainTickCount}
            onChangeAutoTrainDurationTicks={setAutoTrainDurationTicks}
            onRunTrainNow={runAutoTrainAndDiscover}
            onSyncFeedbackNow={handleSyncFeedbackNow}
          />

          {/* Dedicated Custom Rule Demo Auto-Trader (Evaluates ONLY each rule's own conditions) */}
          {(() => {
            const customRuleTxs = liveTxs.filter(
              (tx) => tx.pattern === "CUSTOM_RULE" || Boolean(tx.ruleId)
            );
            const activeCustomBans = Object.entries(customRuleBans).filter(
              ([, exp]) => exp > banClockMs
            );
            return (
              <div className="rounded-xl border border-purple-500/30 bg-[#0b101b] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-purple-400" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-purple-200">
                          {isSi
                            ? `Custom Rule Demo Auto-Trader (${activeCustomRules.length})`
                            : `Custom Rule Demo Auto-Trader (${activeCustomRules.length})`}
                        </h2>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            activeCustomRules.length === 0
                              ? "border-white/[0.1] bg-[#070a12] text-slate-400"
                              : customWsConnected
                                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                : "border-amber-500/35 bg-amber-500/10 text-amber-300"
                          }`}
                        >
                          {activeCustomRules.length === 0
                            ? "NO ACTIVE RULES"
                            : customWsConnected
                              ? "WS LIVE · 1000t"
                              : "CONNECTING..."}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {isSi
                          ? "අලුතින් add කරපු active rules වලට අදාළ conditions වලට විතරක් (XML 10m/30t filter නැතුව) වෙනම run වේ."
                          : "Dedicated runner that evaluates & executes each active custom rule strictly on its own conditions (independent from XML 5-Min Auto-Trader)."}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Custom Rule Parameter Strip (mirroring XML Auto-Trader) */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.06] pt-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                      <span className="text-slate-500">Stake $</span>
                      <input
                        type="number"
                        min={0.35}
                        step={0.1}
                        value={customRuleStakeUsd}
                        onChange={(e) =>
                          setCustomRuleStakeUsd(
                            Math.max(0.35, Number(e.target.value) || 0.35)
                          )
                        }
                        className="w-14 bg-transparent text-right font-semibold text-white tabular-nums focus:outline-none"
                      />
                    </label>

                    <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                      <span className="text-slate-500">Ticks</span>
                      <select
                        value={customRuleDurationTicks}
                        onChange={(e) =>
                          setCustomRuleDurationTicks(Number(e.target.value))
                        }
                        className="bg-transparent font-semibold text-white focus:outline-none"
                      >
                        <option className="bg-[#0b101b]" value={1}>1t</option>
                        <option className="bg-[#0b101b]" value={2}>2t</option>
                        <option className="bg-[#0b101b]" value={3}>3t</option>
                        <option className="bg-[#0b101b]" value={5}>5t</option>
                        <option className="bg-[#0b101b]" value={10}>10t</option>
                      </select>
                    </label>

                    <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                      <span className="text-slate-500">Max Open</span>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={customRuleMaxOpen}
                        onChange={(e) =>
                          setCustomRuleMaxOpen(
                            Math.max(1, Math.min(20, Number(e.target.value) || 5))
                          )
                        }
                        className="w-10 bg-transparent text-right font-semibold text-white tabular-nums focus:outline-none"
                      />
                    </label>

                    <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                      <span className="text-slate-500">Cooldown (s)</span>
                      <input
                        type="number"
                        min={0}
                        max={300}
                        value={customRuleCooldownSec}
                        onChange={(e) =>
                          setCustomRuleCooldownSec(
                            Math.max(0, Math.min(300, Number(e.target.value) || 0))
                          )
                        }
                        className="w-11 bg-transparent text-right font-semibold text-white tabular-nums focus:outline-none"
                      />
                    </label>

                    <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1">
                      <span className="text-slate-500">Loss Ban</span>
                      <select
                        value={customRuleLossBanMinutes}
                        onChange={(e) =>
                          setCustomRuleLossBanMinutes(Number(e.target.value))
                        }
                        className="bg-transparent font-semibold text-white focus:outline-none"
                      >
                        <option className="bg-[#0b101b]" value={0}>Off</option>
                        <option className="bg-[#0b101b]" value={5}>5m</option>
                        <option className="bg-[#0b101b]" value={10}>10m</option>
                        <option className="bg-[#0b101b]" value={20}>20m</option>
                        <option className="bg-[#0b101b]" value={30}>30m</option>
                        <option className="bg-[#0b101b]" value={60}>60m</option>
                        <option className="bg-[#0b101b]" value={-1}>
                          Until Unban
                        </option>
                      </select>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={syncingResults}
                      onClick={() => void syncOpenContractsFromDeriv()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#070a12] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/40 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncingResults ? "animate-spin" : ""}`}
                      />
                      <span>{isSi ? "Sync Wins" : "Sync Wins"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setReportOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-500/20"
                    >
                      <FileBarChart2 className="h-3.5 w-3.5" />
                      <span>
                        Full Report{customRuleTxs.length > 0 ? ` (${customRuleTxs.length})` : ""}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCustomAutoExecute((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        customAutoExecute
                          ? "bg-purple-500 text-slate-950 hover:bg-purple-400"
                          : "border border-purple-500/40 bg-purple-500/15 text-purple-200 hover:bg-purple-500/25"
                      }`}
                    >
                      {customAutoExecute ? (
                        <>
                          <Pause className="h-3.5 w-3.5" />
                          <span>Rule Auto-Trade: ON</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" />
                          <span>Rule Auto-Trade: OFF</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Custom Rule Loss Bans Strip */}
                {activeCustomBans.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-950/20 px-3 py-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-rose-300">
                        Rule Loss Bans:
                      </span>
                      {activeCustomBans.map(([rId, exp]) => {
                        const rObj = savedRules.find((r) => r.id === rId);
                        return (
                          <span
                            key={rId}
                            className="inline-flex items-center gap-1 rounded border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-200 tabular-nums"
                          >
                            <span className="text-white">
                              {rObj ? `${rObj.market} ${rObj.contract}` : rId.slice(0, 12)}
                            </span>
                            <span>{formatBanExpiry(exp, banClockMs)}</span>
                            <button
                              type="button"
                              title="Unban rule"
                              onClick={() => {
                                const next = { ...customRuleBansRef.current };
                                delete next[rId];
                                customRuleBansRef.current = next;
                                saveCustomRuleBans(next);
                                setCustomRuleBans(next);
                              }}
                              className="ml-0.5 rounded px-1 text-rose-300 hover:bg-rose-500/30 hover:text-white"
                            >
                              ×
                            </button>
                          </span>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        customRuleBansRef.current = {};
                        saveCustomRuleBans({});
                        setCustomRuleBans({});
                      }}
                      className="rounded border border-rose-500/30 px-2 py-0.5 text-[10px] font-medium text-rose-300 hover:bg-rose-500/15"
                    >
                      Unban All
                    </button>
                  </div>
                )}

                {/* Side-by-side Custom Rule Live Transactions & Audit Log (mirroring screenshot) */}
                {(customRuleTxs.length > 0 || customRuleAuditLog.length > 0) && (
                  <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] pt-3 lg:grid-cols-12">
                    <div className="lg:col-span-7 rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                      <div className="mb-2 flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-200">
                          {isSi
                            ? "Custom Rule සජීවී ගනුදෙනු"
                            : "Custom Rule Live Transactions"}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                          W:{customRuleTxs.filter((t) => t.status === "WIN").length} · L:
                          {customRuleTxs.filter((t) => t.status === "LOSS").length} · Open:
                          {
                            customRuleTxs.filter(
                              (t) => t.status === "OPEN" || t.status === "BUYING"
                            ).length
                          }
                        </span>
                      </div>
                      {customRuleTxs.length === 0 ? (
                        <div className="py-4 text-center text-[11px] text-slate-500">
                          No custom rule trades yet.
                        </div>
                      ) : (
                        <div className="max-h-48 overflow-y-auto space-y-1.5">
                          {customRuleTxs.slice(0, 40).map((tx) => (
                            <div
                              key={tx.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/[0.05] bg-[#0b101b] px-2.5 py-1.5 text-[11px] tabular-nums"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-mono text-[10px] text-slate-500">
                                  {tx.time}
                                </span>
                                <span className="font-semibold text-white">
                                  {tx.symbol}
                                </span>
                                <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-purple-200">
                                  {tx.contractName ?? tx.botId}
                                </span>
                                <span className="text-slate-400">
                                  ${tx.stakeUsd.toFixed(2)}
                                </span>
                                {tx.contractId && (
                                  <span className="font-mono text-[10px] text-slate-500">
                                    #{tx.contractId}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                {typeof tx.profit === "number" &&
                                  (tx.status === "WIN" || tx.status === "LOSS") && (
                                    <span
                                      className={`font-mono font-bold ${
                                        tx.profit >= 0
                                          ? "text-emerald-400"
                                          : "text-rose-400"
                                      }`}
                                    >
                                      {tx.profit >= 0 ? "+" : ""}$
                                      {tx.profit.toFixed(2)}
                                    </span>
                                  )}
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                    tx.status === "WIN"
                                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                                      : tx.status === "LOSS" || tx.status === "ERROR"
                                        ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                                        : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                                  }`}
                                >
                                  {tx.status}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-5 rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                      <div className="mb-2 text-[11px] font-semibold text-slate-200">
                        {isSi ? "Custom Rule Audit Log" : "Custom Rule Trigger Log"}
                      </div>
                      <div className="max-h-48 overflow-y-auto space-y-1">
                        {customRuleAuditLog.slice(0, 25).map((a, idx) => (
                          <div
                            key={`${a.ruleId}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded bg-[#0b101b] px-2 py-1 text-[10px]"
                          >
                            <div className="min-w-0 truncate text-slate-300">
                              <span className="font-mono font-semibold text-white">
                                {a.symbol}
                              </span>{" "}
                              ({a.contract}) · {a.reason}
                            </div>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 font-semibold ${
                                a.outcome === "PURCHASED" || a.outcome === "WIN"
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : a.outcome === "LOSS"
                                    ? "bg-rose-500/20 text-rose-300"
                                    : a.outcome === "BLOCKED"
                                      ? "bg-amber-500/20 text-amber-300"
                                      : "bg-white/[0.05] text-slate-500"
                              }`}
                            >
                              {a.outcome}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {activeCustomRules.length === 0 ? (
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] py-5 text-center text-xs text-slate-500">
                    {isSi
                      ? "ඉහත AI Rule Analyzer එකෙන් rule එකක් Activate කරන්න — මෙතනින් එයට අදාළ conditions මත විතරක් live run වේ."
                      : "Activate any rule from the AI Rule Analyzer / Saved Library above to monitor and auto-trade it strictly on its own conditions."}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {activeCustomRules.map((rule) => {
                  const ev = customRuleEvals[rule.id];
                  const bufTicks =
                    ev?.bufferedTicks ?? customBufferCounts[rule.market] ?? 0;
                  const warmedUp = ev?.warmedUp ?? bufTicks >= rule.requiredTicks;
                  const matched = ev?.matched ?? false;

                  return (
                    <div
                      key={rule.id}
                      className={`rounded-xl border p-3 space-y-2 transition ${
                        matched
                          ? "border-emerald-500/50 bg-emerald-950/20"
                          : "border-white/[0.08] bg-[#070a12]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-white">
                            {rule.market}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                              rule.contractType === "DIGITOVER"
                                ? "border-cyan-500/35 bg-cyan-500/10 text-cyan-300"
                                : "border-indigo-500/35 bg-indigo-500/10 text-indigo-300"
                            }`}
                          >
                            {rule.contract} ({customRuleDurationTicks}t)
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              matched
                                ? "border-emerald-500/45 bg-emerald-500/20 text-emerald-300 animate-pulse"
                                : !warmedUp
                                  ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                                  : "border-white/[0.08] bg-[#0b101b] text-slate-400"
                            }`}
                          >
                            {matched
                              ? "MATCHED"
                              : !warmedUp
                                ? `WARMING UP (${bufTicks}/${rule.requiredTicks})`
                                : `WAITING (${bufTicks}t)`}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const buf = customTickBuffersRef.current.get(
                                rule.market
                              );
                              const botFallback: OverUnderBotId =
                                rule.contractType === "DIGITOVER"
                                  ? "OVER_0"
                                  : "UNDER_9";
                              void executeTrackedTrade(
                                rule.market,
                                OVER_UNDER_MARKET_MAP[rule.market]?.name ??
                                  rule.market,
                                botFallback,
                                Math.max(0.35, Number(stakeUsd) || 0.35),
                                undefined,
                                {
                                  pattern: "CUSTOM_RULE",
                                  contractType: rule.contractType,
                                  barrier: rule.barrier,
                                  durationTicks: customRuleDurationTicks,
                                  contractName: rule.contract,
                                  ruleId: rule.id,
                                  ruleText: rule.ruleText,
                                  pipSize: buf?.pipSize,
                                  triggerSpot: buf?.lastPrice,
                                  reason: `Manual Execute (${rule.contract}): ${rule.ruleText}`,
                                }
                              );
                            }}
                            className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 transition hover:bg-emerald-500/25"
                          >
                            Execute
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleRuleActive(rule.id, false)
                            }
                            className="rounded border border-white/[0.1] bg-[#0b101b] px-2 py-0.5 text-[10px] text-slate-400 hover:text-white"
                          >
                            Deactivate
                          </button>
                        </div>
                      </div>

                      <div className="font-mono text-[10px] text-cyan-200/90">
                        {rule.ruleText}
                      </div>

                      {ev && ev.clauseResults.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {ev.clauseResults.map((cl, idx) => (
                            <span
                              key={`${cl.raw}-${idx}`}
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                cl.satisfied
                                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                  : "border-white/[0.06] bg-[#0b101b] text-slate-400"
                              }`}
                            >
                              {cl.satisfied ? (
                                <CheckCircle2 className="h-2.5 w-2.5 shrink-0" />
                              ) : (
                                <XCircle className="h-2.5 w-2.5 shrink-0 text-slate-600" />
                              )}
                              <span>{cl.actualDetail}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                  </div>
                )}
              </div>
            );
          })()}

          </div>
          {/* === END CUSTOM WORKSPACE === */}

          {/* === MAIN WORKSPACE: DIGIT REGIME MAP, 10M WINS & 19 MARKETS SCANNER === */}
          <div className={workspaceTab === "MAIN" ? "space-y-4" : "hidden"}>
          {/* V2 Digit Regime Map (100t) for Selected Market */}
          {activeSignal && (
            <section className="rounded-xl border border-white/[0.08] bg-[#0b101b] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                    Digit Regime Map (100t)
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  {activeSignal.symbol} · {isSi ? activeSignal.marketNameSi : activeSignal.marketName}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((dig) => {
                  const pct = activeSignal.freq100?.[dig] ?? 0;
                  const isZero = pct === 0;
                  const isLow = pct > 0 && pct <= 6;
                  const isHigh = pct >= 14;
                  const cellClass = isZero
                    ? "border-amber-500/45 bg-amber-500/15 text-amber-200"
                    : isLow
                      ? "border-cyan-500/45 bg-cyan-500/15 text-cyan-200"
                      : isHigh
                        ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
                        : "border-white/[0.07] bg-[#070a12] text-slate-200";
                  return (
                    <div
                      key={dig}
                      className={`rounded-lg border py-2 text-center font-mono tabular-nums ${cellClass}`}
                    >
                      <div className="text-sm font-bold">{dig}</div>
                      <div className="text-[10px] opacity-85">
                        {pct.toFixed(0)}%
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Last 10 Minutes Most-Wins Market Card */}
          <div className="rounded-xl border border-emerald-500/25 bg-[#0b101b] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-emerald-400" />
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                    {isSi
                      ? "අවසන් මිනිත්තු 10 තුළ වැඩිම Win ලැබූ Market"
                      : "Last 10 Minutes — Most Condition Wins"}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    {isSi
                      ? "over 0.xml සහ under 9 .xml exact trigger conditions (5t) සඳහා Deriv ticks සියල්ල පරීක්ෂා කර ඇත."
                      : "Exact 5-tick backtest of over 0.xml & under 9 .xml triggers across all 19 Over/Under Deriv markets (past 600s)."}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#070a12] p-1">
                  {(
                    [
                      { id: "COMBINED", label: isSi ? "දෙකම" : "Combined" },
                      { id: "OVER_0", label: "Over 0" },
                      { id: "UNDER_9", label: "Under 9" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setLast10mMode(m.id)}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                        last10mMode === m.id
                          ? "bg-white/[0.1] text-emerald-300"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={loadingLast10m}
                  onClick={() => void runLast10mScan()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-emerald-500/40 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${loadingLast10m ? "animate-spin" : ""}`}
                  />
                  {loadingLast10m
                    ? isSi
                      ? "ස්කෑන් වෙමින්..."
                      : "Scanning..."
                    : isSi
                      ? "නැවත බලන්න"
                      : "Scan 10m"}
                </button>
              </div>
            </div>

            {top10mWinner && top10mWinner.total > 0 ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {rankedLast10m.slice(0, 5).map((item, idx) => {
                  const isWinner = idx === 0;
                  return (
                    <button
                      key={item.entry.symbol}
                      type="button"
                      onClick={() => {
                        setSelectedSymbol(item.entry.symbol);
                        setSelectedBotId(item.bot);
                        setTradeResult(null);
                      }}
                      className={`rounded-lg border p-2.5 text-left transition ${
                        isWinner
                          ? "border-emerald-500/45 bg-emerald-500/[0.07] hover:border-emerald-400/70"
                          : "border-white/[0.07] bg-[#070a12] hover:border-white/[0.16]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span
                          className={`font-mono font-bold ${
                            isWinner ? "text-emerald-400" : "text-slate-500"
                          }`}
                        >
                          #{idx + 1} {item.entry.symbol}
                        </span>
                        <span
                          className={`rounded border px-1 py-0.2 font-semibold ${
                            item.bot === "OVER_0"
                              ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-300"
                              : "border-indigo-500/30 bg-indigo-500/10 text-indigo-300"
                          }`}
                        >
                          {item.bot === "OVER_0" ? "OVR 0" : "UND 9"}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-xs font-semibold text-white">
                        {isSi ? item.entry.marketNameSi : item.entry.marketName}
                      </div>
                      <div className="mt-1.5 flex items-baseline justify-between text-[11px] tabular-nums">
                        <span className="font-bold text-emerald-400">
                          {item.wins}W{" "}
                          <span className="font-normal text-rose-400">
                            {item.losses}L
                          </span>
                        </span>
                        <span className="font-semibold text-slate-200">
                          {item.winRate}%
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-lg border border-white/[0.06] bg-[#070a12] px-3 py-3 text-xs text-slate-500 flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-slate-500" />
                <span>
                  {loadingLast10m
                    ? isSi
                      ? "Over/Under Deriv markets 19 හි අවසන් මිනිත්තු 10 දත්ත පරීක්ෂා කරමින්..."
                      : "Scanning last 10 minutes across all 19 Over/Under Deriv markets..."
                    : isSi
                      ? "අවසන් මිනිත්තු 10 තුළ trigger හමු නොවීය."
                      : "No exact triggers found in the last 10 minutes yet."}
                </span>
              </div>
            )}

            {last10mScannedAt && (
              <div className="text-right text-[10px] text-slate-500 tabular-nums">
                {isSi ? "අවසන් පරීක්ෂාව: " : "Last scanned: "}
                {new Date(last10mScannedAt).toLocaleTimeString()}
              </div>
            )}
          </div>

          {/* Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/[0.08] bg-[#0b101b] p-3 text-xs">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.07] bg-[#070a12] p-1">
              {(
                [
                  { id: "ALL", label: isSi ? "සියල්ල" : "All Markets" },
                  { id: "OVER_0", label: "Over 0 (over 0.xml)" },
                  { id: "UNDER_9", label: "Under 9 (under 9 .xml)" },
                  {
                    id: "TRIGGER_READY",
                    label: isSi ? "Triggers / Armed" : "Triggers / Armed",
                  },
                ] as Array<{ id: BotFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setBotFilter(tab.id);
                    if (tab.id === "OVER_0") setSelectedBotId("OVER_0");
                    if (tab.id === "UNDER_9") setSelectedBotId("UNDER_9");
                  }}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    botFilter === tab.id
                      ? "bg-white/[0.1] text-cyan-300"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={groupFilter}
                onChange={(e) =>
                  setGroupFilter(e.target.value as "ALL" | OverUnderMarketGroup)
                }
                className="rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1.5 text-slate-200 focus:outline-none"
              >
                {GROUP_OPTIONS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isSi ? "Market සොයන්න..." : "Search market..."}
                  className="w-40 rounded-lg border border-white/[0.08] bg-[#070a12] py-1.5 pl-8 pr-2.5 text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/40 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* 12-Column Master-Detail Workbench */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left: Ranked Markets List */}
            <section className="lg:col-span-5 rounded-xl border border-white/[0.08] bg-[#0b101b] overflow-hidden flex flex-col max-h-[calc(100vh-14rem)]">
              <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3 text-xs">
                <span className="font-semibold text-slate-200">
                  {isSi ? "ගැලපෙන වෙළඳපොලවල්" : "Matching Markets"}
                </span>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {filteredSignals.length}
                </span>
              </div>

              <div className="divide-y divide-white/[0.05] overflow-y-auto">
                {filteredSignals.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    {allSignals.length === 0
                      ? isSi
                        ? "Deriv සජීවී දත්ත පූරණය වෙමින් පවතී..."
                        : "Warming up live Deriv markets..."
                      : isSi
                        ? "තෝරාගත් පෙරහනට ගැලපෙන market නැත."
                        : "No markets match this filter right now."}
                  </div>
                ) : (
                  filteredSignals.map((sig) => {
                    const isSelected = activeSignal?.symbol === sig.symbol;
                    const displayBot =
                      botFilter === "OVER_0"
                        ? sig.over0
                        : botFilter === "UNDER_9"
                          ? sig.under9
                          : sig.over0.score >= sig.under9.score
                            ? sig.over0
                            : sig.under9;
                    const hasTrigger =
                      sig.over0.triggerState === "TRIGGER_READY" ||
                      sig.under9.triggerState === "TRIGGER_READY";
                    const hasArmed =
                      sig.over0.triggerState === "ARMED_PAIR" ||
                      sig.under9.triggerState === "ARMED_PAIR";

                    return (
                      <button
                        key={sig.symbol}
                        type="button"
                        onClick={() => handleSelectMarket(sig)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition ${
                          isSelected
                            ? "bg-white/[0.06]"
                            : "hover:bg-white/[0.03]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-white">
                              {isSi ? sig.marketNameSi : sig.marketName}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {sig.symbol}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] tabular-nums">
                            <span
                              className={`rounded border px-1.5 py-0.5 font-semibold ${
                                displayBot.botId === "OVER_0"
                                  ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-300"
                                  : "border-indigo-500/30 bg-indigo-500/10 text-indigo-300"
                              }`}
                            >
                              {displayBot.botId === "OVER_0"
                                ? "OVER 0"
                                : "UNDER 9"}
                            </span>
                            {hasTrigger && (
                              <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-300">
                                TRIGGER
                              </span>
                            )}
                            {!hasTrigger && hasArmed && (
                              <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-300">
                                ARMED
                              </span>
                            )}
                            <span className="text-slate-500">
                              0:{sig.over0.barrierPct50}% · 9:
                              {sig.under9.barrierPct50}%
                            </span>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div
                            className={`text-sm font-bold tabular-nums ${
                              displayBot.score >= 68
                                ? "text-emerald-400"
                                : displayBot.score <= 42
                                  ? "text-rose-400"
                                  : "text-slate-200"
                            }`}
                          >
                            {displayBot.score}
                          </div>
                          <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                            d={sig.lastDigit}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            {/* Right: Selected Market Terminal */}
            <section className="lg:col-span-7 space-y-4">
              {!activeSignal ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#0b101b] p-10 text-center text-xs text-slate-500">
                  {isSi
                    ? "වම් පසින් market එකක් තෝරන්න..."
                    : "Select a market from the list to inspect bot conditions."}
                </div>
              ) : (
                <div className="rounded-xl border border-white/[0.08] bg-[#0b101b] p-4 space-y-4">
                  {/* Terminal Header + Live [d1, d2, d3] Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h1 className="text-base font-bold text-white">
                          {isSi
                            ? activeSignal.marketNameSi
                            : activeSignal.marketName}
                        </h1>
                        <span className="rounded border border-white/[0.08] bg-[#070a12] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          {activeSignal.symbol}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                        {activeSignal.lastPrice} · {activeSignal.tickCount}{" "}
                        ticks · Entropy{" "}
                        {(activeSignal.entropy * 100).toFixed(1)}%
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="mr-1 text-[10px] uppercase tracking-wider text-slate-500">
                        Last 3
                      </span>
                      {[
                        { label: "d1", val: d1 },
                        { label: "d2", val: d2 },
                        { label: "d3", val: d3 },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className="flex flex-col items-center rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1"
                        >
                          <span className="text-[9px] text-slate-500">
                            {item.label}
                          </span>
                          <span className="font-mono text-sm font-bold text-white tabular-nums">
                            {item.val ?? "-"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Side-by-Side Bot Condition Cards */}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <BotConditionCard
                      bot={activeSignal.over0}
                      isSi={isSi}
                      selected={selectedBotId === "OVER_0"}
                      onSelect={() => setSelectedBotId("OVER_0")}
                    />
                    <BotConditionCard
                      bot={activeSignal.under9}
                      isSi={isSi}
                      selected={selectedBotId === "UNDER_9"}
                      onSelect={() => setSelectedBotId("UNDER_9")}
                    />
                  </div>

                  {/* Recent 20 Last-Digit Tape */}
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] px-3 py-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">
                        {isSi ? "අවසන් Last Digits" : "Recent Last Digits"}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        Repeat rate {activeSignal.repeatRatePct}%
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {activeSignal.recentDigits.slice(-24).map((digit, i, arr) => {
                        const isLast3 = i >= arr.length - 3;
                        return (
                          <span
                            key={`${i}-${digit}`}
                            className={`inline-flex h-6 w-6 items-center justify-center rounded font-mono text-xs font-semibold tabular-nums ${
                              digit === 0
                                ? "border border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
                                : digit === 9
                                  ? "border border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
                                  : isLast3
                                    ? "border border-white/[0.2] bg-white/[0.08] text-white"
                                    : "bg-white/[0.03] text-slate-400"
                            }`}
                          >
                            {digit}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  {/* Digit Frequency Distribution Chart */}
                  {activeFreq && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-end gap-1 text-[11px]">
                        {(["w30", "w50", "w100"] as WindowKey[]).map((wk) => (
                          <button
                            key={wk}
                            type="button"
                            onClick={() => setDistWindow(wk)}
                            className={`rounded px-2 py-0.5 font-mono transition ${
                              distWindow === wk
                                ? "bg-white/[0.1] text-white"
                                : "text-slate-500 hover:text-slate-300"
                            }`}
                          >
                            {wk.slice(1)}t
                          </button>
                        ))}
                      </div>
                      <DigitDistributionChart
                        freq={activeFreq}
                        windowLabel={
                          distWindow === "w30"
                            ? "30 Ticks"
                            : distWindow === "w100"
                              ? "100 Ticks"
                              : "50 Ticks"
                        }
                      />
                    </div>
                  )}

                  {/* 1,000-Tick Exact XML Backtest Panel */}
                  <div className="rounded-lg border border-white/[0.07] bg-[#070a12] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                        <History className="h-3.5 w-3.5 text-cyan-400" />
                        <span>
                          {isSi
                            ? "1,000-Tick අතීත Bot Backtest"
                            : "1,000-Tick Exact Bot Backtest"}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          ({selectedBotId === "OVER_0"
                            ? "over 0.xml"
                            : "under 9 .xml"}
                          )
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={loadingBacktest}
                        onClick={() => void runDeepBacktest(activeSignal.symbol)}
                        className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#0b101b] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:text-white disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${
                            loadingBacktest ? "animate-spin" : ""
                          }`}
                        />
                        {isSi ? "නැවත පරීක්ෂා" : "Re-scan"}
                      </button>
                    </div>

                    {backtestError && (
                      <div className="flex items-center gap-1.5 text-[11px] text-rose-400">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>{backtestError}</span>
                      </div>
                    )}

                    {activeBacktest ? (
                      <>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-center text-xs">
                          <div className="rounded bg-[#0b101b] p-2">
                            <div className="text-[10px] text-slate-500">
                              Triggers
                            </div>
                            <div className="font-bold text-white tabular-nums">
                              {activeBacktest.totalTriggers}
                            </div>
                          </div>
                          <div className="rounded bg-[#0b101b] p-2">
                            <div className="text-[10px] text-slate-500">
                              W / L
                            </div>
                            <div className="font-bold tabular-nums">
                              <span className="text-emerald-400">
                                {activeBacktest.wins}
                              </span>
                              <span className="text-slate-600"> / </span>
                              <span className="text-rose-400">
                                {activeBacktest.losses}
                              </span>
                            </div>
                          </div>
                          <div className="rounded bg-[#0b101b] p-2">
                            <div className="text-[10px] text-slate-500">
                              Win Rate
                            </div>
                            <div
                              className={`font-bold tabular-nums ${
                                activeBacktest.winRatePct >= 90
                                  ? "text-emerald-400"
                                  : "text-amber-300"
                              }`}
                            >
                              {activeBacktest.winRatePct}%
                            </div>
                          </div>
                          <div className="rounded bg-[#0b101b] p-2">
                            <div className="text-[10px] text-slate-500">
                              vs 90% Base
                            </div>
                            <div
                              className={`font-bold tabular-nums ${
                                activeBacktest.edgePct >= 0
                                  ? "text-emerald-400"
                                  : "text-rose-400"
                              }`}
                            >
                              {activeBacktest.edgePct >= 0 ? "+" : ""}
                              {activeBacktest.edgePct}%
                            </div>
                          </div>
                        </div>

                        {activeBacktest.recentTriggers.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {activeBacktest.recentTriggers.map((tr) => (
                              <span
                                key={tr.index}
                                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] tabular-nums ${
                                  tr.won
                                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                                    : "border-rose-500/35 bg-rose-500/15 text-rose-300"
                                }`}
                              >
                                [{tr.d1},{tr.d2},{tr.d3}] → {tr.exitDigit}{" "}
                                {tr.won ? "W" : "L"}
                              </span>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="text-[11px] text-slate-500">
                        {loadingBacktest
                          ? isSi
                            ? "Ticks 1,000ක් පරීක්ෂා කරමින්..."
                            : "Analyzing 1,000 Deriv ticks..."
                          : isSi
                            ? "දත්ත ලබා ගැනීමට Re-scan click කරන්න."
                            : "Click Re-scan to load 1,000-tick backtest."}
                      </div>
                    )}
                  </div>

                  {/* Direct Deriv Execute Panel */}
                  {activeBotEval && (
                    <div className="rounded-lg border border-white/[0.08] bg-[#070a12] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-white">
                            {isSi
                              ? "Direct Deriv Trade"
                              : "Direct Deriv Execution"}{" "}
                            <span className="font-mono text-[11px] text-cyan-300">
                              {activeBotEval.contractType}{" "}
                              {activeBotEval.prediction} ·{" "}
                              {activeBotEval.durationTicks}t
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {autoTrade.demoOnly
                              ? isSi
                                ? "Demo-Only ආරක්ෂක අගුල සක්‍රීයයි"
                                : "Demo-Only Safety Lock Active"
                              : isSi
                                ? "අවවාදයයි: Live ගිණුම සක්‍රීයයි"
                                : "Warning: Live Account Enabled"}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <label className="flex items-center gap-1 rounded border border-white/[0.08] bg-[#0b101b] px-2 py-1 text-xs">
                            <span className="text-slate-500">$</span>
                            <input
                              type="number"
                              min={0.35}
                              step={0.1}
                              value={stakeUsd}
                              onChange={(e) =>
                                setStakeUsd(
                                  Math.max(0.35, Number(e.target.value) || 0.35)
                                )
                              }
                              className="w-16 bg-transparent text-right font-semibold text-white tabular-nums focus:outline-none"
                            />
                          </label>

                          {oauthSession || autoTrade.derivToken.trim() ? (
                            <button
                              type="button"
                              disabled={
                                executingTrade || sessionStatus !== "ACTIVE"
                              }
                              onClick={() => {
                                if (oauthSession && activeSignal) {
                                  void executeTrackedTrade(
                                    activeSignal.symbol,
                                    isSi
                                      ? activeSignal.marketNameSi
                                      : activeSignal.marketName,
                                    selectedBotId,
                                    Math.max(0.35, Number(stakeUsd) || 0.35),
                                    undefined,
                                    {
                                      pattern: "MANUAL",
                                      reason: isSi
                                        ? "Manual trade click"
                                        : "Manual trade click",
                                      triggerSpot: activeSignal.lastPrice,
                                    }
                                  );
                                } else {
                                  void handleExecuteTrade();
                                }
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
                            >
                              {sessionStatus !== "ACTIVE" && (
                                <Lock className="h-3.5 w-3.5" />
                              )}
                              {executingTrade
                                ? "..."
                                : selectedBotId === "OVER_0"
                                  ? "Trade Over 0"
                                  : "Trade Under 9"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleDerivLogin()}
                              className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-400"
                            >
                              {isSi
                                ? "Deriv Login"
                                : "Login with Deriv"}
                            </button>
                          )}
                        </div>
                      </div>

                      {tradeResult && (
                        <div
                          className={`mt-2.5 rounded border px-3 py-2 text-xs ${
                            tradeResult.ok
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                              : "border-rose-500/30 bg-rose-500/10 text-rose-300"
                          }`}
                        >
                          {tradeResult.ok
                            ? `Executed #${tradeResult.contractId} · Buy $${tradeResult.buyPrice} · Payout $${tradeResult.payout}`
                            : tradeResult.error}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
          </div>
          {/* === END MAIN WORKSPACE === */}
        </main>
      </div>

      <BotManager
        t={t}
        open={botManagerOpen}
        bots={bots}
        onClose={() => setBotManagerOpen(false)}
        onToggleBot={toggleBot}
        onAddBot={addCustomBot}
      />

      <SettingsModal
        t={t}
        open={settingsOpen}
        settings={settings}
        config={config}
        autoTrade={autoTrade}
        onUpdateConfig={updateConfig}
        onSaveAutoTrade={saveAutoTrade}
        onClose={() => setSettingsOpen(false)}
        onSave={saveSettings}
      />

      <OverUnderReportModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        records={liveTxs}
        onClearReport={() => {
          setLiveTxs([]);
          try {
            localStorage.removeItem(REPORT_STORAGE_KEY);
          } catch {
            // ignore
          }
        }}
        isSi={isSi}
      />
    </div>
  );
}

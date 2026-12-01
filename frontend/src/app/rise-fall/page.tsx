"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  confirmRiseFallWithAI,
  evaluateRiseFallFromPrice,
  MARKET_MAP,
  rankRiseFallSignals,
  resolveCandlePlan,
  resolveHigherTimeframe,
  RISE_FALL_TIMEFRAMES,
  type CustomDurationSpec,
  type DurationUnit,
  type HigherTimeframeContext,
  type HistoricalPatternStats,
  type MarketMeta,
  type RiseFallAIConfirmation,
  type RiseFallMarketSignal,
  type RiseFallTimeframe,
} from "@profithub/shared";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  History,
  Lock,
  RefreshCw,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
  Zap,
} from "lucide-react";
import { ControlBar } from "@/components/ControlBar";
import { SettingsModal } from "@/components/SettingsModal";
import { BotManager } from "@/components/BotManager";
import { useScannerEngine } from "@/hooks/useScannerEngine";
import { getTranslations } from "@/lib/i18n";
import {
  analyzeHistoricalSignalOccurrences,
  fetchHigherTimeframeMap,
  fetchRiseFallCandleSignals,
} from "@/lib/riseFallCandleClient";
import {
  executeBrowserDerivTrade,
  type BrowserTradeResult,
} from "@/lib/derivBrowserTrader";

const COOLDOWN_STORAGE_KEY = "profithub_rf_risk_lock_v1";
const COOLDOWN_MS = 15 * 60 * 1000;

function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(
      2,
      "0"
    )}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function RiseFallMiniChart({ signal }: { signal: RiseFallMarketSignal }) {
  const prices = signal.recentSeries;
  const upper = signal.recentUpperBand;
  const middle = signal.recentMiddleBand;
  const lower = signal.recentLowerBand;
  if (prices.length < 2) {
    return (
      <div className="flex h-36 items-center justify-center text-xs text-slate-500">
        Warming up market data...
      </div>
    );
  }
  const allVals = [...prices, ...upper, ...lower];
  const min = Math.min(...allVals);
  const max = Math.max(...allVals);
  const span = max - min || 1;
  const w = 520;
  const h = 150;
  const toPoints = (arr: number[]) =>
    arr
      .map((v, i) => {
        const x = (i / Math.max(1, arr.length - 1)) * w;
        const y = h - ((v - min) / span) * (h - 16) - 8;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-44 w-full rounded-xl bg-slate-950 p-2"
    >
      <polyline
        fill="none"
        stroke="#334155"
        strokeDasharray="4 4"
        strokeWidth="1.5"
        points={toPoints(upper)}
      />
      <polyline
        fill="none"
        stroke="#64748b"
        strokeDasharray="2 2"
        strokeWidth="1"
        points={toPoints(middle)}
      />
      <polyline
        fill="none"
        stroke="#334155"
        strokeDasharray="4 4"
        strokeWidth="1.5"
        points={toPoints(lower)}
      />
      <polyline
        fill="none"
        stroke={
          signal.direction === "FALL"
            ? "#fb7185"
            : signal.direction === "RISE"
              ? "#34d399"
              : "#22d3ee"
        }
        strokeWidth="2.4"
        points={toPoints(prices)}
      />
    </svg>
  );
}

export default function RiseFallPage() {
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

  const [timeframe, setTimeframe] = useState<RiseFallTimeframe>("10t");
  const [customValInput, setCustomValInput] = useState<number>(10);
  const [customUnitInput, setCustomUnitInput] = useState<DurationUnit>("t");
  const [activeDuration, setActiveDuration] = useState<CustomDurationSpec>({
    durationValue: 10,
    durationUnit: "t",
  });

  const [directionFilter, setDirectionFilter] = useState<
    "ALL" | "RISE" | "FALL" | "STRONG"
  >("ALL");
  const [groupFilter, setGroupFilter] = useState<"ALL" | MarketMeta["group"]>(
    "ALL"
  );
  const [search, setSearch] = useState("");
  const [candleSignals, setCandleSignals] = useState<RiseFallMarketSignal[]>(
    []
  );
  const [htf10tMap, setHtf10tMap] = useState<
    Map<string, HigherTimeframeContext>
  >(new Map());
  const [loadingCandles, setLoadingCandles] = useState(false);
  const [candleError, setCandleError] = useState<string | null>(null);
  const [lastCandleSyncAt, setLastCandleSyncAt] = useState<number | null>(null);

  const [selectedSignal, setSelectedSignal] =
    useState<RiseFallMarketSignal | null>(null);

  // Live 1s clock for Candle Countdown + Cooldown timer
  const [nowMs, setNowMs] = useState<number>(Date.now());
  useEffect(() => {
    const tmr = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tmr);
  }, []);

  // Risk Management: 2 Consecutive Losses => 15-min Cooldown Lock
  const [consecutiveLosses, setConsecutiveLosses] = useState<number>(0);
  const [cooldownUntil, setCooldownUntil] = useState<number>(0);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(COOLDOWN_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          consecutiveLosses?: number;
          cooldownUntil?: number;
        };
        setConsecutiveLosses(parsed.consecutiveLosses ?? 0);
        setCooldownUntil(parsed.cooldownUntil ?? 0);
      }
    } catch {
      // ignore
    }
  }, []);

  const persistRiskLock = (losses: number, lockUntil: number) => {
    setConsecutiveLosses(losses);
    setCooldownUntil(lockUntil);
    try {
      localStorage.setItem(
        COOLDOWN_STORAGE_KEY,
        JSON.stringify({ consecutiveLosses: losses, cooldownUntil: lockUntil })
      );
    } catch {
      // ignore
    }
  };

  const recordOutcome = (won: boolean) => {
    if (won) {
      persistRiskLock(0, 0);
    } else {
      const nextLosses = consecutiveLosses + 1;
      const nextLock = nextLosses >= 2 ? Date.now() + COOLDOWN_MS : cooldownUntil;
      persistRiskLock(nextLosses, nextLock);
    }
  };

  const cooldownRemainingSec = Math.max(
    0,
    Math.ceil((cooldownUntil - nowMs) / 1000)
  );
  const isCooldownLocked = cooldownRemainingSec > 0;
  const isTradeLocked = sessionStatus !== "ACTIVE" || isCooldownLocked;

  // Step 2: Historical pattern match state + auto-cache
  const historyCacheRef = useRef<Map<string, HistoricalPatternStats>>(new Map());
  const [checkingHistory, setCheckingHistory] = useState(false);
  const [historyStats, setHistoryStats] =
    useState<HistoricalPatternStats | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Step 3: AI confirmation state
  const [aiConfirming, setAiConfirming] = useState(false);
  const [aiConfirmation, setAiConfirmation] =
    useState<RiseFallAIConfirmation | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  // Step 4: Direct Deriv trade execution state
  const [stakeInput, setStakeInput] = useState<number>(1);
  const [executingTrade, setExecutingTrade] = useState(false);
  const [tradeResult, setTradeResult] = useState<BrowserTradeResult | null>(
    null
  );

  const [botManagerOpen, setBotManagerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const durationPlan = useMemo(
    () =>
      resolveCandlePlan(
        activeDuration.durationValue,
        activeDuration.durationUnit
      ),
    [activeDuration]
  );

  const htfPlan = useMemo(
    () =>
      resolveHigherTimeframe(
        activeDuration.durationValue,
        activeDuration.durationUnit
      ),
    [activeDuration]
  );

  // Live Candle Countdown synced to UTC epoch
  const countdownGranularity =
    durationPlan.granularitySec > 0 ? durationPlan.granularitySec : 60;
  const epochSec = Math.floor(nowMs / 1000);
  const nextCandleSec =
    countdownGranularity - (epochSec % countdownGranularity);

  const selectPreset = (tf: Exclude<RiseFallTimeframe, "custom">) => {
    const cfg = RISE_FALL_TIMEFRAMES.find((x) => x.id === tf);
    if (!cfg) return;
    setTimeframe(tf);
    setCustomValInput(cfg.durationValue);
    setCustomUnitInput(cfg.durationUnit);
    setActiveDuration({
      durationValue: cfg.durationValue,
      durationUnit: cfg.durationUnit,
    });
  };

  const applyManualDuration = (e: React.FormEvent) => {
    e.preventDefault();
    const safeVal = Math.max(1, Number(customValInput) || 1);
    setTimeframe("custom");
    setActiveDuration({
      durationValue: safeVal,
      durationUnit: customUnitInput,
    });
  };

  const loadCandles = useCallback(
    async (dur: CustomDurationSpec) => {
      if (dur.durationUnit === "t") return;
      setLoadingCandles(true);
      setCandleError(null);
      try {
        const list = await fetchRiseFallCandleSignals(dur, settings.derivAppId);
        setCandleSignals(list);
        setLastCandleSyncAt(Date.now());
      } catch (err) {
        setCandleError(
          err instanceof Error ? err.message : "Failed to fetch candle signals"
        );
      } finally {
        setLoadingCandles(false);
      }
    },
    [settings.derivAppId]
  );

  // Refresh MTF HTF (15m EMA50) for 10t live ticks every 60s
  useEffect(() => {
    if (activeDuration.durationUnit !== "t") return;
    let cancelled = false;
    const syncHtf = async () => {
      const m = await fetchHigherTimeframeMap(
        activeDuration,
        settings.derivAppId
      );
      if (!cancelled && m.size > 0) {
        setHtf10tMap(m);
      }
    };
    void syncHtf();
    const tmr = setInterval(() => void syncHtf(), 60_000);
    return () => {
      cancelled = true;
      clearInterval(tmr);
    };
  }, [activeDuration, settings.derivAppId]);

  useEffect(() => {
    if (activeDuration.durationUnit === "t") return;
    void loadCandles(activeDuration);
    const timer = setInterval(() => void loadCandles(activeDuration), 30_000);
    return () => clearInterval(timer);
  }, [activeDuration, loadCandles]);

  // Apply HTF MTF context to 10t live signals too!
  const activeSignals = useMemo(() => {
    if (activeDuration.durationUnit === "t") {
      const baseList = payload?.riseFallSignals ?? [];
      if (htf10tMap.size === 0) {
        return baseList.map((s) => ({
          ...s,
          durationValue: activeDuration.durationValue,
          durationUnit: "t" as const,
        }));
      }
      const adjusted = baseList.map((s) => {
        const meta = MARKET_MAP[s.symbol];
        const htfCtx = htf10tMap.get(s.symbol);
        if (!meta || !htfCtx) {
          return {
            ...s,
            durationValue: activeDuration.durationValue,
            durationUnit: "t" as const,
          };
        }
        // Re-evaluate MTF effect cleanly using live signal properties
        const mtfOk =
          s.direction === "NEUTRAL"
            ? null
            : s.direction === "RISE"
              ? htfCtx.htfEmaAlignment === "BULLISH" || htfCtx.htfAboveEma50
              : htfCtx.htfEmaAlignment === "BEARISH" || !htfCtx.htfAboveEma50;
        let nextConf = s.confidence;
        const nextReasonsEn = [...s.reasonsEn];
        const nextReasonsSi = [...s.reasonsSi];
        const nextWarningsEn = [...s.warningsEn];
        const nextWarningsSi = [...s.warningsSi];
        if (mtfOk === true) {
          nextConf = Math.min(90, nextConf + 5);
          nextReasonsEn.push(
            `MTF Confirmed: ${htfCtx.htfLabelEn} EMA50 supports ${s.direction}`
          );
          nextReasonsSi.push(
            `MTF තහවුරුයි: ${htfCtx.htfLabelSi} EMA50 එකම දිශාවට පවතී`
          );
        } else if (mtfOk === false) {
          nextConf = Math.max(15, nextConf - 15);
          nextWarningsEn.push(
            `⚠️ MTF Conflict: ${htfCtx.htfLabelEn} EMA50 opposes ${s.direction}`
          );
          nextWarningsSi.push(
            `⚠️ ඉහළ කාල රාමුව (${htfCtx.htfLabelSi}) මෙම දිශාවට විරුද්ධයි`
          );
        }
        const strength =
          s.direction === "NEUTRAL" || nextConf < 62 || s.volatilitySkipped
            ? "WAIT"
            : nextConf >= 76 &&
                !s.rsiTrapWarning &&
                !s.volatilitySkipped &&
                mtfOk !== false
              ? "STRONG_SIGNAL"
              : "MODERATE_SIGNAL";
        return {
          ...s,
          durationValue: activeDuration.durationValue,
          durationUnit: "t" as const,
          confidence: nextConf,
          signalStrength10: Math.max(1, Math.min(10, Math.round(nextConf / 9))),
          strength,
          mtfConfirmed: mtfOk,
          htfSummary: `${htfCtx.htfLabelEn}: ${htfCtx.htfEmaAlignment}`,
          reasonsEn: nextReasonsEn,
          reasonsSi: nextReasonsSi,
          warningsEn: nextWarningsEn,
          warningsSi: nextWarningsSi,
        } satisfies RiseFallMarketSignal;
      });
      return rankRiseFallSignals(adjusted);
    }
    return candleSignals;
  }, [activeDuration, payload?.riseFallSignals, candleSignals, htf10tMap]);

  const filteredSignals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeSignals.filter((s) => {
      if (directionFilter === "RISE" && s.direction !== "RISE") return false;
      if (directionFilter === "FALL" && s.direction !== "FALL") return false;
      if (
        directionFilter === "STRONG" &&
        (s.direction === "NEUTRAL" || s.strength !== "STRONG_SIGNAL")
      ) {
        return false;
      }
      if (groupFilter !== "ALL" && s.group !== groupFilter) return false;
      if (!q) return true;
      return (
        s.symbol.toLowerCase().includes(q) ||
        s.marketName.toLowerCase().includes(q) ||
        s.marketNameSi.toLowerCase().includes(q)
      );
    });
  }, [activeSignals, directionFilter, groupFilter, search]);

  const topSignal = useMemo(
    () =>
      filteredSignals.find((s) => s.direction !== "NEUTRAL") ??
      filteredSignals[0] ??
      null,
    [filteredSignals]
  );

  const focusedSignal = selectedSignal ?? topSignal;

  const handleCheckHistory = useCallback(
    async (
      sig: RiseFallMarketSignal,
      force = false
    ): Promise<HistoricalPatternStats | null> => {
      if (sig.direction === "NEUTRAL") return null;
      const cacheKey = `${sig.symbol}:${sig.direction}:${activeDuration.durationValue}${activeDuration.durationUnit}`;
      if (!force && historyCacheRef.current.has(cacheKey)) {
        const cached = historyCacheRef.current.get(cacheKey)!;
        setHistoryStats(cached);
        return cached;
      }
      setCheckingHistory(true);
      setHistoryError(null);
      try {
        const stats = await analyzeHistoricalSignalOccurrences(
          sig,
          activeDuration.durationValue,
          activeDuration.durationUnit,
          settings.derivAppId
        );
        historyCacheRef.current.set(cacheKey, stats);
        setHistoryStats(stats);
        return stats;
      } catch (err) {
        setHistoryError(
          err instanceof Error ? err.message : "Failed to analyze past data"
        );
        return null;
      } finally {
        setCheckingHistory(false);
      }
    },
    [
      activeDuration.durationValue,
      activeDuration.durationUnit,
      settings.derivAppId,
    ]
  );

  // Auto-run Step 2 (Historical Win Rate) whenever topSignal / selectedSignal changes
  useEffect(() => {
    setAiConfirmation(null);
    setAiError(null);
    setTradeResult(null);
    setHistoryError(null);
    if (!focusedSignal || focusedSignal.direction === "NEUTRAL") {
      setHistoryStats(null);
      return;
    }
    const timer = setTimeout(() => {
      void handleCheckHistory(focusedSignal);
    }, 350);
    return () => clearTimeout(timer);
  }, [
    focusedSignal?.symbol,
    focusedSignal?.direction,
    activeDuration.durationValue,
    activeDuration.durationUnit,
    handleCheckHistory,
  ]);

  const handleConfirmWithAI = async (sig: RiseFallMarketSignal) => {
    setAiConfirming(true);
    setAiError(null);
    try {
      let stats = historyStats;
      if (!stats || stats.symbol !== sig.symbol) {
        stats = await handleCheckHistory(sig);
      }

      let res: {
        confirmation: RiseFallAIConfirmation | null;
        errors: string[];
      };
      if (runtimeMode === "backend" && settings.backendUrl.trim()) {
        const apiRes = await fetch(
          `${settings.backendUrl}/api/rise-fall/confirm-ai`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              signal: sig,
              historicalStats: stats,
              providers: settings.aiProviders,
            }),
          }
        );
        res = (await apiRes.json()) as {
          confirmation: RiseFallAIConfirmation | null;
          errors: string[];
        };
      } else {
        res = await confirmRiseFallWithAI(settings.aiProviders, sig, stats);
      }

      if (res.confirmation) {
        setAiConfirmation(res.confirmation);
      } else {
        setAiError(
          res.errors.join(" | ") ||
            "AI confirmation unavailable. Check API keys in Settings."
        );
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "AI confirmation failed");
    } finally {
      setAiConfirming(false);
    }
  };

  const handleExecuteTrade = async (sig: RiseFallMarketSignal) => {
    if (!autoTrade.derivToken.trim() || sig.direction === "NEUTRAL" || isTradeLocked)
      return;
    setExecutingTrade(true);
    setTradeResult(null);
    const safeStake = Math.min(
      Math.max(0.35, Number(stakeInput) || 1),
      autoTrade.maxStakeUsd
    );
    try {
      if (runtimeMode === "backend" && settings.backendUrl.trim()) {
        const res = await fetch(`${settings.backendUrl}/api/trade/execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: autoTrade.derivToken,
            symbol: sig.symbol,
            contractType: sig.contractType,
            stakeUsd: safeStake,
            maxStakeUsd: autoTrade.maxStakeUsd,
            demoOnly: autoTrade.demoOnly,
            durationTicks: activeDuration.durationValue,
            durationUnit: activeDuration.durationUnit,
          }),
        });
        setTradeResult((await res.json()) as BrowserTradeResult);
      } else {
        const res = await executeBrowserDerivTrade({
          token: autoTrade.derivToken,
          symbol: sig.symbol,
          contractType: sig.contractType,
          stakeUsd: safeStake,
          maxStakeUsd: autoTrade.maxStakeUsd,
          demoOnly: autoTrade.demoOnly,
          durationTicks: activeDuration.durationValue,
          durationUnit: activeDuration.durationUnit,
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

  const riseCount = activeSignals.filter((s) => s.direction === "RISE").length;
  const fallCount = activeSignals.filter((s) => s.direction === "FALL").length;
  const strongCount = activeSignals.filter(
    (s) => s.strength === "STRONG_SIGNAL"
  ).length;

  const renderVerificationPipeline = (sig: RiseFallMarketSignal) => (
    <div className="mt-4 space-y-3 border-t border-slate-800 pt-4">
      {/* Step 2: Historical Pattern Verification (Auto-Synced) */}
      <div className="rounded-xl border border-cyan-500/30 bg-slate-950/75 p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-cyan-300">
            <History className="h-4 w-4" />
            <span>
              {isSi
                ? "Step 2: සැබෑ අතීත Win Rate එක (Auto Backtest)"
                : "Step 2: Real Historical Win Rate (Auto-Checked)"}
            </span>
          </div>
          <button
            type="button"
            disabled={checkingHistory || sig.direction === "NEUTRAL"}
            onClick={() => void handleCheckHistory(sig, true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${checkingHistory ? "animate-spin" : ""}`}
            />
            {checkingHistory
              ? isSi
                ? "පරීක්ෂා කරමින්..."
                : "Scanning History..."
              : isSi
                ? "නැවත පරීක්ෂා කරන්න"
                : "Re-scan Past Data"}
          </button>
        </div>

        {historyError && (
          <div className="mt-2 text-rose-400">{historyError}</div>
        )}

        {historyStats && historyStats.symbol === sig.symbol && (
          <div className="mt-3 space-y-3">
            <div className="rounded-lg border border-emerald-500/25 bg-emerald-950/20 px-3 py-2 text-xs text-emerald-200">
              {isSi
                ? `📊 පසුගිය අවස්ථා ${historyStats.matchedOccurrences}න් ${historyStats.winRatePct}%ක් Win (${historyStats.wins}W / ${historyStats.losses}L) · පරීක්ෂා කළ දත්ත: ${historyStats.samplesAnalyzed}`
                : `📊 ${historyStats.winRatePct}% Real Past Win Rate across ${historyStats.matchedOccurrences} matching setups (${historyStats.wins}W / ${historyStats.losses}L) out of ${historyStats.samplesAnalyzed} samples`}
            </div>

            {historyStats.recentMatches.length > 0 && (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                {historyStats.recentMatches.slice(0, 6).map((m, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="font-mono text-slate-400">
                      {new Date(m.epoch * 1000).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <span className="font-mono text-slate-200">
                      {m.entryPrice} → {m.exitPrice}
                    </span>
                    <span
                      className={`font-bold ${
                        m.won ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {m.won ? "WIN" : "LOSS"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Step 3 & Step 4: AI Confirm + Direct Deriv Trade */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* Step 3: AI Confirmation */}
        <div className="rounded-xl border border-indigo-500/35 bg-indigo-950/20 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-indigo-300">
              <Bot className="h-4 w-4" />
              <span>
                {isSi
                  ? "Step 3: AI මඟින් සංඥාව තහවුරු කරන්න"
                  : "Step 3: Confirm Signal with AI"}
              </span>
            </div>
            <button
              type="button"
              disabled={aiConfirming || sig.direction === "NEUTRAL"}
              onClick={() => void handleConfirmWithAI(sig)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 font-bold text-white hover:bg-indigo-400 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {aiConfirming
                ? isSi
                  ? "AI විශ්ලේෂණය..."
                  : "Confirming..."
                : isSi
                  ? "AI Confirm කරන්න"
                  : "Confirm with AI"}
            </button>
          </div>

          {aiError && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-rose-200">
              <span>{aiError}</span>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="rounded bg-rose-500/30 px-2 py-0.5 font-bold text-white"
              >
                {isSi ? "Settings" : "API Settings"}
              </button>
            </div>
          )}

          {aiConfirmation && (
            <div className="mt-3 space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/80 p-3">
              <div className="flex items-center justify-between">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    aiConfirmation.decision === "REJECT"
                      ? "bg-rose-500/20 text-rose-300"
                      : "bg-emerald-500/20 text-emerald-300"
                  }`}
                >
                  <CheckCircle2 className="h-3 w-3" />
                  {aiConfirmation.decision} ({aiConfirmation.verdict})
                </span>
                <span className="text-[10px] text-cyan-300">
                  {aiConfirmation.providerUsed.toUpperCase()} ·{" "}
                  {aiConfirmation.modelUsed}
                </span>
              </div>
              <p className="text-slate-200 leading-relaxed">
                {aiConfirmation.reasonSi}
              </p>
            </div>
          )}
        </div>

        {/* Step 4: Direct Deriv Execution + Cooldown Risk Lock */}
        <div className="rounded-xl border border-amber-500/35 bg-amber-950/15 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-amber-300">
              <Zap className="h-4 w-4" />
              <span>
                {isSi
                  ? "Step 4: කෙලින්ම Deriv Trade දමන්න"
                  : "Step 4: Direct Deriv Execution"}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300">
                Loss Streak: {consecutiveLosses}/2
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  autoTrade.demoOnly
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {autoTrade.demoOnly ? "DEMO LOCK ON" : "LIVE ACCOUNT"}
              </span>
            </div>
          </div>

          {isTradeLocked && (
            <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-rose-200">
              <Lock className="h-4 w-4 shrink-0 text-rose-400" />
              <span>
                {sessionStatus !== "ACTIVE"
                  ? isSi
                    ? "🛑 Session P&L සීමාවට ළඟා වී ඇත — අදට Trade button එක auto-lock කර ඇත."
                    : `🛑 Session Limit (${sessionStatus}) hit — Trading auto-locked for safety.`
                  : isSi
                    ? `🔒 එක දිගට 2ක් පරාජය වූ නිසා 15-min Cooldown Lock ක්‍රියාත්මකයි (${formatMmSs(
                        cooldownRemainingSec
                      )})`
                    : `🔒 15-Min Cooldown Lock (${formatMmSs(
                        cooldownRemainingSec
                      )}) after 2 consecutive losses`}
              </span>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="w-24">
              <span className="text-[11px] text-slate-300">Stake ($)</span>
              <input
                type="number"
                min={0.35}
                max={autoTrade.maxStakeUsd}
                step={0.5}
                value={stakeInput}
                onChange={(e) =>
                  setStakeInput(Math.max(0.35, Number(e.target.value) || 1))
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
              />
            </label>

            <div className="flex-1 min-w-[130px] rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-300">
              {sig.contractType} · {sig.symbol} ·{" "}
              <span className="font-bold text-cyan-300">
                {isSi ? durationPlan.labelSi : durationPlan.labelEn}
              </span>
            </div>

            {autoTrade.derivToken.trim() ? (
              <button
                type="button"
                disabled={
                  executingTrade || isTradeLocked || sig.direction === "NEUTRAL"
                }
                onClick={() => void handleExecuteTrade(sig)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
              >
                <Zap className="h-3.5 w-3.5" />
                {executingTrade
                  ? isSi
                    ? "Trade යවමින්..."
                    : "Executing..."
                  : isTradeLocked
                    ? isSi
                      ? "🔒 අගුළු දමා ඇත"
                      : "🔒 Locked"
                    : isSi
                      ? `Deriv ${sig.direction} දමන්න`
                      : `Trade ${sig.direction} Now`}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 font-bold text-amber-200 hover:bg-amber-500/25"
              >
                {isSi ? "Deriv Token එක් කරන්න" : "Connect Deriv Token"}
              </button>
            )}
          </div>

          {/* Track trade result for 2-loss cooldown discipline */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              {isSi ? "ප්‍රතිඵලය සටහන් කරන්න:" : "Log trade outcome:"}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => recordOutcome(true)}
                className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-semibold text-emerald-300 hover:bg-emerald-500/20"
              >
                + WIN (Reset Streak)
              </button>
              <button
                type="button"
                onClick={() => recordOutcome(false)}
                className="rounded border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 font-semibold text-rose-300 hover:bg-rose-500/20"
              >
                + LOSS
              </button>
            </div>
          </div>

          {tradeResult && (
            <div
              className={`mt-2.5 rounded-lg border px-3 py-2 text-xs ${
                tradeResult.ok
                  ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-200"
                  : "border-rose-500/40 bg-rose-950/40 text-rose-200"
              }`}
            >
              {tradeResult.ok
                ? `✅ Contract #${tradeResult.contractId} opened (${tradeResult.isVirtual ? "Demo" : "Live"}) · Cost: $${tradeResult.buyPrice} · Payout: $${tradeResult.payout}`
                : `❌ ${tradeResult.error}`}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-16 selection:bg-emerald-500 selection:text-slate-950">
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
        onResetSession={() => {
          resetSession();
          persistRiskLock(0, 0);
        }}
        onOpenBotManager={() => setBotManagerOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main className="mx-auto max-w-7xl px-4 mt-5 space-y-5">
        {/* Page Header + Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {isSi ? "ප්‍රධාන Scanner එකට" : "Main Scanner"}
            </Link>
            <div>
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-white sm:text-xl">
                <Activity className="h-5 w-5 text-emerald-400" />
                {isSi
                  ? "📈 Rise & Fall Smart Signal Analyzer (MTF + Trap Filters)"
                  : "📈 Rise & Fall Smart Signal Analyzer (MTF + Trap Filters)"}
              </h2>
              <p className="text-xs text-slate-400">
                {isSi
                  ? `RSI Trap (>65/<35) + ${htfPlan.labelSi} MTF EMA50 + ATR/Volatility පෙරහන් සමඟ`
                  : `Protected by RSI >65/<35 Pullback Filter + ${htfPlan.labelEn} MTF EMA50 + Category Volatility Rules`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 font-mono font-bold text-cyan-200">
              ⏱ Next Candle: {formatMmSs(nextCandleSec)}
            </span>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-bold text-emerald-300">
              RISE: {riseCount}
            </span>
            <span className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 font-bold text-rose-300">
              FALL: {fallCount}
            </span>
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-bold text-amber-300">
              MTF Strong: {strongCount}
            </span>
          </div>
        </div>

        {/* Presets + Manual Ticks/Minutes/Hours Selector + Filters */}
        <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-400">
                <Clock className="h-3.5 w-3.5 text-cyan-400" />
                {isSi ? "ඉක්මන් කාල:" : "Presets:"}
              </span>
              {RISE_FALL_TIMEFRAMES.map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  onClick={() =>
                    selectPreset(tf.id as Exclude<RiseFallTimeframe, "custom">)
                  }
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    timeframe === tf.id
                      ? "bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 shadow-md shadow-emerald-500/20"
                      : "border border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-600"
                  }`}
                >
                  {tf.id === "10t" ? "⚡ " : "⏱ "}
                  {isSi ? tf.labelSi : tf.labelEn}
                </button>
              ))}
            </div>

            <form
              onSubmit={applyManualDuration}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-cyan-500/30 bg-slate-950/80 px-3 py-1.5 text-xs"
            >
              <span className="font-semibold text-cyan-300">
                {isSi ? "අභිරුචි (Manual):" : "Custom:"}
              </span>
              <input
                type="number"
                min={1}
                max={customUnitInput === "h" ? 24 : 1000}
                value={customValInput}
                onChange={(e) =>
                  setCustomValInput(Math.max(1, Number(e.target.value) || 1))
                }
                className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-center font-bold text-white"
              />
              <select
                value={customUnitInput}
                onChange={(e) =>
                  setCustomUnitInput(e.target.value as DurationUnit)
                }
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-semibold text-white"
              >
                <option value="t">Ticks (t)</option>
                <option value="m">{isSi ? "මිනිත්තු (m)" : "Minutes (m)"}</option>
                <option value="h">{isSi ? "පැය (h)" : "Hours (h)"}</option>
              </select>
              <button
                type="submit"
                className="rounded-lg bg-cyan-500 px-3 py-1 font-bold text-slate-950 hover:bg-cyan-400"
              >
                {isSi ? "යොදන්න" : "Apply"}
              </button>
              {activeDuration.durationUnit !== "t" && (
                <button
                  type="button"
                  disabled={loadingCandles}
                  onClick={() => void loadCandles(activeDuration)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-semibold text-cyan-200 hover:border-cyan-500/40 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${loadingCandles ? "animate-spin" : ""}`}
                  />
                </button>
              )}
            </form>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-xs">
            <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-950 p-1">
              {(["ALL", "RISE", "FALL", "STRONG"] as const).map((df) => (
                <button
                  key={df}
                  type="button"
                  onClick={() => setDirectionFilter(df)}
                  className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                    directionFilter === df
                      ? "bg-cyan-500/20 text-cyan-300"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {df === "ALL"
                    ? isSi
                      ? "සියල්ල"
                      : "All"
                    : df === "STRONG"
                      ? "MTF Strong"
                      : df}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={groupFilter}
                onChange={(e) =>
                  setGroupFilter(e.target.value as "ALL" | MarketMeta["group"])
                }
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <option value="ALL">
                  {isSi ? "සියලුම කාණ්ඩ" : "All Groups"}
                </option>
                <option value="VOLATILITY_STANDARD">Standard Volatility</option>
                <option value="VOLATILITY_1S">1s Volatility</option>
                <option value="JUMP">Jump Indices</option>
                <option value="BOOM_CRASH">Crash / Boom</option>
                <option value="STEP">Step Index</option>
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isSi ? "Market සොයන්න..." : "Search market..."}
                  className="w-44 rounded-xl border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-slate-500"
                />
              </div>
            </div>
          </div>
        </div>

        {candleError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
            {candleError}
          </div>
        )}

        {/* #1 Top Rise / Fall Signal Hero Card */}
        <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 p-5 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                {isSi
                  ? `Step 1: #1 හොඳම සංඥාව (${durationPlan.labelSi})`
                  : `Step 1: #1 Top Signal (${durationPlan.labelEn})`}
              </span>
              {topSignal?.mtfConfirmed === true && (
                <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                  ✅ {topSignal.htfSummary}
                </span>
              )}
              {topSignal?.mtfConfirmed === false && (
                <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                  ⚠️ MTF Conflict ({topSignal.htfSummary})
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <span>⏱ Next Candle: {formatMmSs(nextCandleSec)}</span>
              {activeDuration.durationUnit !== "t" && lastCandleSyncAt && (
                <span>
                  Synced: {new Date(lastCandleSyncAt).toLocaleTimeString()}
                </span>
              )}
            </div>
          </div>

          {loadingCandles &&
          activeDuration.durationUnit !== "t" &&
          activeSignals.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-400">
              {isSi
                ? "Deriv වෙතින් LTF + HTF Candles ලබා ගනිමින් පවතී..."
                : `Fetching ${durationPlan.labelEn} + ${htfPlan.labelEn} candles across all 24 markets...`}
            </div>
          ) : topSignal ? (
            <>
              <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex-1 space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedSignal(topSignal)}
                      className="text-left text-2xl font-extrabold text-white hover:text-cyan-300"
                    >
                      {isSi ? topSignal.marketNameSi : topSignal.marketName}{" "}
                      <span className="text-base font-mono text-cyan-400">
                        ({topSignal.symbol})
                      </span>
                    </button>

                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-extrabold ${
                        topSignal.direction === "RISE"
                          ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-300"
                          : topSignal.direction === "FALL"
                            ? "border-rose-400/50 bg-rose-500/20 text-rose-300"
                            : "border-amber-400/50 bg-amber-500/20 text-amber-300"
                      }`}
                    >
                      {topSignal.direction === "RISE" ? (
                        <TrendingUp className="h-4 w-4" />
                      ) : topSignal.direction === "FALL" ? (
                        <TrendingDown className="h-4 w-4" />
                      ) : null}
                      {topSignal.direction === "RISE"
                        ? "RISE (CALL)"
                        : topSignal.direction === "FALL"
                          ? "FALL (PUT)"
                          : "WAIT / NEUTRAL"}
                    </span>
                  </div>

                  {/* Parameter Pills */}
                  <div className="flex flex-wrap gap-2 text-xs">
                    <div className="rounded-xl border border-cyan-500/35 bg-cyan-950/30 px-3 py-1.5 font-semibold text-cyan-200">
                      {isSi ? "කාලය:" : "Duration:"}{" "}
                      <span className="text-white">
                        {isSi ? durationPlan.labelSi : durationPlan.labelEn}
                      </span>
                    </div>
                    <div className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-slate-200">
                      Price:{" "}
                      <span className="font-mono font-bold text-white">
                        {topSignal.lastPrice}
                      </span>
                    </div>
                    <div className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-slate-200">
                      EMA:{" "}
                      <span className="font-bold text-cyan-300">
                        {topSignal.emaAlignment}
                      </span>
                    </div>
                    <div className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-slate-200">
                      ADX:{" "}
                      <span className="font-bold text-white">
                        {topSignal.adx.toFixed(1)}
                      </span>
                    </div>
                    <div
                      className={`rounded-xl border px-3 py-1.5 ${
                        topSignal.rsiTrapWarning
                          ? "border-rose-500/50 bg-rose-950/40 text-rose-200"
                          : "border-slate-700 bg-slate-800/80 text-slate-200"
                      }`}
                    >
                      RSI:{" "}
                      <span className="font-bold">
                        {topSignal.rsi.toFixed(1)}
                      </span>
                    </div>
                    <div className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-slate-200">
                      Slope:{" "}
                      <span className="font-bold text-white">
                        {topSignal.lrAngle.toFixed(1)}°
                      </span>
                    </div>
                    <div
                      className={`rounded-xl border px-3 py-1.5 ${
                        topSignal.nearSR
                          ? "border-amber-500/50 bg-amber-950/40 text-amber-200"
                          : "border-slate-700 bg-slate-800/80 text-slate-200"
                      }`}
                    >
                      Near S/R:{" "}
                      <span className="font-bold">
                        {topSignal.nearSR ? "YES" : "NO"}
                      </span>
                    </div>
                  </div>

                  {/* Reasons & Warnings */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs space-y-1.5">
                    {(isSi ? topSignal.reasonsSi : topSignal.reasonsEn).map(
                      (r, i) => (
                        <div key={i} className="text-slate-200">
                          ✅ {r}
                        </div>
                      )
                    )}
                    {(isSi ? topSignal.warningsSi : topSignal.warningsEn).map(
                      (w, i) => (
                        <div
                          key={i}
                          className="text-amber-300 flex items-center gap-1.5"
                        >
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>{w}</span>
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* Honest Signal Strength (X/10) + Real Past Win Rate */}
                <div className="flex shrink-0 flex-col items-center justify-center rounded-2xl border border-slate-800 bg-slate-950/80 px-6 py-4 min-w-[215px]">
                  <div className="text-3xl font-extrabold text-white">
                    {topSignal.signalStrength10} / 10
                  </div>
                  <div className="text-[11px] uppercase tracking-wider text-slate-400">
                    {isSi
                      ? `Signal Strength (${topSignal.confidence}%)`
                      : `Signal Strength (${topSignal.confidence}%)`}
                  </div>
                  {historyStats && historyStats.symbol === topSignal.symbol ? (
                    <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-center text-[11px] font-bold text-emerald-300">
                      {isSi
                        ? `Past ${historyStats.matchedOccurrences}න් ${historyStats.winRatePct}% Win`
                        : `Past ${historyStats.winRatePct}% (${historyStats.wins}/${historyStats.matchedOccurrences})`}
                    </div>
                  ) : (
                    <div className="mt-2 text-[11px] text-slate-400">
                      {checkingHistory ? "Checking history..." : ""}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedSignal(topSignal)}
                    className="mt-3 w-full rounded-lg bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/25"
                  >
                    {isSi ? "ප්‍රස්තාරය බලන්න" : "Inspect Chart"}
                  </button>
                </div>
              </div>

              {!selectedSignal && renderVerificationPipeline(topSignal)}
            </>
          ) : (
            <div className="py-6 text-sm text-slate-400">
              {t.derivConnecting}
            </div>
          )}
        </section>

        {/* All 24 Markets Table */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-base font-bold text-white">
              {isSi
                ? `සියලුම වෙළඳපොල Rise & Fall වගුව (${filteredSignals.length})`
                : `All Markets Rise & Fall Signals (${filteredSignals.length})`}
            </h3>
            <span className="text-xs text-slate-400">
              {isSi
                ? "අතීත දත්ත, AI Confirm සහ Direct Trade සඳහා ඕනෑම පේළියක් click කරන්න"
                : "Click any row for chart, past matches, AI confirm & direct trade"}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 pr-3">#</th>
                  <th className="py-2.5 pr-3">
                    {isSi ? "වෙළඳපොල" : "Market"}
                  </th>
                  <th className="py-2.5 pr-3">{isSi ? "මිල" : "Price"}</th>
                  <th className="py-2.5 pr-3">{isSi ? "සංඥාව" : "Signal"}</th>
                  <th className="py-2.5 pr-3">
                    {isSi ? "ශක්තිය" : "Strength"}
                  </th>
                  <th className="py-2.5 pr-3">MTF</th>
                  <th className="py-2.5 pr-3">EMA</th>
                  <th className="py-2.5 pr-3">ADX</th>
                  <th className="py-2.5 pr-3">RSI</th>
                  <th className="py-2.5 pr-3">{isSi ? "කාලය" : "Duration"}</th>
                  <th className="py-2.5 text-right">
                    {isSi ? "සටහන / අවදානම" : "Status / Trap"}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredSignals.map((sig, idx) => (
                  <tr
                    key={`${sig.symbol}-${idx}`}
                    onClick={() => setSelectedSignal(sig)}
                    className={`cursor-pointer transition hover:bg-slate-800/60 ${
                      sig.volatilitySkipped ? "opacity-55" : ""
                    }`}
                  >
                    <td className="py-2.5 pr-3 font-mono text-slate-500">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-white">
                        {isSi ? sig.marketNameSi : sig.marketName}
                      </div>
                      <div className="text-[10px] text-cyan-400 font-mono">
                        {sig.symbol}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-200">
                      {sig.lastPrice}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                          sig.direction === "RISE"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : sig.direction === "FALL"
                              ? "bg-rose-500/20 text-rose-300"
                              : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {sig.direction === "RISE"
                          ? "📈 RISE"
                          : sig.direction === "FALL"
                            ? "📉 FALL"
                            : "⏸ WAIT"}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-bold text-white">
                      {sig.signalStrength10}/10{" "}
                      <span className="text-[10px] text-slate-400 font-normal">
                        ({sig.confidence}%)
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      {sig.mtfConfirmed === true ? (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                          ✅ MTF
                        </span>
                      ) : sig.mtfConfirmed === false ? (
                        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                          ⚠️ Conflict
                        </span>
                      ) : (
                        <span className="text-slate-500">-</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold text-slate-300">
                      {sig.emaAlignment}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-300">
                      {sig.adx.toFixed(1)}
                    </td>
                    <td
                      className={`py-2.5 pr-3 font-mono ${
                        sig.rsiTrapWarning
                          ? "font-bold text-rose-400"
                          : "text-slate-300"
                      }`}
                    >
                      {sig.rsi.toFixed(1)}
                    </td>
                    <td className="py-2.5 pr-3 text-cyan-300 font-semibold">
                      {isSi ? durationPlan.labelSi : durationPlan.labelEn}
                    </td>
                    <td className="py-2.5 text-right text-[11px] max-w-xs truncate">
                      {sig.rsiTrapWarning ? (
                        <span className="text-amber-300">
                          ⚠️ RSI Trap ({sig.rsi.toFixed(1)})
                        </span>
                      ) : sig.volatilitySkipped ? (
                        <span className="text-rose-300">
                          🛑 High Volatility Skip
                        </span>
                      ) : (
                        <span className="text-slate-400">
                          {(isSi ? sig.reasonsSi[0] : sig.reasonsEn[0]) || "-"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Signal Deep-Dive Modal */}
      {selectedSignal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400">
                  Rise & Fall Signal Deep-Dive ·{" "}
                  {isSi ? durationPlan.labelSi : durationPlan.labelEn} · Next
                  Candle {formatMmSs(nextCandleSec)}
                </div>
                <h3 className="mt-1 text-xl font-bold text-white">
                  {isSi
                    ? selectedSignal.marketNameSi
                    : selectedSignal.marketName}{" "}
                  ({selectedSignal.symbol}) — {selectedSignal.direction} (
                  {selectedSignal.signalStrength10}/10)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSignal(null)}
                className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4">
              <RiseFallMiniChart signal={selectedSignal} />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <div className="text-slate-400">EMA Stack</div>
                <div className="font-bold text-white">
                  {selectedSignal.emaAlignment}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <div className="text-slate-400">MTF ({htfPlan.labelEn})</div>
                <div className="font-bold text-white">
                  {selectedSignal.htfSummary || "Pending"}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <div className="text-slate-400">ADX / RSI</div>
                <div className="font-bold text-white">
                  {selectedSignal.adx.toFixed(1)} /{" "}
                  {selectedSignal.rsi.toFixed(1)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <div className="text-slate-400">Slope / BB Width</div>
                <div className="font-bold text-white">
                  {selectedSignal.lrAngle.toFixed(1)}° ·{" "}
                  {(selectedSignal.bbWidth * 100).toFixed(2)}%
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs">
              {(isSi ? selectedSignal.reasonsSi : selectedSignal.reasonsEn).map(
                (r, idx) => (
                  <div key={idx} className="text-emerald-200">
                    ✅ {r}
                  </div>
                )
              )}
              {(isSi
                ? selectedSignal.warningsSi
                : selectedSignal.warningsEn
              ).map((w, idx) => (
                <div key={idx} className="text-rose-300">
                  ⚠️ {w}
                </div>
              ))}
            </div>

            {renderVerificationPipeline(selectedSignal)}
          </div>
        </div>
      )}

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
    </div>
  );
}

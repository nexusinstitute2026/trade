"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  confidenceFromIndicatorScore,
  confirmRiseFallWithAI,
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
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  Hash,
  History,
  Lock,
  Minus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  XCircle,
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
      <div className="flex h-36 items-center justify-center rounded-lg border border-white/[0.06] bg-[#070a12] text-xs text-slate-500">
        Warming up market data...
      </div>
    );
  }
  const allVals = [...prices, ...upper, ...lower];
  const min = Math.min(...allVals);
  const max = Math.max(...allVals);
  const span = max - min || 1;
  const w = 520;
  const h = 140;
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
      className="h-36 w-full rounded-lg border border-white/[0.06] bg-[#070a12] p-2"
    >
      <polyline
        fill="none"
        stroke="rgba(148,163,184,0.22)"
        strokeDasharray="4 4"
        strokeWidth="1.25"
        points={toPoints(upper)}
      />
      <polyline
        fill="none"
        stroke="rgba(148,163,184,0.35)"
        strokeDasharray="2 2"
        strokeWidth="1"
        points={toPoints(middle)}
      />
      <polyline
        fill="none"
        stroke="rgba(148,163,184,0.22)"
        strokeDasharray="4 4"
        strokeWidth="1.25"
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
        strokeWidth="2.2"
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
      const nextLock =
        nextLosses >= 2 ? Date.now() + COOLDOWN_MS : cooldownUntil;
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

  // Apply HTF MTF context to 10t live signals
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
        const mtfOk =
          s.direction === "NEUTRAL"
            ? null
            : s.direction === "RISE"
              ? htfCtx.htfEmaAlignment === "BULLISH" || htfCtx.htfAboveEma50
              : htfCtx.htfEmaAlignment === "BEARISH" || !htfCtx.htfAboveEma50;
        let nextScore = s.indicatorScore ?? s.confidence;
        const nextReasonsEn = [...s.reasonsEn];
        const nextReasonsSi = [...s.reasonsSi];
        const nextWarningsEn = [...s.warningsEn];
        const nextWarningsSi = [...s.warningsSi];
        if (mtfOk === true) {
          nextScore = Math.min(90, nextScore + 5);
          nextReasonsEn.push(
            `MTF Confirmed: ${htfCtx.htfLabelEn} EMA50 supports ${s.direction}`
          );
          nextReasonsSi.push(
            `MTF තහවුරුයි: ${htfCtx.htfLabelSi} EMA50 එකම දිශාවට පවතී`
          );
        } else if (mtfOk === false) {
          nextScore = Math.max(15, nextScore - 15);
          nextWarningsEn.push(
            `MTF Conflict: ${htfCtx.htfLabelEn} EMA50 opposes ${s.direction}`
          );
          nextWarningsSi.push(
            `ඉහළ කාල රාමුව (${htfCtx.htfLabelSi}) මෙම දිශාවට විරුද්ධයි`
          );
        }
        const strength =
          s.direction === "NEUTRAL" || nextScore < 62 || s.volatilitySkipped
            ? "WAIT"
            : nextScore >= 76 &&
                !s.rsiTrapWarning &&
                !s.volatilitySkipped &&
                mtfOk !== false
              ? "STRONG_SIGNAL"
              : "MODERATE_SIGNAL";
        return {
          ...s,
          durationValue: activeDuration.durationValue,
          durationUnit: "t" as const,
          indicatorScore: nextScore,
          confidence: confidenceFromIndicatorScore(nextScore),
          signalStrength10: Math.max(
            1,
            Math.min(10, Math.round(nextScore / 9))
          ),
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

  // Auto-focus lock: the detail panel used to jump to whichever market
  // ranked #1 every few seconds, making it hard to read or verify.
  // A new #1 must now hold the top rank for 10s before focus switches.
  // Clicking a market still pins it immediately (selectedSignal).
  const [lockedTopSymbol, setLockedTopSymbol] = useState<string | null>(null);
  const topCandidateRef = useRef<{ symbol: string; since: number } | null>(
    null
  );
  useEffect(() => {
    if (selectedSignal || !topSignal) return;
    if (!lockedTopSymbol) {
      // Wait until most markets have loaded before locking focus;
      // otherwise the first warmed market (often R_10) gets pinned
      // even though it is not the real #1. Until then focus follows
      // the live top signal.
      if (activeSignals.length >= 12) {
        setLockedTopSymbol(topSignal.symbol);
      }
      return;
    }
    if (topSignal.symbol === lockedTopSymbol) {
      topCandidateRef.current = null;
      return;
    }
    const candidate = topCandidateRef.current;
    if (!candidate || candidate.symbol !== topSignal.symbol) {
      topCandidateRef.current = { symbol: topSignal.symbol, since: nowMs };
    } else if (nowMs - candidate.since >= 10_000) {
      setLockedTopSymbol(topSignal.symbol);
      topCandidateRef.current = null;
    }
  }, [selectedSignal, topSignal, lockedTopSymbol, nowMs, activeSignals.length]);

  // Sync selectedSignal with freshest live object if symbol is still in activeSignals
  const focusedSignal = useMemo(() => {
    if (selectedSignal) {
      return (
        activeSignals.find((s) => s.symbol === selectedSignal.symbol) ??
        selectedSignal
      );
    }
    if (lockedTopSymbol) {
      const locked = activeSignals.find((s) => s.symbol === lockedTopSymbol);
      if (locked) return locked;
    }
    return topSignal;
  }, [selectedSignal, activeSignals, topSignal, lockedTopSymbol]);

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

  // Auto-run Step 2 (Historical Win Rate) whenever focusedSignal changes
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
    if (
      !autoTrade.derivToken.trim() ||
      sig.direction === "NEUTRAL" ||
      isTradeLocked
    ) {
      return;
    }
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

  const rfPaper = payload?.paperStats.riseFall ?? null;
  const riseCount = activeSignals.filter((s) => s.direction === "RISE").length;
  const fallCount = activeSignals.filter((s) => s.direction === "FALL").length;
  const mtfCount = activeSignals.filter(
    (s) => s.mtfConfirmed === true
  ).length;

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

  return (
    <div className="min-h-screen bg-[#060911] text-slate-100 selection:bg-emerald-500/30 selection:text-emerald-200">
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

      {/* App Shell: Left Sidebar + Structured Workbench */}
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

                <Link href="/rise-fall/" className={navItemClass(true)}>
                  <TrendingUp className="h-4 w-4 text-emerald-400" />
                  <span>
                    {isSi ? "Rise & Fall පර්යන්තය" : "Rise & Fall Terminal"}
                  </span>
                </Link>

                <Link href="/over-under/" className={navItemClass(false)}>
                  <Hash className="h-4 w-4 text-cyan-400/80" />
                  <span>
                    {isSi ? "Over 0 / Under 9" : "Over 0 / Under 9"}
                  </span>
                </Link>
              </nav>
            </div>

            {/* Live Candle Clock + Signal Counts */}
            <div className="rounded-lg border border-white/[0.07] bg-[#0b101b] p-3 space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-slate-400">
                  <Clock className="h-3.5 w-3.5 text-cyan-400" />
                  {isSi ? "ඊළඟ Candle" : "Next Candle"}
                </span>
                <span className="font-mono font-semibold text-cyan-300 tabular-nums">
                  {formatMmSs(nextCandleSec)}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 border-t border-white/[0.06] pt-2 text-center">
                <div className="rounded bg-[#070a12] py-1.5">
                  <div className="text-[10px] text-slate-500">RISE</div>
                  <div className="text-xs font-semibold text-emerald-400 tabular-nums">
                    {riseCount}
                  </div>
                </div>
                <div className="rounded bg-[#070a12] py-1.5">
                  <div className="text-[10px] text-slate-500">FALL</div>
                  <div className="text-xs font-semibold text-rose-400 tabular-nums">
                    {fallCount}
                  </div>
                </div>
                <div className="rounded bg-[#070a12] py-1.5">
                  <div className="text-[10px] text-slate-500">MTF</div>
                  <div className="text-xs font-semibold text-amber-300 tabular-nums">
                    {mtfCount}
                  </div>
                </div>
              </div>
            </div>

            {/* Cooldown & Account Guard Status */}
            <div className="rounded-lg border border-white/[0.07] bg-[#0b101b] p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  {isSi ? "ආරක්ෂණ තත්ත්වය" : "Risk Guard"}
                </span>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                    autoTrade.demoOnly
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                      : "border-rose-500/25 bg-rose-500/10 text-rose-300"
                  }`}
                >
                  {autoTrade.demoOnly ? "DEMO" : "LIVE"}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>{isSi ? "පරාජයන්" : "Loss Streak"}</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {consecutiveLosses}/2
                </span>
              </div>
              {isTradeLocked && (
                <div className="flex items-center gap-1.5 rounded border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1.5 text-[11px] text-rose-300 tabular-nums">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span>
                    {sessionStatus !== "ACTIVE"
                      ? sessionStatus
                      : `Lock ${formatMmSs(cooldownRemainingSec)}`}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1 border-t border-white/[0.06] pt-4">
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

        {/* Mobile / Tablet Compact Horizontal Pill Bar (< lg) */}
        <nav className="flex lg:hidden items-center justify-between gap-2 overflow-x-auto border-b border-white/[0.07] bg-[#060911] px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <Link href="/" className={mobilePillClass(false)}>
              <Zap className="h-3.5 w-3.5 text-slate-400" />
              <span>{isSi ? "Signal දසුන" : "Signal Overview"}</span>
            </Link>
            <Link href="/rise-fall/" className={mobilePillClass(true)}>
              <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
              <span>{isSi ? "Rise & Fall" : "Rise & Fall Terminal"}</span>
            </Link>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-[11px] font-mono tabular-nums">
            <span className="rounded border border-white/[0.07] bg-[#0b101b] px-2 py-1 text-cyan-300">
              {formatMmSs(nextCandleSec)}
            </span>
            <span className="text-emerald-400">R:{riseCount}</span>
            <span className="text-rose-400">F:{fallCount}</span>
          </div>
        </nav>

        {/* Main Terminal Canvas */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 pb-16 space-y-4">
          {/* Header + Timeframe & Filter Toolbar */}
          <section className="rounded-xl border border-white/[0.08] bg-[#0b101b] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight text-white sm:text-lg">
                  <Activity className="h-4 w-4 text-emerald-400" />
                  <span>
                    {isSi
                      ? "Rise & Fall ස්මාර්ට් සංඥා පර්යන්තය"
                      : "Rise & Fall Smart Signal Terminal"}
                  </span>
                </h1>
                <p className="mt-0.5 text-xs text-slate-400">
                  {isSi
                    ? `RSI Trap (>65/<35) + ${htfPlan.labelSi} MTF EMA50 + ATR/Volatility පෙරහන් සමඟ`
                    : `RSI Pullback Filter (>65/<35) · ${htfPlan.labelEn} MTF EMA50 · Category Volatility Rules`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {activeDuration.durationUnit !== "t" && lastCandleSyncAt && (
                  <span className="rounded-md border border-white/[0.06] bg-[#070a12] px-2.5 py-1 font-mono text-slate-400 tabular-nums">
                    Synced {new Date(lastCandleSyncAt).toLocaleTimeString()}
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.07] bg-[#070a12] px-2.5 py-1 font-mono text-cyan-300 tabular-nums">
                  <Clock className="h-3 w-3" />
                  {formatMmSs(nextCandleSec)}
                </span>
              </div>
            </div>

            {/* Timeframe Presets + Custom Duration */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] font-medium text-slate-500">
                  {isSi ? "කාල රාමු:" : "Timeframe:"}
                </span>
                {RISE_FALL_TIMEFRAMES.map((tf) => (
                  <button
                    key={tf.id}
                    type="button"
                    onClick={() =>
                      selectPreset(tf.id as Exclude<RiseFallTimeframe, "custom">)
                    }
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition tabular-nums ${
                      timeframe === tf.id
                        ? "bg-emerald-500 text-slate-950 font-semibold"
                        : "border border-white/[0.07] bg-[#070a12] text-slate-300 hover:border-white/[0.16] hover:text-white"
                    }`}
                  >
                    {isSi ? tf.labelSi : tf.labelEn}
                  </button>
                ))}
              </div>

              <form
                onSubmit={applyManualDuration}
                className="flex flex-wrap items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#070a12] px-2.5 py-1 text-xs"
              >
                <span className="text-[11px] text-slate-400">
                  {isSi ? "අභිරුචි:" : "Custom:"}
                </span>
                <input
                  type="number"
                  min={1}
                  max={customUnitInput === "h" ? 24 : 1000}
                  value={customValInput}
                  onChange={(e) =>
                    setCustomValInput(Math.max(1, Number(e.target.value) || 1))
                  }
                  className="w-16 rounded border border-white/[0.08] bg-[#0b101b] px-2 py-0.5 text-center font-medium text-white tabular-nums focus:border-cyan-500/50 focus:outline-none"
                />
                <select
                  value={customUnitInput}
                  onChange={(e) =>
                    setCustomUnitInput(e.target.value as DurationUnit)
                  }
                  className="rounded border border-white/[0.08] bg-[#0b101b] px-2 py-0.5 font-medium text-slate-200 focus:outline-none"
                >
                  <option value="t">Ticks (t)</option>
                  <option value="m">
                    {isSi ? "මිනිත්තු (m)" : "Minutes (m)"}
                  </option>
                  <option value="h">{isSi ? "පැය (h)" : "Hours (h)"}</option>
                </select>
                <button
                  type="submit"
                  className="rounded bg-white/[0.1] px-2.5 py-0.5 text-xs font-semibold text-white transition hover:bg-white/[0.16]"
                >
                  {isSi ? "යොදන්න" : "Apply"}
                </button>
                {activeDuration.durationUnit !== "t" && (
                  <button
                    type="button"
                    disabled={loadingCandles}
                    onClick={() => void loadCandles(activeDuration)}
                    title={isSi ? "නැවත පූරණය කරන්න" : "Refresh candles"}
                    className="rounded border border-white/[0.08] bg-[#0b101b] p-1 text-slate-300 transition hover:text-white disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${loadingCandles ? "animate-spin" : ""}`}
                    />
                  </button>
                )}
              </form>
            </div>

            {/* Direction, Group & Search Filters */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.06] pt-3 text-xs">
              <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#070a12] p-1">
                {(["ALL", "RISE", "FALL", "STRONG"] as const).map((df) => (
                  <button
                    key={df}
                    type="button"
                    onClick={() => setDirectionFilter(df)}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      directionFilter === df
                        ? "bg-white/[0.1] text-cyan-300"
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
                    setGroupFilter(
                      e.target.value as "ALL" | MarketMeta["group"]
                    )
                  }
                  className="rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:outline-none"
                >
                  <option value="ALL">
                    {isSi ? "සියලුම කාණ්ඩ" : "All Groups"}
                  </option>
                  <option value="VOLATILITY_STANDARD">
                    Standard Volatility
                  </option>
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
                    className="w-44 rounded-lg border border-white/[0.08] bg-[#070a12] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500/50 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Risk disclaimer (always visible, not hover-only) */}
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-xs leading-relaxed text-amber-200/90">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <p>
              <span className="font-semibold text-amber-300">
                {t.rfRiskDisclaimerTitle}:{" "}
              </span>
              {t.rfRiskDisclaimerBody}
            </p>
          </div>

          {candleError && (
            <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.06] px-4 py-2.5 text-xs text-rose-300">
              {candleError}
            </div>
          )}

          {/* 12-Column Master-Detail Workbench */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
            {/* Left (5 cols): Scrollable Signal List */}
            <section className="lg:col-span-5 rounded-xl border border-white/[0.08] bg-[#0b101b] overflow-hidden">
              <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {isSi
                    ? `වෙළඳපොල සංඥා (${filteredSignals.length})`
                    : `Market Signals (${filteredSignals.length})`}
                </h2>
                <span className="rounded border border-white/[0.06] bg-[#070a12] px-2 py-0.5 text-[10px] font-medium text-cyan-300">
                  {isSi ? durationPlan.labelSi : durationPlan.labelEn}
                </span>
              </div>

              {loadingCandles &&
              activeDuration.durationUnit !== "t" &&
              activeSignals.length === 0 ? (
                <div className="px-4 py-12 text-center text-xs text-slate-400">
                  {isSi
                    ? "Deriv වෙතින් LTF + HTF Candles ලබා ගනිමින් පවතී..."
                    : `Fetching ${durationPlan.labelEn} + ${htfPlan.labelEn} candles across 24 markets...`}
                </div>
              ) : filteredSignals.length === 0 ? (
                <div className="px-4 py-12 text-center text-xs text-slate-500">
                  {activeSignals.length === 0
                    ? t.derivConnecting
                    : isSi
                      ? "ගැලපෙන සංඥා හමු නොවීය"
                      : "No signals match current filters"}
                </div>
              ) : (
                <div className="max-h-[760px] overflow-y-auto divide-y divide-white/[0.05]">
                  {filteredSignals.map((sig, idx) => {
                    const isFocused = focusedSignal?.symbol === sig.symbol;
                    const isTopPick = topSignal?.symbol === sig.symbol;
                    return (
                      <button
                        key={`${sig.symbol}-${idx}`}
                        type="button"
                        onClick={() => setSelectedSignal(sig)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition ${
                          isFocused
                            ? "bg-white/[0.06] border-l-2 border-l-emerald-400"
                            : "hover:bg-white/[0.03] border-l-2 border-l-transparent"
                        } ${sig.volatilitySkipped ? "opacity-55" : ""}`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="truncate text-xs font-semibold text-slate-100"
                              title={isSi ? sig.marketNameSi : sig.marketName}
                            >
                              {isSi ? sig.marketNameSi : sig.marketName}
                            </span>
                            {isTopPick && (
                              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-emerald-300">
                                #1
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 tabular-nums">
                            <span className="text-cyan-400/90">{sig.symbol}</span>
                            <span>{sig.lastPrice}</span>
                            <span>RSI {sig.rsi.toFixed(1)}</span>
                            {sig.mtfConfirmed === true && (
                              <span className="text-emerald-400">MTF</span>
                            )}
                            {sig.mtfConfirmed === false && (
                              <span className="text-amber-400">Conflict</span>
                            )}
                            {sig.rsiTrapWarning && (
                              <span className="text-rose-400">Trap</span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${
                              sig.direction === "RISE"
                                ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                                : sig.direction === "FALL"
                                  ? "border-rose-500/25 bg-rose-500/10 text-rose-300"
                                  : "border-white/[0.08] bg-[#070a12] text-slate-400"
                            }`}
                          >
                            {sig.direction === "RISE" ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : sig.direction === "FALL" ? (
                              <TrendingDown className="h-3 w-3" />
                            ) : (
                              <Minus className="h-3 w-3" />
                            )}
                            {sig.direction === "NEUTRAL" ? "WAIT" : sig.direction}
                          </span>
                          <span
                            className="text-[11px] font-medium text-slate-300 tabular-nums"
                            title="Estimated confidence (uncalibrated, capped at 60%) — not a measured win rate"
                          >
                            {sig.signalStrength10}/10 · ~{sig.confidence}%{" "}
                            <span className="text-[9px] text-slate-500">
                              {isSi ? "ඇස්ත." : "est."}
                            </span>
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Right (7 cols): Execution & Validation Terminal */}
            <section className="lg:col-span-7 rounded-xl border border-white/[0.08] bg-[#0b101b] p-5">
              {focusedSignal ? (
                <div className="space-y-4">
                  {/* Terminal Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          {isSi
                            ? "විශ්ලේෂණ සහ Trade පර්යන්තය"
                            : "Execution & Validation Terminal"}
                        </span>
                        {focusedSignal.mtfConfirmed === true && (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            {focusedSignal.htfSummary}
                          </span>
                        )}
                        {focusedSignal.mtfConfirmed === false && (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                            <AlertTriangle className="h-3 w-3" />
                            MTF Conflict ({focusedSignal.htfSummary})
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                        <h2 className="text-xl font-semibold tracking-tight text-white">
                          {isSi
                            ? focusedSignal.marketNameSi
                            : focusedSignal.marketName}
                        </h2>
                        <span className="font-mono text-xs text-cyan-400">
                          {focusedSignal.symbol}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold ${
                            focusedSignal.direction === "RISE"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                              : focusedSignal.direction === "FALL"
                                ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                                : "border-white/[0.08] bg-[#070a12] text-slate-300"
                          }`}
                        >
                          {focusedSignal.direction === "RISE" ? (
                            <TrendingUp className="h-3.5 w-3.5" />
                          ) : focusedSignal.direction === "FALL" ? (
                            <TrendingDown className="h-3.5 w-3.5" />
                          ) : null}
                          {focusedSignal.direction === "RISE"
                            ? "RISE (CALL)"
                            : focusedSignal.direction === "FALL"
                              ? "FALL (PUT)"
                              : "WAIT / NEUTRAL"}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {topSignal &&
                        focusedSignal.symbol !== topSignal.symbol && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSignal(null);
                              setLockedTopSymbol(topSignal.symbol);
                              topCandidateRef.current = null;
                            }}
                            className="rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:text-white"
                          >
                            {isSi ? "#1 සංඥාවට" : "Focus #1 Top"}
                          </button>
                        )}
                      <div className="text-right">
                        <div className="text-lg font-bold leading-none text-white tabular-nums">
                          {focusedSignal.signalStrength10}/10
                        </div>
                        <div className="mt-0.5 text-[10px] uppercase tracking-wider text-slate-500 tabular-nums">
                          ~{focusedSignal.confidence}%{" "}
                          {isSi ? "ඇස්තමේන්තු විශ්වාසය" : "Est. Confidence"}
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-600">
                          {isSi
                            ? "ජයග්‍රහණ අනුපාතයක් නොවේ"
                            : "Not a measured win rate"}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Mini Sparkline Chart */}
                  <RiseFallMiniChart signal={focusedSignal} />

                  {/* Uniform 4-Column Technical Metrics Strip */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                      <div className="text-[11px] text-slate-500">
                        {isSi ? "මිල / කාලය" : "Price · Duration"}
                      </div>
                      <div className="mt-1 text-sm font-semibold text-white tabular-nums">
                        {focusedSignal.lastPrice}
                      </div>
                      <div className="text-[10px] text-cyan-400">
                        {isSi ? durationPlan.labelSi : durationPlan.labelEn}
                      </div>
                    </div>

                    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                      <div className="text-[11px] text-slate-500">
                        EMA · MTF
                      </div>
                      <div className="mt-1 text-sm font-semibold text-cyan-300">
                        {focusedSignal.emaAlignment}
                      </div>
                      <div className="truncate text-[10px] text-slate-400">
                        {focusedSignal.htfSummary || htfPlan.labelEn}
                      </div>
                    </div>

                    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                      <div className="text-[11px] text-slate-500">
                        ADX · RSI
                      </div>
                      <div className="mt-1 flex items-baseline gap-1.5 text-sm font-semibold tabular-nums">
                        <span className="text-white">
                          {focusedSignal.adx.toFixed(1)}
                        </span>
                        <span className="text-slate-600">/</span>
                        <span
                          className={
                            focusedSignal.rsiTrapWarning
                              ? "text-rose-400"
                              : "text-slate-200"
                          }
                        >
                          {focusedSignal.rsi.toFixed(1)}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {focusedSignal.rsiTrapWarning
                          ? "RSI Trap Active"
                          : "Pullback OK"}
                      </div>
                    </div>

                    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                      <div className="text-[11px] text-slate-500">
                        Slope · S/R
                      </div>
                      <div className="mt-1 text-sm font-semibold text-white tabular-nums">
                        {focusedSignal.lrAngle.toFixed(1)}° ·{" "}
                        {(focusedSignal.bbWidth * 100).toFixed(2)}%
                      </div>
                      <div
                        className={`text-[10px] ${
                          focusedSignal.nearSR
                            ? "text-amber-400"
                            : "text-slate-500"
                        }`}
                      >
                        {focusedSignal.nearSR ? "Near S/R Zone" : "Clear S/R"}
                      </div>
                    </div>
                  </div>

                  {/* Reasons & Warnings */}
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3.5 text-xs space-y-1.5">
                    {(isSi
                      ? focusedSignal.reasonsSi
                      : focusedSignal.reasonsEn
                    ).map((r, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-2 text-slate-300"
                      >
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span>{r}</span>
                      </div>
                    ))}
                    {(isSi
                      ? focusedSignal.warningsSi
                      : focusedSignal.warningsEn
                    ).map((w, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-2 text-amber-300/90"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>

                  {/* Step 2: Historical Backtest Match */}
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-4 text-xs space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-slate-200">
                        <History className="h-4 w-4 text-cyan-400" />
                        <span>
                          {isSi
                            ? "Step 2: සැබෑ අතීත Win Rate (Auto Backtest)"
                            : "Step 2: Historical Pattern Match"}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={
                          checkingHistory ||
                          focusedSignal.direction === "NEUTRAL"
                        }
                        onClick={() => void handleCheckHistory(focusedSignal, true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0b101b] px-2.5 py-1 text-[11px] font-medium text-cyan-300 transition hover:border-cyan-500/40 disabled:opacity-40"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${checkingHistory ? "animate-spin" : ""}`}
                        />
                        <span>
                          {checkingHistory
                            ? isSi
                              ? "පරීක්ෂා කරමින්..."
                              : "Scanning..."
                            : isSi
                              ? "නැවත පරීක්ෂා කරන්න"
                              : "Re-scan"}
                        </span>
                      </button>
                    </div>

                    {historyError && (
                      <div className="text-rose-400">{historyError}</div>
                    )}

                    {focusedSignal.direction === "NEUTRAL" && (
                      <div className="text-slate-500">
                        {isSi
                          ? "NEUTRAL සංඥා සඳහා අතීත ගැලපීම් පරීක්ෂා නොකෙරේ."
                          : "Historical pattern scan runs when a directional RISE/FALL setup forms."}
                      </div>
                    )}

                    {historyStats &&
                      historyStats.symbol === focusedSignal.symbol && (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2 text-emerald-200 tabular-nums">
                            <span className="font-semibold text-emerald-300">
                              {historyStats.winRatePct}% Win Rate
                            </span>
                            <span className="text-[11px] text-slate-300">
                              {isSi
                                ? `අවස්ථා ${historyStats.matchedOccurrences}න් (${historyStats.wins}W / ${historyStats.losses}L) · දත්ත ${historyStats.samplesAnalyzed}`
                                : `${historyStats.wins}W / ${historyStats.losses}L across ${historyStats.matchedOccurrences} matches (${historyStats.samplesAnalyzed} samples)`}
                            </span>
                          </div>

                          {historyStats.winRatePct < 53.2 &&
                            historyStats.matchedOccurrences >= 10 && (
                              <div className="flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[11px] text-amber-200">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                                <span>
                                  {isSi
                                    ? `අවවාදයයි: මෙම රටාවේ අතීත දිනුම් අනුපාතය (${historyStats.winRatePct}%) breakeven අනුපාතයට (~53.2%, payout ~1.88) වඩා අඩුයි. ඇස්තමේන්තු විශ්වාසය මෙය නොසලකා හරියි — ප්‍රවේශම් වන්න.`
                                    : `Warning: this pattern's past win rate (${historyStats.winRatePct}%) is below the breakeven rate (~53.2% at ~1.88 payout). The estimated confidence does not override this — be careful.`}
                                </span>
                              </div>
                            )}

                          {historyStats.recentMatches.length > 0 && (
                            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                              {historyStats.recentMatches
                                .slice(0, 6)
                                .map((m, i) => (
                                  <div
                                    key={i}
                                    className="flex items-center justify-between rounded border border-white/[0.06] bg-[#0b101b] px-2.5 py-1.5 text-[11px] tabular-nums"
                                  >
                                    <span className="font-mono text-slate-500">
                                      {new Date(
                                        m.epoch * 1000
                                      ).toLocaleTimeString([], {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                      })}
                                    </span>
                                    <span className="font-mono text-slate-300">
                                      {m.entryPrice}→{m.exitPrice}
                                    </span>
                                    <span
                                      className={`font-semibold ${
                                        m.won
                                          ? "text-emerald-400"
                                          : "text-rose-400"
                                      }`}
                                    >
                                      {m.won ? "W" : "L"}
                                    </span>
                                  </div>
                                ))}
                            </div>
                          )}
                        </div>
                      )}
                  </div>

                  {/* Step 3 & Step 4: Groq AI Risk Officer + Direct Deriv Execution */}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {/* Step 3: Groq AI Risk Officer */}
                    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-4 text-xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-semibold text-slate-200">
                          <Cpu className="h-4 w-4 text-cyan-400" />
                          <span>
                            {isSi
                              ? "Step 3: AI අවදානම් තහවුරු කිරීම"
                              : "Step 3: AI Risk Officer"}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={
                            aiConfirming ||
                            focusedSignal.direction === "NEUTRAL"
                          }
                          onClick={() => void handleConfirmWithAI(focusedSignal)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 transition hover:bg-cyan-500/20 disabled:opacity-40"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {aiConfirming
                            ? isSi
                              ? "විශ්ලේෂණය..."
                              : "Confirming..."
                            : isSi
                              ? "AI Confirm"
                              : "Confirm with AI"}
                        </button>
                      </div>

                      {aiError && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-rose-500/25 bg-rose-500/[0.06] px-2.5 py-2 text-[11px] text-rose-300">
                          <span className="min-w-0 flex-1">{aiError}</span>
                          <button
                            type="button"
                            onClick={() => setSettingsOpen(true)}
                            className="shrink-0 font-semibold text-white underline"
                          >
                            {isSi ? "Settings" : "API Settings"}
                          </button>
                        </div>
                      )}

                      {aiConfirmation ? (
                        <div className="space-y-1.5 rounded border border-white/[0.06] bg-[#0b101b] p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                aiConfirmation.decision === "REJECT"
                                  ? "border-rose-500/25 bg-rose-500/10 text-rose-300"
                                  : "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                              }`}
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              {aiConfirmation.decision} ({aiConfirmation.verdict}
                              )
                            </span>
                            <span className="font-mono text-[10px] text-slate-400 truncate">
                              {aiConfirmation.providerUsed.toUpperCase()} ·{" "}
                              {aiConfirmation.modelUsed}
                            </span>
                          </div>
                          <p className="text-[11px] leading-relaxed text-slate-300">
                            {aiConfirmation.reasonSi}
                          </p>
                        </div>
                      ) : (
                        !aiError && (
                          <div className="text-[11px] text-slate-500">
                            {isSi
                              ? "වෙළඳාමට පෙර AI හරහා සංඥාව පරීක්ෂා කරන්න."
                              : "Run Groq AI Risk Officer check before live execution."}
                          </div>
                        )
                      )}
                    </div>

                    {/* Step 4: Direct Deriv Execute Panel */}
                    <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-4 text-xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-semibold text-slate-200">
                          <Zap className="h-4 w-4 text-emerald-400" />
                          <span>
                            {isSi
                              ? "Step 4: Deriv Trade යවන්න"
                              : "Step 4: Direct Deriv Execute"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded border border-white/[0.08] bg-[#0b101b] px-1.5 py-0.5 text-[10px] font-mono text-slate-300 tabular-nums">
                            {consecutiveLosses}/2
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                              autoTrade.demoOnly
                                ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                                : "border-rose-500/25 bg-rose-500/10 text-rose-300"
                            }`}
                          >
                            {autoTrade.demoOnly ? "DEMO LOCK" : "LIVE"}
                          </span>
                        </div>
                      </div>

                      {isTradeLocked && (
                        <div className="flex items-center gap-2 rounded border border-rose-500/30 bg-rose-500/[0.08] px-2.5 py-2 text-[11px] text-rose-200 tabular-nums">
                          <Lock className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                          <span>
                            {sessionStatus !== "ACTIVE"
                              ? isSi
                                ? `Session සීමාව (${sessionStatus}) — Trade අගුළු දමා ඇත.`
                                : `Session Limit (${sessionStatus}) — Locked.`
                              : isSi
                                ? `පරාජ 2 Cooldown Lock (${formatMmSs(cooldownRemainingSec)})`
                                : `15-Min Cooldown Lock (${formatMmSs(cooldownRemainingSec)})`}
                          </span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-end gap-2">
                        <label className="w-20">
                          <span className="text-[10px] uppercase tracking-wider text-slate-500">
                            Stake ($)
                          </span>
                          <input
                            type="number"
                            min={0.35}
                            max={autoTrade.maxStakeUsd}
                            step={0.05}
                            disabled={focusedSignal.direction === "NEUTRAL"}
                            value={stakeInput}
                            onChange={(e) =>
                              setStakeInput(
                                Math.max(0.35, Number(e.target.value) || 1)
                              )
                            }
                            className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0b101b] px-2.5 py-1.5 text-xs font-medium text-white tabular-nums focus:border-emerald-500/50 focus:outline-none"
                          />
                        </label>

                        <div className="min-w-[110px] flex-1 rounded-lg border border-white/[0.06] bg-[#0b101b] px-2.5 py-1.5 text-[11px] text-slate-300">
                          <div className="truncate font-mono text-slate-200">
                            {focusedSignal.direction === "NEUTRAL"
                              ? isSi
                                ? `WAIT — දිශාවක් නැත · ${focusedSignal.symbol}`
                                : `WAIT — no direction · ${focusedSignal.symbol}`
                              : `${focusedSignal.contractType} · ${focusedSignal.symbol}`}
                          </div>
                          <div className="text-[10px] text-cyan-400">
                            {isSi ? durationPlan.labelSi : durationPlan.labelEn}
                          </div>
                        </div>

                        {autoTrade.derivToken.trim() ? (
                          <button
                            type="button"
                            disabled={
                              executingTrade ||
                              isTradeLocked ||
                              focusedSignal.direction === "NEUTRAL"
                            }
                            onClick={() => void handleExecuteTrade(focusedSignal)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
                          >
                            <Zap className="h-3.5 w-3.5" />
                            <span>
                              {executingTrade
                                ? isSi
                                  ? "යවමින්..."
                                  : "Executing..."
                                : isTradeLocked
                                  ? isSi
                                    ? "අගුළු දමා ඇත"
                                    : "Locked"
                                  : isSi
                                    ? `Trade ${focusedSignal.direction}`
                                    : `Trade ${focusedSignal.direction}`}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSettingsOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
                          >
                            {isSi ? "Deriv Token එක් කරන්න" : "Connect Token"}
                          </button>
                        )}
                      </div>

                      {/* Outcome Logger */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-[11px] text-slate-400">
                        <span>
                          {isSi ? "ප්‍රතිඵලය:" : "Log outcome:"}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => recordOutcome(true)}
                            className="rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-300 transition hover:bg-emerald-500/20"
                          >
                            + WIN (Reset)
                          </button>
                          <button
                            type="button"
                            onClick={() => recordOutcome(false)}
                            className="rounded border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 font-medium text-rose-300 transition hover:bg-rose-500/20"
                          >
                            + LOSS
                          </button>
                        </div>
                      </div>

                      {tradeResult && (
                        <div
                          className={`flex items-start gap-2 rounded border px-2.5 py-2 text-[11px] ${
                            tradeResult.ok
                              ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-200"
                              : "border-rose-500/25 bg-rose-500/[0.08] text-rose-200"
                          }`}
                        >
                          {tradeResult.ok ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          ) : (
                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                          )}
                          <span>
                            {tradeResult.ok
                              ? `Contract #${tradeResult.contractId} (${tradeResult.isVirtual ? "Demo" : "Live"}) · Cost $${tradeResult.buyPrice} · Payout $${tradeResult.payout}`
                              : tradeResult.error}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex min-h-[340px] flex-col items-center justify-center gap-2 text-center">
                  <Activity className="h-5 w-5 animate-pulse text-slate-500" />
                  <div className="text-sm font-medium text-slate-300">
                    {t.derivConnecting}
                  </div>
                  <div className="text-xs text-slate-500">
                    {isSi
                      ? "වෙළඳපොල දත්ත සූදානම් වෙමින් පවතී..."
                      : "Waiting for market tick feed to populate signals..."}
                  </div>
                </div>
              )}
            </section>
          </div>
          {/* Paper trade journal: real recorded CALL/PUT results */}
          <section className="rounded-xl border border-white/[0.08] bg-[#0b101b] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-white">
                {t.rfPaperJournalTitle}
              </h2>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-400">
              {t.rfPaperJournalNote}
            </p>
            {!rfPaper || rfPaper.totalTrades === 0 ? (
              <p className="rounded-lg border border-white/[0.06] bg-[#070a12] px-3 py-2.5 text-xs text-slate-400">
                {t.rfPaperEmpty}
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                    <div className="text-[11px] text-slate-500">
                      {t.rfPaperSettled}
                    </div>
                    <div className="mt-1 text-base font-semibold text-white tabular-nums">
                      {rfPaper.settledTrades}
                      <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                        {rfPaper.wins}W / {rfPaper.losses}L
                        {rfPaper.pending > 0
                          ? ` · ${rfPaper.pending} pending`
                          : ""}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                    <div className="text-[11px] text-slate-500">
                      {t.rfPaperWinRate}
                    </div>
                    <div className="mt-1 text-base font-semibold text-white tabular-nums">
                      {rfPaper.winRatePct === null
                        ? "—"
                        : `${rfPaper.winRatePct}%`}
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                    <div className="text-[11px] text-slate-500">
                      {t.rfPaperBreakeven}
                    </div>
                    <div className="mt-1 text-base font-semibold text-amber-300 tabular-nums">
                      {rfPaper.breakevenWinRatePct}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                    <div className="text-[11px] text-slate-500">
                      {t.rfPaperAvgPayout}
                      {rfPaper.payoutIsAssumed
                        ? isSi
                          ? " (උපකල්පිත)"
                          : " (assumed)"
                        : ""}
                    </div>
                    <div className="mt-1 text-base font-semibold text-white tabular-nums">
                      {rfPaper.avgPayout.toFixed(2)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                    <div className="text-[11px] text-slate-500">
                      {t.rfPaperNetPnl}
                    </div>
                    <div
                      className={`mt-1 text-base font-semibold tabular-nums ${
                        rfPaper.netPnlUsd >= 0
                          ? "text-emerald-400"
                          : "text-rose-400"
                      }`}
                    >
                      {rfPaper.netPnlUsd >= 0 ? "+" : "-"}$
                      {Math.abs(rfPaper.netPnlUsd).toFixed(2)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                    <div className="text-[11px] text-slate-500">
                      {isSi ? "තත්ත්වය" : "Status"}
                    </div>
                    <div className="mt-1 text-xs font-semibold leading-snug text-slate-200">
                      {rfPaper.winRatePct === null
                        ? "—"
                        : rfPaper.winRatePct >= rfPaper.breakevenWinRatePct
                          ? t.rfPaperAboveBreakeven
                          : t.rfPaperBelowBreakeven}
                    </div>
                  </div>
                </div>
                {rfPaper.sampleTooSmall && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2.5 text-[11px] text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>{t.rfPaperTooSmall}</span>
                  </div>
                )}
              </>
            )}
          </section>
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
    </div>
  );
}

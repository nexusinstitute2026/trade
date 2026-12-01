"use client";

import React, { useEffect, useState } from "react";
import type { MarketSnapshot, ScoredBotMatch } from "@profithub/shared";
import { ControlBar } from "@/components/ControlBar";
import { HeroCard } from "@/components/HeroCard";
import { BotLeaderboard } from "@/components/BotLeaderboard";
import { DigitModal } from "@/components/DigitModal";
import { PaperTracker } from "@/components/PaperTracker";
import { BotManager } from "@/components/BotManager";
import { SettingsModal } from "@/components/SettingsModal";
import { BacktestPanel } from "@/components/BacktestPanel";
import { DerivAccountHistory } from "@/components/DerivAccountHistory";
import { useScannerEngine } from "@/hooks/useScannerEngine";
import { getTranslations } from "@/lib/i18n";
import { Sparkles, Trophy, History, Cpu, Zap, ArrowRight, CheckCircle2, LineChart, Wallet } from "lucide-react";

export default function DashboardPage() {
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
    fetchMarketSnapshot,
    sessionPnL,
    sessionStatus,
    resetSession,
    autoTrade,
    saveAutoTrade,
  } = useScannerEngine();

  const t = getTranslations(config.language);
  const isSi = config.language === "si";

  const [activeTab, setActiveTab] = useState<"signal" | "all_bots" | "paper" | "backtest" | "deriv_history">("signal");
  const [selectedMatch, setSelectedMatch] = useState<ScoredBotMatch | null>(null);
  const [modalSnapshot, setModalSnapshot] = useState<MarketSnapshot | null>(null);
  const [botManagerOpen, setBotManagerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sessionModalDismissed, setSessionModalDismissed] = useState(false);

  useEffect(() => {
    if (sessionStatus === "ACTIVE") {
      setSessionModalDismissed(false);
    }
  }, [sessionStatus]);

  // Refresh modal snapshot live while open
  useEffect(() => {
    if (!selectedMatch) {
      setModalSnapshot(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      const snap = await fetchMarketSnapshot(selectedMatch.marketSymbol);
      if (!cancelled) setModalSnapshot(snap);
    };
    void load();
    const timer = setInterval(() => void load(), 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedMatch, fetchMarketSnapshot]);

  const handleInspectFromHero = (symbol: string, botId: string) => {
    const found =
      payload?.leaderboard.find(
        (m) => m.bot.id === botId && m.marketSymbol === symbol
      ) ?? payload?.leaderboard.find((m) => m.bot.id === botId);
    if (found) setSelectedMatch(found);
  };

  const topRec = payload?.recommendation?.top_recommendation;
  const readyBotsCount = payload?.leaderboard.filter((m) => m.status === "READY").length ?? 0;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-16 selection:bg-emerald-500 selection:text-slate-950">
      {/* Top Navbar */}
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

      {/* Main Simple Navigation Bar (Tabs) */}
      <div className="mx-auto max-w-7xl px-4 mt-4">
        {/* Quick Summary Pill Bar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-2.5 backdrop-blur-md">
          {/* Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("signal")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-all ${
                activeTab === "signal"
                  ? "bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 shadow-md shadow-emerald-500/20"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <Zap className="h-4 w-4" />
              <span>{isSi ? "🎯 හොඳම Signal එක" : "🎯 Best Signal Now"}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("all_bots")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-all ${
                activeTab === "all_bots"
                  ? "bg-gradient-to-r from-cyan-500 to-blue-500 text-slate-950 shadow-md shadow-cyan-500/20"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <Trophy className="h-4 w-4" />
              <span>{isSi ? "🤖 සියලුම Bots ලැයිස්තුව" : "🤖 All Bots List"}</span>
              {readyBotsCount > 0 && (
                <span className="rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-1.5 py-0.2 text-[10px] font-bold">
                  {readyBotsCount} {isSi ? "සූදානම්" : "Ready"}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("paper")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-all ${
                activeTab === "paper"
                  ? "bg-gradient-to-r from-indigo-500 to-purple-500 text-white shadow-md shadow-indigo-500/20"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <History className="h-4 w-4" />
              <span>{isSi ? "📊 Paper Testing" : "📊 Simulated Paper Trades"}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("backtest")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-all ${
                activeTab === "backtest"
                  ? "bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-md shadow-amber-500/20"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <LineChart className="h-4 w-4" />
              <span>{isSi ? "📈 Backtest" : "📈 Backtest"}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("deriv_history")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-all ${
                activeTab === "deriv_history"
                  ? "bg-gradient-to-r from-sky-500 to-cyan-400 text-slate-950 shadow-md shadow-sky-500/20"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <Wallet className="h-4 w-4" />
              <span>{isSi ? "📜 Deriv ඉතිහාසය" : "📜 Deriv History"}</span>
            </button>
          </div>

          {/* Quick Signal Snapshot Mini-Card */}
          {topRec && (
            <div className="hidden lg:flex items-center gap-3 px-3 py-1 bg-slate-950/60 rounded-xl border border-slate-800 text-xs">
              <span className="text-slate-400">{isSi ? "දැනට හොඳම:" : "Top Pick:"}</span>
              <span className="font-bold text-emerald-400">{topRec.bot_name}</span>
              <span className="text-cyan-300">@{topRec.market_name}</span>
              <span className="rounded bg-emerald-500/10 text-emerald-300 px-1.5 py-0.5 font-bold">
                {topRec.confidence}%
              </span>
            </div>
          )}
        </div>

        {/* Dynamic Tab Views */}
        {activeTab === "signal" && (
          <div className="space-y-6 animate-in fade-in duration-300">
            {/* Quick 3-Step Guide for beginners */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-2xl border border-slate-800/80 bg-gradient-to-br from-slate-900/90 to-slate-900/40 p-4">
                <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs uppercase tracking-wider mb-1">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/20 text-[11px]">1</span>
                  {isSi ? "පියවර 1: Bot සහ Market තෝරන්න" : "Step 1: Bot & Market"}
                </div>
                <p className="text-xs text-slate-300">
                  {isSi
                    ? "පහත පෙන්වන ඉහළම Confidence ප්‍රතිශතය ඇති Bot සහ අදාළ Volatility Market එක බලන්න."
                    : "Look at the AI #1 recommended Bot and its matching volatility market below."}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800/80 bg-gradient-to-br from-slate-900/90 to-slate-900/40 p-4">
                <div className="flex items-center gap-2 text-cyan-400 font-bold text-xs uppercase tracking-wider mb-1">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-cyan-500/20 text-[11px]">2</span>
                  {isSi ? "පියවර 2: Deriv Bot එකට දමන්න" : "Step 2: Load Bot on Deriv"}
                </div>
                <p className="text-xs text-slate-300">
                  {isSi
                    ? "Deriv Bot (dbot) එකට xml file එක load කර මෙහි ඇති Target Digit / Direction සකසන්න."
                    : "Load the XML file in Deriv DBot, set Target Digit or Signal shown below."}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800/80 bg-gradient-to-br from-slate-900/90 to-slate-900/40 p-4">
                <div className="flex items-center gap-2 text-amber-400 font-bold text-xs uppercase tracking-wider mb-1">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-500/20 text-[11px]">3</span>
                  {isSi ? "පියවර 3: Demo එකෙන් මුලින්ම පරීක්ෂා කරන්න" : "Step 3: Test on Demo First"}
                </div>
                <p className="text-xs text-slate-300">
                  {isSi
                    ? "අවම Stake එකකින් සහ Stop Loss නිසි ලෙස දමා මුලින්ම Demo Account එකෙන් Trade කරන්න."
                    : "Always run small stakes with strict Stop Loss on Deriv Demo account first."}
                </p>
              </div>
            </div>

            {/* Main Clean Hero Card */}
            <HeroCard
              t={t}
              language={config.language}
              recommendation={payload?.recommendation ?? null}
              aiErrors={payload?.aiErrors}
              crashPumpAlerts={payload?.crashPumpAlerts}
              hasConfiguredAI={settings.aiProviders.some(
                (p) => p.enabled && p.apiKey.trim().length > 0
              )}
              onOpenSettings={() => setSettingsOpen(true)}
              onInspectMarket={handleInspectFromHero}
            />

            {/* Quick Action to switch tab */}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setActiveTab("all_bots")}
                className="inline-flex items-center gap-2 text-xs font-semibold text-cyan-400 hover:text-cyan-300"
              >
                <span>{isSi ? "සියලුම 70+ Bots ලැයිස්තුව බලන්න" : "View complete 70+ Bots Leaderboard"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {activeTab === "all_bots" && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <BotLeaderboard
              t={t}
              language={config.language}
              items={payload?.leaderboard ?? []}
              crashPumpAlerts={payload?.crashPumpAlerts}
              onInspect={(m) => setSelectedMatch(m)}
            />
          </div>
        )}

        {activeTab === "paper" && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <PaperTracker
              t={t}
              storageMode={payload?.paperStats.storageMode ?? "browser_memory"}
              summaries={payload?.paperStats.summaries ?? []}
              recentTrades={payload?.paperStats.recentTrades ?? []}
            />
          </div>
        )}

        {activeTab === "backtest" && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <BacktestPanel
              language={config.language}
              bots={bots}
              balanceUsd={config.balanceUsd}
              riskMode={config.riskMode}
              runtimeMode={runtimeMode}
              backendUrl={settings.backendUrl}
              derivAppId={settings.derivAppId}
            />
          </div>
        )}

        {activeTab === "deriv_history" && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <DerivAccountHistory
              language={config.language}
              autoTrade={autoTrade}
              onSaveAutoTrade={saveAutoTrade}
              runtimeMode={runtimeMode}
              backendUrl={settings.backendUrl}
              derivAppId={settings.derivAppId}
            />
          </div>
        )}
      </div>

      {/* Modal Deep-Dive */}
      <DigitModal
        t={t}
        language={config.language}
        match={selectedMatch}
        snapshot={modalSnapshot}
        autoTrade={autoTrade}
        sessionStatus={sessionStatus}
        runtimeMode={runtimeMode}
        backendUrl={settings.backendUrl}
        derivAppId={settings.derivAppId}
        onClose={() => setSelectedMatch(null)}
      />

      {/* Bot Manager Modal */}
      <BotManager
        t={t}
        open={botManagerOpen}
        bots={bots}
        onClose={() => setBotManagerOpen(false)}
        onToggleBot={toggleBot}
        onAddBot={addCustomBot}
      />

      {/* Settings Modal */}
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

      {/* Session Auto-Stop Modal */}
      {sessionStatus !== "ACTIVE" && !sessionModalDismissed && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div
            className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl ${
              sessionStatus === "PROFIT_TARGET_HIT"
                ? "border-emerald-500/50 bg-slate-900"
                : "border-rose-500/50 bg-slate-900"
            }`}
          >
            <div className="text-3xl mb-2">
              {sessionStatus === "PROFIT_TARGET_HIT" ? "🎯💰" : "🛑⚠️"}
            </div>
            <h2
              className={`text-lg font-bold ${
                sessionStatus === "PROFIT_TARGET_HIT"
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {sessionStatus === "PROFIT_TARGET_HIT"
                ? t.sessionModalProfitTitle
                : t.sessionModalLossTitle}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {sessionStatus === "PROFIT_TARGET_HIT"
                ? t.sessionModalProfitBody
                : t.sessionModalLossBody}
            </p>
            <div className="mt-4 flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3 text-xs">
              <span className="text-slate-400">{t.sessionPnlLabel}</span>
              <span
                className={`text-base font-bold ${
                  sessionPnL >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {sessionPnL >= 0
                  ? `+$${sessionPnL.toFixed(2)}`
                  : `-$${Math.abs(sessionPnL).toFixed(2)}`}
              </span>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  resetSession();
                  setSessionModalDismissed(false);
                }}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                {t.sessionResetBtn}
              </button>
              <button
                type="button"
                onClick={() => setSessionModalDismissed(true)}
                className={`rounded-lg px-4 py-2 text-xs font-bold text-slate-950 ${
                  sessionStatus === "PROFIT_TARGET_HIT"
                    ? "bg-emerald-500 hover:bg-emerald-400"
                    : "bg-rose-500 text-white hover:bg-rose-400"
                }`}
              >
                {t.sessionModalAckBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

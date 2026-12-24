"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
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
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  FlaskConical,
  Hash,
  LineChart,
  Settings,
  ShieldAlert,
  TrendingUp,
  Trophy,
  Wallet,
  Zap,
} from "lucide-react";

type DashboardTab =
  | "signal"
  | "all_bots"
  | "paper"
  | "backtest"
  | "deriv_history";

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

  const [activeTab, setActiveTab] = useState<DashboardTab>("signal");
  const [selectedMatch, setSelectedMatch] = useState<ScoredBotMatch | null>(
    null
  );
  const [modalSnapshot, setModalSnapshot] = useState<MarketSnapshot | null>(
    null
  );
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
  const readyBotsCount =
    payload?.leaderboard.filter((m) => m.status === "READY").length ?? 0;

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
      {/* Compact Single-Row Top Bar */}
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

      {/* App Shell: Left Sidebar (Desktop) + Structured Main Canvas */}
      <div className="mx-auto flex max-w-[1440px] flex-col lg:flex-row">
        {/* Desktop Left Sidebar */}
        <aside className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col lg:justify-between border-r border-white/[0.07] bg-[#060911] px-3 py-5 min-h-[calc(100vh-3.5rem)] sticky top-14 self-start">
          <div className="space-y-5">
            <div>
              <div className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {isSi ? "මෙහෙයුම්" : "Workspace"}
              </div>
              <nav className="space-y-1">
                <button
                  type="button"
                  onClick={() => setActiveTab("signal")}
                  className={navItemClass(activeTab === "signal")}
                >
                  <Zap
                    className={`h-4 w-4 ${
                      activeTab === "signal"
                        ? "text-emerald-400"
                        : "text-slate-500"
                    }`}
                  />
                  <span>{isSi ? "Signal දසුන" : "Signal Overview"}</span>
                </button>

                <Link
                  href="/rise-fall/"
                  className={navItemClass(false)}
                >
                  <TrendingUp className="h-4 w-4 text-emerald-400/80" />
                  <span>
                    {isSi ? "Rise & Fall පර්යන්තය" : "Rise & Fall Terminal"}
                  </span>
                </Link>

                <Link
                  href="/over-under/"
                  className={navItemClass(false)}
                >
                  <Hash className="h-4 w-4 text-cyan-400/80" />
                  <span>
                    {isSi ? "Over 0 / Under 9" : "Over 0 / Under 9"}
                  </span>
                </Link>

                <button
                  type="button"
                  onClick={() => setActiveTab("all_bots")}
                  className={navItemClass(activeTab === "all_bots")}
                >
                  <Trophy
                    className={`h-4 w-4 ${
                      activeTab === "all_bots"
                        ? "text-cyan-400"
                        : "text-slate-500"
                    }`}
                  />
                  <span className="truncate">
                    {isSi ? "Bots ලැයිස්තුව" : "Bots Leaderboard"}
                  </span>
                  {readyBotsCount > 0 && (
                    <span className="ml-auto rounded border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400 tabular-nums">
                      {readyBotsCount}
                    </span>
                  )}
                </button>
              </nav>
            </div>

            <div>
              <div className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {isSi ? "විශ්ලේෂණ සහ ගිණුම" : "Analytics & Account"}
              </div>
              <nav className="space-y-1">
                <button
                  type="button"
                  onClick={() => setActiveTab("paper")}
                  className={navItemClass(activeTab === "paper")}
                >
                  <FlaskConical
                    className={`h-4 w-4 ${
                      activeTab === "paper"
                        ? "text-cyan-400"
                        : "text-slate-500"
                    }`}
                  />
                  <span>{isSi ? "Paper Trades" : "Paper Trades"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("backtest")}
                  className={navItemClass(activeTab === "backtest")}
                >
                  <LineChart
                    className={`h-4 w-4 ${
                      activeTab === "backtest"
                        ? "text-amber-400"
                        : "text-slate-500"
                    }`}
                  />
                  <span>{isSi ? "Backtester" : "Backtester"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("deriv_history")}
                  className={navItemClass(activeTab === "deriv_history")}
                >
                  <Wallet
                    className={`h-4 w-4 ${
                      activeTab === "deriv_history"
                        ? "text-cyan-400"
                        : "text-slate-500"
                    }`}
                  />
                  <span>{isSi ? "Deriv ගිණුම" : "Deriv Account"}</span>
                </button>
              </nav>
            </div>
          </div>

          {/* Sidebar Footer: Top Pick Summary + Quick Links */}
          <div className="space-y-3 pt-4 border-t border-white/[0.06]">
            {topRec && (
              <button
                type="button"
                onClick={() =>
                  handleInspectFromHero(topRec.market_symbol, topRec.bot_id)
                }
                className="w-full rounded-lg border border-white/[0.07] bg-[#0b101b] p-3 text-left transition hover:border-emerald-500/35"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {isSi ? "දැනට හොඳම" : "Top Pick"}
                  </span>
                  <span className="rounded border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400 tabular-nums">
                    {topRec.confidence}%
                  </span>
                </div>
                <div className="mt-1 truncate text-xs font-semibold text-slate-100">
                  {topRec.bot_name}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-cyan-400">
                  @ {topRec.market_name}
                </div>
              </button>
            )}

            <div className="space-y-1">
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
          </div>
        </aside>

        {/* Mobile / Tablet Compact Horizontal Pill Bar (< lg) */}
        <nav className="flex lg:hidden items-center gap-1.5 overflow-x-auto border-b border-white/[0.07] bg-[#060911] px-4 py-2.5">
          <button
            type="button"
            onClick={() => setActiveTab("signal")}
            className={mobilePillClass(activeTab === "signal")}
          >
            <Zap className="h-3.5 w-3.5 text-emerald-400" />
            <span>{isSi ? "Signal දසුන" : "Signal Overview"}</span>
          </button>

          <Link href="/rise-fall/" className={mobilePillClass(false)}>
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
            <span>{isSi ? "Rise & Fall" : "Rise & Fall Terminal"}</span>
          </Link>

          <Link href="/over-under/" className={mobilePillClass(false)}>
            <Hash className="h-3.5 w-3.5 text-cyan-400" />
            <span>{isSi ? "Over 0 / Under 9" : "Over 0 / Under 9"}</span>
          </Link>

          <button
            type="button"
            onClick={() => setActiveTab("all_bots")}
            className={mobilePillClass(activeTab === "all_bots")}
          >
            <Trophy className="h-3.5 w-3.5 text-cyan-400" />
            <span>{isSi ? "Bots ලැයිස්තුව" : "Bots Leaderboard"}</span>
            {readyBotsCount > 0 && (
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400 tabular-nums">
                {readyBotsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("paper")}
            className={mobilePillClass(activeTab === "paper")}
          >
            <FlaskConical className="h-3.5 w-3.5 text-cyan-400" />
            <span>Paper Trades</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("backtest")}
            className={mobilePillClass(activeTab === "backtest")}
          >
            <LineChart className="h-3.5 w-3.5 text-amber-400" />
            <span>Backtester</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("deriv_history")}
            className={mobilePillClass(activeTab === "deriv_history")}
          >
            <Wallet className="h-3.5 w-3.5 text-cyan-400" />
            <span>{isSi ? "Deriv ගිණුම" : "Deriv Account"}</span>
          </button>
        </nav>

        {/* Structured Main Canvas */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 pb-16">
          {activeTab === "signal" && (
            <div className="space-y-4">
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

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setActiveTab("all_bots")}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 transition hover:text-cyan-300"
                >
                  <span>
                    {isSi
                      ? "සියලුම 70+ Bots ලැයිස්තුව බලන්න"
                      : "View complete 70+ Bots Leaderboard"}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {activeTab === "all_bots" && (
            <BotLeaderboard
              t={t}
              language={config.language}
              items={payload?.leaderboard ?? []}
              crashPumpAlerts={payload?.crashPumpAlerts}
              onInspect={(m) => setSelectedMatch(m)}
            />
          )}

          {activeTab === "paper" && (
            <PaperTracker
              t={t}
              storageMode={payload?.paperStats.storageMode ?? "browser_memory"}
              summaries={payload?.paperStats.summaries ?? []}
              recentTrades={payload?.paperStats.recentTrades ?? []}
            />
          )}

          {activeTab === "backtest" && (
            <BacktestPanel
              language={config.language}
              bots={bots}
              balanceUsd={config.balanceUsd}
              riskMode={config.riskMode}
              runtimeMode={runtimeMode}
              backendUrl={settings.backendUrl}
              derivAppId={settings.derivAppId}
            />
          )}

          {activeTab === "deriv_history" && (
            <DerivAccountHistory
              language={config.language}
              autoTrade={autoTrade}
              onSaveAutoTrade={saveAutoTrade}
              runtimeMode={runtimeMode}
              backendUrl={settings.backendUrl}
              derivAppId={settings.derivAppId}
            />
          )}
        </main>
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
            className={`w-full max-w-md rounded-xl border bg-[#0b101b] p-6 shadow-2xl ${
              sessionStatus === "PROFIT_TARGET_HIT"
                ? "border-emerald-500/35"
                : "border-rose-500/35"
            }`}
          >
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-[#070a12]">
              {sessionStatus === "PROFIT_TARGET_HIT" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-rose-400" />
              )}
            </div>
            <h2
              className={`text-base font-semibold ${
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
            <div className="mt-4 flex items-center justify-between rounded-lg border border-white/[0.07] bg-[#070a12] px-4 py-3 text-xs">
              <span className="text-slate-400">{t.sessionPnlLabel}</span>
              <span
                className={`text-base font-semibold tabular-nums ${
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
                className="rounded-lg border border-white/[0.1] bg-[#070a12] px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.05]"
              >
                {t.sessionResetBtn}
              </button>
              <button
                type="button"
                onClick={() => setSessionModalDismissed(true)}
                className={`rounded-lg px-4 py-2 text-xs font-semibold ${
                  sessionStatus === "PROFIT_TARGET_HIT"
                    ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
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

"use client";

import React from "react";
import Link from "next/link";
import {
  Activity,
  Bot,
  Globe,
  RotateCcw,
  Settings,
  Shield,
  TrendingUp,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  BotCategory,
  RiskMode,
  SessionStatus,
  UserConfig,
} from "@profithub/shared";
import type { Translations } from "@/lib/i18n";

interface ControlBarProps {
  t: Translations;
  config: UserConfig;
  onUpdateConfig: (patch: Partial<UserConfig>) => void;
  runtimeMode: "backend" | "browser";
  derivConnected: boolean;
  marketsWarmedUp: number;
  totalMarkets: number;
  sessionPnL: number;
  sessionStatus: SessionStatus;
  onResetSession: () => void;
  onOpenBotManager: () => void;
  onOpenSettings: () => void;
}

const CATEGORIES: Array<"ALL" | BotCategory> = [
  "ALL",
  "ACCUMULATOR",
  "RISE_FALL",
  "HIGHER_LOWER",
  "OVER_UNDER",
  "EVEN_ODD",
  "MATCHES_DIFFERS",
  "MIXED_ADAPTIVE",
];

export function ControlBar({
  t,
  config,
  onUpdateConfig,
  runtimeMode,
  derivConnected,
  marketsWarmedUp,
  totalMarkets,
  sessionPnL,
  sessionStatus,
  onResetSession,
  onOpenBotManager,
  onOpenSettings,
}: ControlBarProps) {
  const targetUsd = config.dailyProfitTargetUsd ?? 10;
  const limitUsd = config.dailyLossLimitUsd ?? 10;
  const progressPct =
    sessionPnL >= 0
      ? targetUsd > 0
        ? Math.min(100, (sessionPnL / targetUsd) * 100)
        : 0
      : limitUsd > 0
        ? Math.min(100, (Math.abs(sessionPnL) / limitUsd) * 100)
        : 0;
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-surface-950/95 backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Brand + Live Connection Pills */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-500 text-slate-950 shadow-lg shadow-emerald-500/20">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white sm:text-lg">
                {t.appTitle}
              </h1>
              <p className="text-xs text-slate-400">{t.appSubtitle}</p>
            </div>
          </div>

          {/* Status + Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                derivConnected
                  ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border border-amber-500/30 bg-amber-500/10 text-amber-300"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  derivConnected ? "animate-pulse bg-emerald-400" : "bg-amber-400"
                }`}
              />
              {derivConnected ? t.derivLive : t.derivConnecting} · {marketsWarmedUp}/
              {totalMarkets} {t.marketsWarmed}
            </span>

            <span className="rounded-full border border-slate-700 bg-surface-800 px-2.5 py-1 text-xs text-slate-300">
              {runtimeMode === "backend" ? t.modeBackend : t.modeBrowser}
            </span>

            {/* Bilingual Toggle */}
            <button
              type="button"
              onClick={() =>
                onUpdateConfig({
                  language: config.language === "en" ? "si" : "en",
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
            >
              <Globe className="h-3.5 w-3.5" />
              {config.language === "en" ? "EN / සිංහල" : "සිංහල / EN"}
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateConfig({ soundAlerts: !config.soundAlerts })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-surface-800 px-2.5 py-1.5 text-xs text-slate-200 transition hover:border-slate-600"
            >
              {config.soundAlerts ? (
                <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-slate-500" />
              )}
              <span className="hidden sm:inline">
                {config.soundAlerts ? t.soundOn : t.soundOff}
              </span>
            </button>

            <Link
              href="/rise-fall/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
            >
              <TrendingUp className="h-3.5 w-3.5" />
              {config.language === "si" ? "Rise & Fall පිටුව" : "Rise & Fall"}
            </Link>

            <button
              type="button"
              onClick={onOpenBotManager}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-surface-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500"
            >
              <Bot className="h-3.5 w-3.5 text-cyan-400" />
              {t.manageBots}
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25"
            >
              <Settings className="h-3.5 w-3.5" />
              {t.settings}
            </button>
          </div>
        </div>

        {/* Sticky Risk & Balance Controls */}
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-surface-900 px-3 py-2">
            <span className="text-xs font-medium text-slate-400">
              {t.balanceLabel}
            </span>
            <input
              type="number"
              min={5}
              step={5}
              value={config.balanceUsd}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 1) {
                  onUpdateConfig({ balanceUsd: v });
                }
              }}
              className="w-28 rounded-lg border border-slate-700 bg-surface-950 px-2.5 py-1 text-right text-sm font-semibold text-white focus:border-emerald-500 focus:outline-none"
            />
          </label>

          <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-surface-900 px-3 py-2">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
              <Shield className="h-3.5 w-3.5 text-emerald-400" />
              {t.riskModeLabel}
            </span>
            <select
              value={config.riskMode}
              onChange={(e) =>
                onUpdateConfig({ riskMode: e.target.value as RiskMode })
              }
              className="rounded-lg border border-slate-700 bg-surface-950 px-2.5 py-1 text-xs font-semibold text-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="SAFE">{t.riskModes.SAFE}</option>
              <option value="BALANCED">{t.riskModes.BALANCED}</option>
              <option value="AGGRESSIVE">{t.riskModes.AGGRESSIVE}</option>
            </select>
          </label>

          <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-surface-900 px-3 py-2">
            <span className="text-xs font-medium text-slate-400">
              {t.strategyFilterLabel}
            </span>
            <select
              value={config.categoryFilter}
              onChange={(e) =>
                onUpdateConfig({
                  categoryFilter: e.target.value as "ALL" | BotCategory,
                })
              }
              className="rounded-lg border border-slate-700 bg-surface-950 px-2.5 py-1 text-xs font-semibold text-white focus:border-emerald-500 focus:outline-none"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {t.categories[cat]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Session P&L & Auto-Stop Progress Bar */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-surface-900/90 px-3 py-2 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="font-medium text-slate-400">
              {t.sessionPnlLabel}:
            </span>
            <span
              className={`font-bold ${
                sessionPnL >= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {sessionPnL >= 0 ? `+$${sessionPnL.toFixed(2)}` : `-$${Math.abs(sessionPnL).toFixed(2)}`}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                sessionStatus === "PROFIT_TARGET_HIT"
                  ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : sessionStatus === "LOSS_LIMIT_HIT"
                    ? "border border-rose-500/40 bg-rose-500/15 text-rose-300"
                    : "border border-slate-700 bg-slate-800 text-slate-300"
              }`}
            >
              {sessionStatus === "PROFIT_TARGET_HIT"
                ? t.sessionStatusProfitHit
                : sessionStatus === "LOSS_LIMIT_HIT"
                  ? t.sessionStatusLossHit
                  : t.sessionStatusActive}
            </span>
          </div>

          <div className="flex flex-1 items-center gap-3 min-w-[200px] max-w-md">
            <span className="text-[11px] text-rose-400 font-mono">
              -${limitUsd}
            </span>
            <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all duration-300 ${
                  sessionPnL >= 0 ? "bg-emerald-500" : "bg-rose-500"
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="text-[11px] text-emerald-400 font-mono">
              +${targetUsd}
            </span>
          </div>

          <button
            type="button"
            onClick={onResetSession}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-surface-950 px-2.5 py-1 text-[11px] font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
            {t.sessionResetBtn}
          </button>
        </div>
      </div>
    </header>
  );
}

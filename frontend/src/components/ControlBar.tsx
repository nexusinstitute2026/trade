"use client";

import React from "react";
import Link from "next/link";
import {
  Activity,
  Bot,
  Globe,
  Hash,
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

export interface ControlBarProps {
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
  const formattedPnl =
    sessionPnL >= 0
      ? `+$${sessionPnL.toFixed(2)}`
      : `-$${Math.abs(sessionPnL).toFixed(2)}`;

  const statusLabel =
    sessionStatus === "PROFIT_TARGET_HIT"
      ? t.sessionStatusProfitHit
      : sessionStatus === "LOSS_LIMIT_HIT"
        ? t.sessionStatusLossHit
        : t.sessionStatusActive;

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#060911]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 lg:h-14 lg:flex-nowrap lg:py-0">
        {/* Left: Brand + Subtle Live Status Dot */}
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/"
            className="flex items-center gap-2.5 group focus:outline-none"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-500/25 bg-emerald-500/10 text-emerald-400 transition group-hover:border-emerald-500/40">
              <Activity className="h-4 w-4" />
            </div>
            <span className="truncate text-sm font-semibold tracking-tight text-slate-100">
              ProfitHub
            </span>
          </Link>

          <div
            title={`${derivConnected ? t.derivLive : t.derivConnecting} · ${marketsWarmedUp}/${totalMarkets} ${t.marketsWarmed} (${runtimeMode === "backend" ? t.modeBackend : t.modeBrowser})`}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-[#0b101b] px-2.5 py-1 text-[11px] font-medium text-slate-300 tabular-nums"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                derivConnected
                  ? "animate-pulse bg-emerald-400"
                  : "bg-amber-400"
              }`}
            />
            <span>
              {marketsWarmedUp}/{totalMarkets}
            </span>
            <span className="hidden sm:inline text-slate-600">·</span>
            <span className="hidden sm:inline text-[10px] uppercase tracking-wider text-slate-400">
              {runtimeMode === "backend" ? "API" : "WS"}
            </span>
          </div>
        </div>

        {/* Center: Compact Balance / Risk / Category Micro-Controls + Inline P&L Pill */}
        <div className="order-3 flex w-full flex-wrap items-center gap-2 lg:order-2 lg:w-auto lg:flex-nowrap">
          <div className="flex h-8 items-center divide-x divide-white/[0.07] rounded-lg border border-white/[0.07] bg-[#0b101b]">
            {/* Balance */}
            <label
              title={t.balanceLabel}
              className="flex h-full items-center gap-1 px-2.5 text-xs"
            >
              <span className="text-[11px] font-medium text-slate-500">$</span>
              <input
                type="number"
                min={5}
                step={5}
                aria-label={t.balanceLabel}
                value={config.balanceUsd}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 1) {
                    onUpdateConfig({ balanceUsd: v });
                  }
                }}
                className="w-14 bg-transparent text-right text-xs font-medium text-slate-100 tabular-nums focus:outline-none"
              />
            </label>

            {/* Risk Mode */}
            <label
              title={t.riskModeLabel}
              className="flex h-full items-center gap-1 px-2"
            >
              <Shield className="h-3 w-3 shrink-0 text-emerald-400/80" />
              <select
                aria-label={t.riskModeLabel}
                value={config.riskMode}
                onChange={(e) =>
                  onUpdateConfig({ riskMode: e.target.value as RiskMode })
                }
                className="cursor-pointer bg-transparent text-xs font-medium text-slate-200 focus:outline-none"
              >
                <option value="SAFE" className="bg-[#0b101b] text-slate-200">
                  {t.riskModes.SAFE}
                </option>
                <option value="BALANCED" className="bg-[#0b101b] text-slate-200">
                  {t.riskModes.BALANCED}
                </option>
                <option value="AGGRESSIVE" className="bg-[#0b101b] text-slate-200">
                  {t.riskModes.AGGRESSIVE}
                </option>
              </select>
            </label>

            {/* Category Filter */}
            <label
              title={t.strategyFilterLabel}
              className="flex h-full items-center px-2"
            >
              <select
                aria-label={t.strategyFilterLabel}
                value={config.categoryFilter}
                onChange={(e) =>
                  onUpdateConfig({
                    categoryFilter: e.target.value as "ALL" | BotCategory,
                  })
                }
                className="max-w-[125px] cursor-pointer truncate bg-transparent text-xs font-medium text-slate-300 focus:outline-none"
              >
                {CATEGORIES.map((cat) => (
                  <option
                    key={cat}
                    value={cat}
                    className="bg-[#0b101b] text-slate-200"
                  >
                    {t.categories[cat]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Inline Session P&L Pill */}
          <div
            title={`${t.sessionPnlLabel}: ${formattedPnl} (${statusLabel} · -${limitUsd} / +${targetUsd})`}
            className={`flex h-8 items-center gap-2 rounded-lg border px-2.5 text-xs tabular-nums ${
              sessionStatus === "PROFIT_TARGET_HIT"
                ? "border-emerald-500/30 bg-emerald-500/[0.06]"
                : sessionStatus === "LOSS_LIMIT_HIT"
                  ? "border-rose-500/30 bg-rose-500/[0.06]"
                  : "border-white/[0.07] bg-[#0b101b]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                sessionStatus === "PROFIT_TARGET_HIT"
                  ? "bg-emerald-400"
                  : sessionStatus === "LOSS_LIMIT_HIT"
                    ? "bg-rose-400"
                    : "bg-slate-500"
              }`}
            />
            <span className="hidden text-[10px] font-medium text-slate-400 sm:inline">
              {t.sessionPnlShort}
            </span>
            <span
              className={`font-semibold ${
                sessionPnL >= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {formattedPnl}
            </span>
            <button
              type="button"
              onClick={onResetSession}
              title={t.sessionResetBtn}
              aria-label={t.sessionResetBtn}
              className="rounded p-0.5 text-slate-500 transition hover:bg-white/[0.06] hover:text-slate-200"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Right: Quiet Utility Buttons */}
        <div className="order-2 flex items-center gap-1.5 lg:order-3">
          <Link
            href="/rise-fall/"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#0b101b] px-2.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/35 hover:text-emerald-300"
          >
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">Rise & Fall</span>
          </Link>

          <Link
            href="/over-under/"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#0b101b] px-2.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/35 hover:text-cyan-300"
          >
            <Hash className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Over / Under</span>
          </Link>

          <button
            type="button"
            onClick={onOpenBotManager}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#0b101b] px-2.5 text-xs font-medium text-slate-300 transition hover:border-white/[0.16] hover:text-white"
          >
            <Bot className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden sm:inline">{t.manageBots}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateConfig({
                language: config.language === "en" ? "si" : "en",
              })
            }
            title={t.languageLabel}
            aria-label={t.languageLabel}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0b101b] px-2 text-xs font-medium text-slate-300 transition hover:border-white/[0.16] hover:text-white"
          >
            <Globe className="h-3.5 w-3.5 text-cyan-400" />
            <span>{config.language === "en" ? "EN" : "සිං"}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateConfig({ soundAlerts: !config.soundAlerts })
            }
            title={config.soundAlerts ? t.soundOn : t.soundOff}
            aria-label={config.soundAlerts ? t.soundOn : t.soundOff}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.07] bg-[#0b101b] text-slate-300 transition hover:border-white/[0.16] hover:text-white"
          >
            {config.soundAlerts ? (
              <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <VolumeX className="h-3.5 w-3.5 text-slate-500" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title={t.settings}
            aria-label={t.settings}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#0b101b] px-2.5 text-xs font-medium text-slate-300 transition hover:border-white/[0.16] hover:text-white"
          >
            <Settings className="h-3.5 w-3.5 text-slate-400" />
            <span className="hidden xl:inline">{t.settings}</span>
          </button>
        </div>
      </div>
    </header>
  );
}

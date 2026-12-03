"use client";

import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Cpu,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import type {
  AIRecommendation,
  CrashPumpPrediction,
  LanguageCode,
  RiskTier,
} from "@profithub/shared";
import type { Translations } from "@/lib/i18n";

interface HeroCardProps {
  t: Translations;
  language: LanguageCode;
  recommendation: AIRecommendation | null;
  aiErrors?: string[];
  crashPumpAlerts?: CrashPumpPrediction[];
  hasConfiguredAI?: boolean;
  onOpenSettings?: () => void;
  onInspectMarket: (symbol: string, botId: string) => void;
}

function riskBadgeStyle(tier: RiskTier): string {
  switch (tier) {
    case "LOW":
      return "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-300";
    case "LOW_MEDIUM":
      return "border-teal-500/25 bg-teal-500/[0.08] text-teal-300";
    case "MEDIUM":
      return "border-amber-500/25 bg-amber-500/[0.08] text-amber-300";
    case "MEDIUM_HIGH":
      return "border-orange-500/25 bg-orange-500/[0.08] text-orange-300";
    case "HIGH":
    case "EXTREME":
      return "border-rose-500/25 bg-rose-500/[0.08] text-rose-300";
  }
}

export function HeroCard({
  t,
  language,
  recommendation,
  aiErrors = [],
  crashPumpAlerts = [],
  hasConfiguredAI = false,
  onOpenSettings,
  onInspectMarket,
}: HeroCardProps) {
  const isSi = language === "si";
  const top = recommendation?.top_recommendation;
  const activeCrashAlerts = crashPumpAlerts.filter(
    (a) => a.warningLevel !== "SAFE"
  );
  const confidence = top?.confidence ?? 0;

  // Compact SVG confidence ring
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (confidence / 100) * circumference;

  const rationale =
    language === "si"
      ? top?.rationale_si || top?.rationale || ""
      : top?.rationale || "";

  const warnings =
    language === "si"
      ? recommendation?.avoid_warnings_si ?? []
      : recommendation?.avoid_warnings ?? [];

  const alternatives = recommendation?.alternatives ?? [];

  // Build uniform 4-column metric cells cleanly
  const primaryMetric = (() => {
    if (!top) return { label: t.signalDirection, value: "—", tone: "text-slate-300" };
    if (typeof top.target_digit === "number") {
      return {
        label: t.targetDigit,
        value: String(top.target_digit),
        tone: "text-cyan-300",
      };
    }
    if (top.suggested_settings.growth_rate) {
      return {
        label: t.growthRate,
        value: top.suggested_settings.growth_rate,
        tone: "text-cyan-300",
      };
    }
    if (top.signal) {
      return {
        label: t.signalDirection,
        value: top.signal,
        tone: "text-emerald-300",
      };
    }
    return { label: t.signalDirection, value: "AUTO", tone: "text-slate-200" };
  })();

  const secondaryMetric = (() => {
    if (!top) return { label: t.growthRate, value: "—", tone: "text-slate-300" };
    if (typeof top.target_digit === "number" && top.signal) {
      return {
        label: t.signalDirection,
        value: top.signal,
        tone: "text-emerald-300",
      };
    }
    if (top.suggested_settings.growth_rate && top.signal) {
      return {
        label: t.signalDirection,
        value: top.signal,
        tone: "text-emerald-300",
      };
    }
    if (top.suggested_settings.growth_rate && typeof top.target_digit === "number") {
      return {
        label: t.growthRate,
        value: top.suggested_settings.growth_rate,
        tone: "text-cyan-300",
      };
    }
    return {
      label: isSi ? "අවදානම් මට්ටම" : "Risk Tier",
      value: top.risk_badge.replace(/_/g, " "),
      tone: "text-slate-200",
    };
  })();

  const engineLabel =
    recommendation?.provider_used === "quant_fallback"
      ? isSi
        ? "Quant Engine"
        : "Quant Engine"
      : recommendation
        ? `${recommendation.provider_used.toUpperCase()} · ${recommendation.model_used}`
        : "Quant Engine";

  return (
    <section className="space-y-4">
      {/* Slim 1-line Legal / Statistical Honesty Strip (Non-dismissible) */}
      <div className="flex items-start sm:items-center gap-2.5 rounded-lg border border-amber-500/20 bg-amber-500/[0.04] px-3.5 py-2 text-[11px] leading-snug text-amber-200/80">
        <ShieldAlert className="mt-0.5 sm:mt-0 h-3.5 w-3.5 shrink-0 text-amber-400/90" />
        <p className="min-w-0">
          <span className="font-semibold text-amber-300">
            {t.honestyBannerTitle}:{" "}
          </span>
          <span className="text-amber-100/75">{t.honestyBannerBody}</span>
        </p>
      </div>

      {/* Main 12-Column Terminal Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left (8 cols): Primary Recommendation Card */}
        <div className="lg:col-span-8 flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#0b101b] p-5">
          {top ? (
            <div>
              {/* Header Row: Status + Risk + Engine on left | Compact Confidence Ring on right */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      top.status === "RUN_BOT"
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        : top.status === "WAIT_FOR_TRIGGER"
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                          : top.status === "HOLD_NO_EDGE"
                            ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                            : "border-cyan-500/30 bg-cyan-500/10 text-cyan-300"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        top.status === "RUN_BOT"
                          ? "bg-emerald-400"
                          : top.status === "WAIT_FOR_TRIGGER"
                            ? "bg-amber-400"
                            : top.status === "HOLD_NO_EDGE"
                              ? "bg-rose-400"
                              : "bg-cyan-400"
                      }`}
                    />
                    {t.aiStatuses[top.status]}
                  </span>

                  <span
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${riskBadgeStyle(
                      top.risk_badge
                    )}`}
                  >
                    {top.risk_badge.replace(/_/g, " ")}
                  </span>

                  <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.06] bg-[#070a12] px-2 py-0.5 text-[11px] font-mono text-slate-400">
                    <Cpu className="h-3 w-3 text-cyan-400/80" />
                    <span className="max-w-[200px] truncate">{engineLabel}</span>
                  </span>
                </div>

                {/* Compact Confidence Score & Ring */}
                <div className="flex items-center gap-2.5">
                  <div className="text-right">
                    <div className="text-base font-bold leading-none text-white tabular-nums">
                      {confidence}%
                    </div>
                    <div className="mt-0.5 text-[10px] uppercase tracking-wider text-slate-500">
                      {t.confidenceLabel}
                    </div>
                  </div>
                  <div className="relative flex h-11 w-11 items-center justify-center">
                    <svg className="h-11 w-11 -rotate-90" viewBox="0 0 44 44">
                      <circle
                        cx="22"
                        cy="22"
                        r={radius}
                        fill="none"
                        stroke="rgba(255,255,255,0.07)"
                        strokeWidth="3.5"
                      />
                      <circle
                        cx="22"
                        cy="22"
                        r={radius}
                        fill="none"
                        stroke={
                          confidence >= 80
                            ? "#10b981"
                            : confidence >= 60
                              ? "#f59e0b"
                              : "#f43f5e"
                        }
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={dashOffset}
                        className="transition-all duration-500"
                      />
                    </svg>
                  </div>
                </div>
              </div>

              {/* Prominent Bot Name + Market + Primary CTA */}
              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    {t.heroHeading}
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                    <h2 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
                      {top.bot_name}
                    </h2>
                    <span className="text-sm font-medium text-cyan-400">
                      @ {top.market_name}
                    </span>
                    <span className="text-xs font-mono text-slate-500">
                      {top.market_symbol}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onInspectMarket(top.market_symbol, top.bot_id)
                  }
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
                >
                  <span>
                    {isSi ? "පරීක්ෂා කර Trade කරන්න" : "Inspect & Trade"}
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Uniform 4-Column Metric Strip */}
              <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                  <div className="text-[11px] font-medium text-slate-500">
                    {primaryMetric.label}
                  </div>
                  <div
                    className={`mt-1 text-base font-semibold tabular-nums ${primaryMetric.tone}`}
                  >
                    {primaryMetric.value}
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                  <div className="text-[11px] font-medium text-slate-500">
                    {secondaryMetric.label}
                  </div>
                  <div
                    className={`mt-1 truncate text-sm font-semibold tabular-nums ${secondaryMetric.tone}`}
                  >
                    {secondaryMetric.value}
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t.suggestedStake}
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-base font-semibold text-emerald-400 tabular-nums">
                      ${top.suggested_settings.suggested_stake_usd}
                    </span>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      ({top.suggested_settings.stake_percent_of_balance})
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.06] bg-[#070a12] p-3">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t.stopLossRule}
                  </div>
                  <div
                    title={top.suggested_settings.stop_loss_rule}
                    className="mt-1 truncate text-sm font-semibold text-rose-300 tabular-nums"
                  >
                    {top.suggested_settings.stop_loss_rule}
                  </div>
                </div>
              </div>

              {/* Clean AI Rationale Section */}
              <div className="mt-5 border-t border-white/[0.06] pt-4">
                <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  {t.aiRationaleHeading}
                </div>
                <p className="text-sm leading-relaxed text-slate-300">
                  {rationale}
                </p>

                {recommendation?.provider_used === "quant_fallback" &&
                  !hasConfiguredAI &&
                  onOpenSettings && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#070a12] px-3 py-2 text-xs text-slate-400">
                      <span>
                        {isSi
                          ? "Groq AI අක්‍රීයයි — දැනට Layer 1 Quant Engine ක්‍රියාත්මක වේ."
                          : "Groq AI inactive — running deterministic Layer 1 Quant Engine."}
                      </span>
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="font-medium text-cyan-400 transition hover:text-cyan-300"
                      >
                        {isSi ? "Groq Key එක් කරන්න" : "Add Groq Key →"}
                      </button>
                    </div>
                  )}

                {aiErrors.length > 0 && (
                  <div className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/[0.06] px-3 py-2 text-xs text-rose-300">
                    <span className="font-semibold">
                      {isSi ? "AI දෝෂය:" : "AI Provider Error:"}{" "}
                    </span>
                    {aiErrors.join(" | ")}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 text-center">
              <Activity className="h-5 w-5 animate-pulse text-slate-500" />
              <div className="text-sm font-medium text-slate-300">
                {t.derivConnecting}
              </div>
              <div className="text-xs text-slate-500">
                {isSi
                  ? "සජීවී වෙළඳපොළ දත්ත ලැබෙමින් පවතී..."
                  : "Warming up live synthetic market feeds..."}
              </div>
            </div>
          )}
        </div>

        {/* Right (4 cols): Clean Intelligence Rail */}
        <div className="lg:col-span-4 space-y-4">
          {/* Card 1: Alternative Setups */}
          <div className="rounded-xl border border-white/[0.08] bg-[#0b101b] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {t.alternativesHeading}
              </h3>
              <span className="rounded border border-white/[0.06] bg-[#070a12] px-1.5 py-0.5 text-[10px] font-medium text-slate-400 tabular-nums">
                {alternatives.length}
              </span>
            </div>

            {alternatives.length > 0 ? (
              <div className="space-y-2">
                {alternatives.map((alt) => (
                  <button
                    key={`${alt.bot_id}-${alt.market_symbol}`}
                    type="button"
                    onClick={() =>
                      onInspectMarket(alt.market_symbol, alt.bot_id)
                    }
                    className="group flex w-full items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#070a12] px-3 py-2.5 text-left transition hover:border-cyan-500/35"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-100 group-hover:text-cyan-300 transition">
                        {alt.bot_name}{" "}
                        <span className="text-slate-500">·</span>{" "}
                        <span className="text-cyan-400/90">
                          {alt.market_name}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                        {language === "si" ? alt.rationale_si : alt.rationale}
                      </div>
                    </div>
                    <span className="shrink-0 rounded border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-400 tabular-nums">
                      {alt.confidence}%
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-white/[0.05] bg-[#070a12] px-3 py-4 text-center text-xs text-slate-500">
                {isSi
                  ? "විකල්ප සංඥා පූරණය වෙමින්..."
                  : "Scanning alternative setups..."}
              </div>
            )}
          </div>

          {/* Card 2: Risk & Crash/Pump Radar */}
          <div className="rounded-xl border border-white/[0.08] bg-[#0b101b] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {isSi
                  ? "අවදානම් සහ Crash/Pump රේඩාර්"
                  : "Risk & Crash/Pump Radar"}
              </h3>
              <span className="rounded border border-white/[0.06] bg-[#070a12] px-1.5 py-0.5 text-[10px] font-medium text-slate-400 tabular-nums">
                {activeCrashAlerts.length}
              </span>
            </div>

            {activeCrashAlerts.length === 0 && warnings.length === 0 ? (
              <div className="rounded-lg border border-white/[0.05] bg-[#070a12] px-3 py-4 text-center text-xs text-slate-500">
                {isSi
                  ? "දැනට අසාමාන්‍ය අවදානම් සංඥා නොමැත"
                  : "No active crash/pump anomalies detected"}
              </div>
            ) : (
              <div className="space-y-2.5">
                {activeCrashAlerts.slice(0, 3).map((cp) => {
                  const isDump = cp.probabilityDrop >= cp.probabilityPump;
                  return (
                    <div
                      key={cp.symbol}
                      className="rounded-lg border border-white/[0.06] bg-[#070a12] px-3 py-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-slate-200">
                          {cp.symbol}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                            isDump
                              ? "border-rose-500/25 bg-rose-500/10 text-rose-300"
                              : "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                          }`}
                        >
                          {isDump ? (
                            <TrendingDown className="h-3 w-3" />
                          ) : (
                            <TrendingUp className="h-3 w-3" />
                          )}
                          {isDump
                            ? `DROP ${cp.probabilityDrop}%`
                            : `PUMP ${cp.probabilityPump}%`}
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-2 text-[11px] text-slate-400">
                        {(isSi ? cp.reasonsSi[0] : cp.reasonsEn[0]) ||
                          cp.regime.replace(/_/g, " ")}
                      </div>
                    </div>
                  );
                })}

                {warnings.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {warnings.map((w, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-2 rounded-lg border border-rose-500/20 bg-rose-500/[0.04] px-3 py-2 text-[11px] leading-snug text-rose-200/90"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

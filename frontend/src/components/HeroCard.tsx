"use client";

import React from "react";
import { AlertTriangle, Cpu, ShieldAlert, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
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

function riskBadgeColor(tier: RiskTier): string {
  switch (tier) {
    case "LOW":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
    case "LOW_MEDIUM":
      return "border-teal-500/40 bg-teal-500/15 text-teal-300";
    case "MEDIUM":
      return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    case "MEDIUM_HIGH":
      return "border-orange-500/40 bg-orange-500/15 text-orange-300";
    case "HIGH":
    case "EXTREME":
      return "border-rose-500/40 bg-rose-500/15 text-rose-300";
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
  const radius = 44;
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

  return (
    <section className="space-y-3">
      {/* Non-dismissible Statistical Honesty Banner (PRD Section 7) */}
      <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        <div>
          <span className="font-semibold text-amber-300">
            {t.honestyBannerTitle}:{" "}
          </span>
          <span>{t.honestyBannerBody}</span>
        </div>
      </div>

      {/* Main Hero Card */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-gradient-to-br from-surface-900 via-surface-900 to-slate-900 p-5 shadow-2xl">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          {/* Left: #1 Winning Bot + Market */}
          <div className="flex-1 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                {t.heroHeading}
              </span>
              {top && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                    top.status === "RUN_BOT"
                      ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                      : top.status === "WAIT_FOR_TRIGGER"
                        ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                        : top.status === "HOLD_NO_EDGE"
                          ? "border-rose-400/50 bg-rose-500/20 text-rose-200"
                          : "border-cyan-400/50 bg-cyan-500/20 text-cyan-200"
                  }`}
                >
                  {t.aiStatuses[top.status]}
                </span>
              )}
              {top && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${riskBadgeColor(
                    top.risk_badge
                  )}`}
                >
                  {top.risk_badge}
                </span>
              )}
            </div>

            {top ? (
              <>
                <div className="flex flex-wrap items-baseline gap-3">
                  <button
                    type="button"
                    onClick={() => onInspectMarket(top.market_symbol, top.bot_id)}
                    className="text-left text-2xl font-extrabold tracking-tight text-white transition hover:text-cyan-300 sm:text-3xl"
                  >
                    {top.bot_name}
                  </button>
                  <span className="text-sm font-semibold text-cyan-300">
                    @ {top.market_name} ({top.market_symbol})
                  </span>
                </div>

                {/* Parameter Pills */}
                <div className="flex flex-wrap gap-2 text-xs">
                  {typeof top.target_digit === "number" && (
                    <div className="flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-950/40 px-3 py-1.5 font-bold text-cyan-200">
                      <span className="text-slate-400 font-normal">{t.targetDigit}:</span>
                      <span className="text-sm text-cyan-300">{top.target_digit}</span>
                    </div>
                  )}
                  {top.signal && (
                    <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3 py-1.5 font-bold text-emerald-200">
                      <span className="text-slate-400 font-normal">{t.signalDirection}:</span>
                      <span className="text-sm text-emerald-300">{top.signal}</span>
                    </div>
                  )}
                  {top.suggested_settings.growth_rate && (
                    <div className="flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-950/40 px-3 py-1.5 font-bold text-indigo-200">
                      <span className="text-slate-400 font-normal">{t.growthRate}:</span>
                      <span className="text-sm text-indigo-300">{top.suggested_settings.growth_rate}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-slate-200">
                    <span className="text-slate-400">{t.suggestedStake}:</span>
                    <span className="font-semibold text-emerald-300">${top.suggested_settings.suggested_stake_usd}</span>
                    <span className="text-[10px] text-slate-400">({top.suggested_settings.stake_percent_of_balance})</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-slate-300">
                    <span className="text-slate-400">{t.stopLossRule}:</span>
                    <span className="font-semibold text-rose-300">{top.suggested_settings.stop_loss_rule}</span>
                  </div>
                </div>

                {/* Bilingual Rationale */}
                <div className="rounded-xl border border-slate-800 bg-surface-950/70 p-3.5">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span className="font-semibold text-slate-300">
                      {t.aiRationaleHeading}
                    </span>
                    <span className="inline-flex items-center gap-1 text-cyan-300">
                      <Cpu className="h-3.5 w-3.5" />
                      {t.poweredBy}:{" "}
                      {recommendation?.provider_used === "quant_fallback"
                        ? t.quantFallbackLabel
                        : `${recommendation?.provider_used.toUpperCase()} (${recommendation?.model_used})`}
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-200">
                    {rationale}
                  </p>
                  {recommendation?.provider_used === "quant_fallback" &&
                    !hasConfiguredAI &&
                    onOpenSettings && (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-500/30 bg-indigo-950/30 px-2.5 py-1.5 text-[11px] text-indigo-200">
                        <span>
                          {isSi
                            ? "Groq AI අක්‍රීයයි (Groq API Key එකක් ඇතුළත් කර නැත) — දැනට Layer 1 Quant Engine ක්‍රියාත්මක වේ."
                            : "Groq AI Engine is inactive (no Groq API key configured) — running Layer 1 Quant Engine."}
                        </span>
                        <button
                          type="button"
                          onClick={onOpenSettings}
                          className="rounded bg-indigo-500/30 px-2 py-0.5 font-semibold text-indigo-100 hover:bg-indigo-500/50"
                        >
                          {isSi ? "Groq Key එක් කරන්න" : "Add Groq Key"}
                        </button>
                      </div>
                    )}
                  {aiErrors.length > 0 && (
                    <div className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-2.5 py-1.5 text-[11px] text-rose-200">
                      <span className="font-semibold text-rose-300">
                        {isSi ? "AI දෝෂය:" : "AI Provider Error:"}{" "}
                      </span>
                      {aiErrors.join(" | ")}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="py-6 text-sm text-slate-400">
                {t.derivConnecting}
              </div>
            )}
          </div>

          {/* Right: Animated Confidence Gauge */}
          <div className="flex shrink-0 flex-col items-center justify-center rounded-2xl border border-slate-800 bg-surface-950/80 px-6 py-5">
            <div className="relative flex h-28 w-28 items-center justify-center">
              <svg className="h-28 w-28 -rotate-90" viewBox="0 0 104 104">
                <circle
                  cx="52"
                  cy="52"
                  r={radius}
                  fill="none"
                  stroke="#1e293b"
                  strokeWidth="8"
                />
                <circle
                  cx="52"
                  cy="52"
                  r={radius}
                  fill="none"
                  stroke={
                    confidence >= 80
                      ? "#10b981"
                      : confidence >= 60
                        ? "#f59e0b"
                        : "#ef4444"
                  }
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  className="transition-all duration-500"
                />
              </svg>
              <div className="absolute text-center">
                <div className="text-2xl font-extrabold text-white">
                  {confidence}%
                </div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  {t.confidenceLabel}
                </div>
              </div>
            </div>
            {top && (
              <button
                type="button"
                onClick={() => onInspectMarket(top.market_symbol, top.bot_id)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-500/25"
              >
                <TrendingUp className="h-3.5 w-3.5" />
                {t.inspectBtn}
              </button>
            )}
          </div>
        </div>

        {/* Alternatives & Avoid Warnings */}
        {((recommendation?.alternatives?.length ?? 0) > 0 || warnings.length > 0) && (
          <div className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-800 pt-4 lg:grid-cols-2">
            {(recommendation?.alternatives?.length ?? 0) > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {t.alternativesHeading}
                </h3>
                <div className="space-y-2">
                  {recommendation!.alternatives.map((alt) => (
                    <button
                      key={`${alt.bot_id}-${alt.market_symbol}`}
                      type="button"
                      onClick={() =>
                        onInspectMarket(alt.market_symbol, alt.bot_id)
                      }
                      className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-surface-950/60 px-3 py-2 text-left transition hover:border-cyan-500/40"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate text-xs font-semibold text-white">
                          {alt.bot_name} ·{" "}
                          <span className="text-cyan-300">{alt.market_name}</span>
                        </div>
                        <div className="truncate text-[11px] text-slate-400">
                          {language === "si" ? alt.rationale_si : alt.rationale}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-300">
                        {alt.confidence}%
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {warnings.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-rose-400">
                  {t.avoidWarningsHeading}
                </h3>
                <div className="space-y-1.5">
                  {warnings.map((w, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-950/20 px-3 py-2 text-xs text-rose-200"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Live Crash / Pump Radar Strip */}
        {activeCrashAlerts.length > 0 && (
          <div className="mt-5 border-t border-slate-800 pt-4">
            <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
              <TrendingDown className="h-3.5 w-3.5 text-rose-400" />
              {isSi
                ? "🚨 සජීවී Market Crash / Pump පුරෝකථන රේඩාර්"
                : "🚨 Live Crash & Pump Breakout Radar"}
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {activeCrashAlerts.slice(0, 6).map((cp) => {
                const isDump = cp.probabilityDrop >= cp.probabilityPump;
                return (
                  <div
                    key={cp.symbol}
                    className={`rounded-xl border px-3 py-2.5 text-xs ${
                      cp.warningLevel === "CRITICAL_DUMP_RISK"
                        ? "border-rose-500/50 bg-rose-950/30"
                        : cp.warningLevel === "HIGH_PUMP_CHANCE"
                          ? "border-emerald-500/50 bg-emerald-950/30"
                          : "border-amber-500/35 bg-amber-950/20"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{cp.symbol}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          isDump
                            ? "bg-rose-500/20 text-rose-300"
                            : "bg-emerald-500/20 text-emerald-300"
                        }`}
                      >
                        {isDump
                          ? `📉 DROP ${cp.probabilityDrop}%`
                          : `🚀 PUMP ${cp.probabilityPump}%`}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-300 line-clamp-2">
                      {(isSi ? cp.reasonsSi[0] : cp.reasonsEn[0]) ||
                        cp.regime.replace(/_/g, " ")}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

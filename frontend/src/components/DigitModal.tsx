"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Sliders,
  TrendingUp,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import {
  evaluateMarketTraps,
  predictCrashOrPump,
  type BotCategory,
  type LanguageCode,
  type MarketSnapshot,
  type ScoredBotMatch,
  type SessionStatus,
} from "@profithub/shared";
import type { AutoTradeSettings } from "@/hooks/useScannerEngine";
import {
  executeBrowserDerivTrade,
  type BrowserTradeResult,
} from "@/lib/derivBrowserTrader";
import type { Translations } from "@/lib/i18n";

function getCategoryGuide(category: BotCategory, isSi: boolean): string {
  if (isSi) {
    switch (category) {
      case "ACCUMULATOR":
        return "මෙම Bot එක වෙළඳපොලේ මිල හදිසි පැනීම් (spikes) නොමැතිව සන්සුන්ව පටු කලාපයක් (Bollinger Band) ඇතුළත ගමන් කරන විට ටික් එකෙන් ටික් ලාභ එකතු කරයි. වෙළඳපොල වේගයෙන් උඩ-පහළ යන විට මෙය භාවිතා නොකළ යුතුය.";
      case "OVER_UNDER":
        return "මෙම Bot එක අවසන් ටික් 30–100 තුළ අවසන් අංක (0–9) වල ව්‍යාප්තිය පරීක්ෂා කර, අඩු අංක (0–2) හෝ ඉහළ අංක (7–9) අඩුවෙන් එන වෙළඳපොලක Over/Under Trade එකක් විවෘත කරයි.";
      case "EVEN_ODD":
        return "මෙම Bot එක අවසන් ටික් 50 තුළ ඉරට්ටේ (Even) හෝ ඔත්තේ (Odd) අංක වැඩි ප්‍රතිශතයකින් එන්නේ දැයි සහ අඛණ්ඩ රැල්ල (streak) අවසන් වන අවස්ථාවන් හඳුනාගෙන Trade කරයි.";
      case "MATCHES_DIFFERS":
        return "මෙම Bot එක අවසන් ටික් 30–100 තුළ අඩුවෙන්ම පැමිණි සීතලම අංකය (Coldest Digit) සහ පුනරාවර්තන අනුපාතය (Repeat Rate) බලා Differs හෝ Matches Trade කරයි.";
      case "RISE_FALL":
      case "HIGHER_LOWER":
        return "මෙම Bot එක EMA 9/21/50 පෙළගැස්ම, ADX ප්‍රවණතා ශක්තිය සහ RSI ගම්‍යතාව මගින් වෙළඳපොල පැහැදිලිව ඉහළ (CALL) හෝ පහළ (PUT) යන දිශාව හඳුනාගෙන Trade කරයි.";
      default:
        return "මෙම Bot එක මිල චලනය (Price Action) සහ අවසන් අංක රටා යන දෙකම සංසන්දනය කර වඩාත් හිතකර අවස්ථාවේදී Trade කරයි.";
    }
  }

  switch (category) {
    case "ACCUMULATOR":
      return "Watches for calm, range-bound price action inside the Bollinger Channel with zero volatility spikes, accumulating tick-by-tick growth.";
    case "OVER_UNDER":
      return "Scans the last 30–100 digits for droughts in low digits (0–2) or high digits (7–9) so the Over/Under barrier has a statistical edge.";
    case "EVEN_ODD":
      return "Measures Even vs Odd parity skew over 50 ticks and detects streak exhaustion points before entering.";
    case "MATCHES_DIFFERS":
      return "Identifies the coldest digit (< 5% frequency) and low consecutive repeat rates over 30–100 ticks to place Differs/Matches trades.";
    case "RISE_FALL":
    case "HIGHER_LOWER":
      return "Checks EMA 9/21/50 alignment, ADX trend strength, and RSI room to follow clean directional momentum (CALL / PUT).";
    default:
      return "Combines price-action trend filters with last-digit frequency skew to pick the highest-probability contract.";
  }
}

function getRegimeLabel(regime: string, isSi: boolean): string {
  const map: Record<string, { en: string; si: string }> = {
    STABLE_RANGE: {
      en: "Stable Range (Calm)",
      si: "ස්ථාවර සන්සුන් වෙළඳපොල (Range)",
    },
    STRONG_UPTREND: {
      en: "Strong Uptrend",
      si: "ශක්තිමත් ඉහළ යන ප්‍රවණතාවක්",
    },
    STRONG_DOWNTREND: {
      en: "Strong Downtrend",
      si: "ශක්තිමත් පහළ යන ප්‍රවණතාවක්",
    },
    SIDEWAYS_CHOPPY: {
      en: "Sideways / Choppy",
      si: "දිශාවක් නැති අවුල් සහගත තත්ත්වය",
    },
    VOLATILE: {
      en: "High Volatility / Spikes",
      si: "අධික අස්ථාවරත්වය / හදිසි පැනීම්",
    },
  };
  return map[regime]?.[isSi ? "si" : "en"] ?? regime;
}

interface DigitModalProps {
  t: Translations;
  language: LanguageCode;
  match: ScoredBotMatch | null;
  snapshot: MarketSnapshot | null;
  autoTrade?: AutoTradeSettings;
  sessionStatus?: SessionStatus;
  runtimeMode?: "backend" | "browser";
  backendUrl?: string;
  derivAppId?: string;
  onClose: () => void;
}

function PriceBollingerChart({ snapshot }: { snapshot: MarketSnapshot }) {
  const prices = snapshot.price.recentPrices;
  const upper = snapshot.price.recentUpperBand;
  const middle = snapshot.price.recentMiddleBand;
  const lower = snapshot.price.recentLowerBand;

  if (prices.length < 2) {
    return (
      <div className="flex h-40 items-center justify-center text-xs text-slate-500">
        Warming up ticks...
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
    <svg viewBox={`0 0 ${w} ${h}`} className="h-44 w-full rounded-xl bg-surface-950 p-2">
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
        stroke="#22d3ee"
        strokeWidth="2.2"
        points={toPoints(prices)}
      />
    </svg>
  );
}

export function DigitModal({
  t,
  language,
  match,
  snapshot,
  autoTrade,
  sessionStatus = "ACTIVE",
  runtimeMode = "browser",
  backendUrl = "",
  derivAppId = "1089",
  onClose,
}: DigitModalProps) {
  const [windowKey, setWindowKey] = useState<"w30" | "w50" | "w100">("w50");
  const [executingTrade, setExecutingTrade] = useState(false);
  const [tradeResult, setTradeResult] = useState<BrowserTradeResult | null>(null);

  useEffect(() => {
    setTradeResult(null);
    setExecutingTrade(false);
  }, [match?.bot.id, match?.marketSymbol]);

  if (!match) return null;

  const isSi = language === "si";
  const win = snapshot?.digits.windows[windowKey];
  const traps = snapshot ? evaluateMarketTraps(snapshot) : null;
  const crashPump = snapshot ? predictCrashOrPump(snapshot) : null;
  const maxPct = win
    ? Math.max(...Object.values(win.freq), 0.15)
    : 0.2;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-700 bg-surface-900 p-6 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-400">
              <span>{t.modalTitle}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  match.status === "READY"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : match.status === "BUILDING"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {t.statuses[match.status]} · {match.finalScore}%
              </span>
              {match.bot.xml_verified && (
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  XML Verified
                </span>
              )}
            </div>
            <h2 className="mt-1 text-xl font-bold text-white">
              {match.bot.catalog_number} {match.bot.name} —{" "}
              {isSi ? match.marketNameSi : match.marketName} (
              {match.marketSymbol})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-surface-800 p-2 text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Smart Market Trap Warning Banner */}
        {traps?.hasAnyTrap && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/60 bg-rose-950/50 p-3.5 text-xs text-rose-100 shadow-lg shadow-rose-950/30">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div className="space-y-1">
              <div className="font-bold uppercase tracking-wide text-rose-300">
                {isSi
                  ? "🛑 වෙළඳපොල උගුල් අනතුරු ඇඟවීම (Market Trap Detected)"
                  : "🛑 Market Trap Warning — Trade With Extreme Caution"}
              </div>
              <div className="text-rose-200">
                {traps.spikeStorm && (
                  <span>
                    {isSi
                      ? `අවසන් ටික් 60 තුළ හදිසි පැනීම් ${snapshot?.price.spikeCount60 ?? 0} ක් (Spike Storm). `
                      : `Spike storm detected (${snapshot?.price.spikeCount60 ?? 0} spikes in last 60 ticks). `}
                  </span>
                )}
                {(traps.chopDetected || traps.volatileRegime) && (
                  <span>
                    {isSi
                      ? `වෙළඳපොල තත්ත්වය: ${getRegimeLabel(snapshot?.price.regime ?? "", true)}.`
                      : `Current regime: ${getRegimeLabel(snapshot?.price.regime ?? "", false)}.`}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Parity Exhaustion 6+ Streak Signal */}
        {traps?.parityExhaustionOpposite && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-cyan-500/40 bg-cyan-950/30 px-3.5 py-2.5 text-xs text-cyan-200">
            <span className="font-semibold">
              {isSi
                ? `⚡ අඛණ්ඩ ${traps.parityStreakLength}x parity රැල්ලක්! ප්‍රතිවිරුද්ධ දිශාව (${traps.parityExhaustionOpposite}) සඳහා වැඩි අවස්ථාවක්.`
                : `⚡ ${traps.parityStreakLength}x Parity Exhaustion Streak! Opposite contract (${traps.parityExhaustionOpposite}) favored.`}
            </span>
          </div>
        )}

        {/* Crash / Pump Prediction Card */}
        {crashPump && (
          <div className="mt-3 rounded-xl border border-slate-800 bg-surface-950/70 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold uppercase tracking-wider text-amber-300">
                {isSi
                  ? "🔮 Market Crash / Pump පුරෝකථනය"
                  : "🔮 Crash / Pump Breakdown Forecast"}
              </span>
              <div className="flex items-center gap-2 font-mono">
                <span className="rounded bg-rose-500/15 px-2 py-0.5 font-bold text-rose-300">
                  📉 {isSi ? "Drop අවදානම" : "Drop"}: {crashPump.probabilityDrop}%
                </span>
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-300">
                  🚀 {isSi ? "Pump අවස්ථාව" : "Pump"}: {crashPump.probabilityPump}%
                </span>
              </div>
            </div>
            {(isSi ? crashPump.reasonsSi : crashPump.reasonsEn).length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-slate-300">
                {(isSi ? crashPump.reasonsSi : crashPump.reasonsEn).map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Drawdown / Risk Filter Warning */}
        {(match.highDrawdownWarning || match.filterReason) && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/30 p-3.5 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div className="space-y-1">
              {match.filterReason && (
                <div className="font-semibold text-rose-300">
                  {isSi ? "අවදානම් පෙරහන:" : "Risk Filter:"} {match.filterReason}
                </div>
              )}
              {match.highDrawdownWarning && <div>{match.highDrawdownWarning}</div>}
            </div>
          </div>
        )}

        {/* Section 1: What This Bot Does & How It Reads the Market */}
        <div className="mt-4 rounded-xl border border-cyan-500/25 bg-gradient-to-br from-slate-950/90 to-slate-900/70 p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-cyan-300">
            <BookOpen className="h-4 w-4" />
            <span>
              {isSi
                ? "මේ බොට් එකෙන් වෙන්නේ මොකක්ද සහ මාර්කට් එක බලන්නේ කොහොමද?"
                : "How This Bot Works & How It Reads the Market"}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-slate-200">
            {getCategoryGuide(match.bot.category, isSi)}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            <span className="font-semibold text-slate-300">
              {isSi ? "බොට් උපායමාර්ගය: " : "Strategy Note: "}
            </span>
            {match.bot.entry_conditions.summary}
          </p>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-800 bg-surface-900/80 p-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                <TrendingUp className="h-3.5 w-3.5" />
                {isSi ? "දැනට මාර්කට් එකේ තත්ත්වය" : "Current Market Condition"}
              </div>
              <div className="mt-1 text-slate-200">
                {snapshot
                  ? getRegimeLabel(snapshot.price.regime, isSi)
                  : isSi
                    ? "දත්ත ලැබෙමින් පවතී..."
                    : "Loading live market state..."}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {isSi ? match.rationaleSi : match.rationaleEn}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-surface-900/80 p-2.5 text-xs">
              <div className="font-semibold text-amber-300">
                {isSi ? "සුදුසු / නුසුදුසු තත්ත්වයන්" : "Ideal vs. Avoid Conditions"}
              </div>
              <div className="mt-1 text-[11px] text-emerald-300">
                ✓ {isSi ? "සුදුසුයි:" : "Ideal:"}{" "}
                {match.bot.entry_conditions.ideal_regime.replace(/_/g, " ")}
              </div>
              <div className="mt-0.5 text-[11px] text-rose-300">
                ✕ {isSi ? "මඟහරින්න:" : "Avoid:"}{" "}
                {match.bot.entry_conditions.avoid_regime.replace(/_/g, " ")}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {isSi ? "අවම ටික් ප්‍රමාණය:" : "Min Tick Window:"}{" "}
                {match.bot.entry_conditions.min_window_ticks} ticks
              </div>
            </div>
          </div>
        </div>

        {/* Section 2: Exact Settings You Need to Enter */}
        <div className="mt-4 rounded-xl border border-emerald-500/25 bg-emerald-950/10 p-4">
          <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <Sliders className="h-4 w-4" />
            <span>
              {isSi
                ? "Deriv Bot එකේ ඔබ ඇතුළත් කළ යුතු සැකසුම් (Settings to Enter)"
                : "Exact Settings to Enter in Deriv Bot"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 text-xs">
            <div className="rounded-lg border border-slate-800 bg-surface-950/80 p-2.5">
              <div className="text-[10px] uppercase text-slate-400">
                {isSi ? "වෙළඳපොල (Market)" : "Market / Symbol"}
              </div>
              <div className="mt-0.5 font-bold text-cyan-300">
                {match.marketSymbol}
              </div>
              <div className="truncate text-[10px] text-slate-400">
                {isSi ? match.marketNameSi : match.marketName}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-surface-950/80 p-2.5">
              <div className="text-[10px] uppercase text-slate-400">
                {isSi ? "Trade වර්ගය (Contract)" : "Contract Type"}
              </div>
              <div className="mt-0.5 font-bold text-white">
                {match.suggestedSettings.contract_type ??
                  match.bot.contract_types.join(" / ")}
              </div>
              {match.suggestedSettings.signal_direction && (
                <div className="text-[10px] text-emerald-300">
                  {t.signalDirection}: {match.suggestedSettings.signal_direction}
                </div>
              )}
            </div>

            {typeof match.suggestedSettings.prediction_digit === "number" ? (
              <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/20 p-2.5">
                <div className="text-[10px] uppercase text-cyan-300">
                  {isSi ? "ඉලක්ක අංකය (Prediction)" : "Target / Prediction Digit"}
                </div>
                <div className="mt-0.5 text-lg font-extrabold text-cyan-200">
                  {match.suggestedSettings.prediction_digit}
                </div>
              </div>
            ) : match.suggestedSettings.growth_rate ? (
              <div className="rounded-lg border border-indigo-500/30 bg-indigo-950/20 p-2.5">
                <div className="text-[10px] uppercase text-indigo-300">
                  {t.growthRate}
                </div>
                <div className="mt-0.5 text-lg font-extrabold text-indigo-200">
                  {match.suggestedSettings.growth_rate}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-800 bg-surface-950/80 p-2.5">
                <div className="text-[10px] uppercase text-slate-400">
                  {isSi ? "දිශාව / කාලය" : "Direction / Ticks"}
                </div>
                <div className="mt-0.5 font-bold text-white">
                  {match.suggestedSettings.signal_direction ?? "Auto"} ·{" "}
                  {match.suggestedSettings.take_profit_ticks ?? 5}t
                </div>
              </div>
            )}

            <div className="rounded-lg border border-slate-800 bg-surface-950/80 p-2.5">
              <div className="text-[10px] uppercase text-slate-400">
                {isSi ? "ආරම්භක මුදල (Stake)" : "Initial Stake"}
              </div>
              <div className="mt-0.5 font-bold text-emerald-300">
                ${match.suggestedSettings.suggested_stake_usd}
              </div>
              <div className="text-[10px] text-slate-400">
                {match.suggestedSettings.stake_percent_of_balance}{" "}
                {isSi ? "ශේෂයෙන්" : "of balance"}
              </div>
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
            <div className="rounded-lg border border-slate-800 bg-surface-950/80 p-2.5">
              <div className="text-[10px] uppercase text-slate-400">
                {isSi ? "Martingale සහ Recovery" : "Martingale & Recovery"}
              </div>
              <div className="mt-0.5 font-semibold text-amber-200">
                {match.bot.martingale.type} ({match.bot.martingale.risk_tier})
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {match.bot.martingale.multiplier_note}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-surface-950/80 p-2.5">
              <div className="text-[10px] uppercase text-slate-400">
                {isSi ? "Stop Loss සහ අවම ශේෂය" : "Stop Loss & Min Balance"}
              </div>
              <div className="mt-0.5 font-semibold text-rose-300">
                {match.suggestedSettings.stop_loss_rule}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {isSi ? "නිර්දේශිත අවම ශේෂය:" : "Min Recommended Balance:"} $
                {match.bot.martingale.min_recommended_balance_usd}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Price + Bollinger Chart */}
          <div className="rounded-xl border border-slate-800 bg-surface-950/60 p-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              {t.liveTickChart}
            </h3>
            {snapshot ? (
              <PriceBollingerChart snapshot={snapshot} />
            ) : (
              <div className="py-12 text-center text-xs text-slate-500">
                Loading snapshot...
              </div>
            )}
            {snapshot && (
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg bg-surface-900 p-2">
                  <div className="text-slate-400">EMA 9 / 21 / 50</div>
                  <div className="font-semibold text-white">
                    {snapshot.price.emaAlignment}
                  </div>
                </div>
                <div className="rounded-lg bg-surface-900 p-2">
                  <div className="text-slate-400">ADX(14) / RSI(14)</div>
                  <div className="font-semibold text-white">
                    {snapshot.price.adx.toFixed(1)} / {snapshot.price.rsi.toFixed(1)}
                  </div>
                </div>
                <div className="rounded-lg bg-surface-900 p-2">
                  <div className="text-slate-400">Spikes (60t)</div>
                  <div className="font-semibold text-white">
                    {snapshot.price.spikeCount60} ({snapshot.price.bbPosition})
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 0-9 Digit Frequency Chart */}
          <div className="rounded-xl border border-slate-800 bg-surface-950/60 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                {t.digitFrequencyTitle}
              </h3>
              <div className="flex gap-1 rounded-lg bg-surface-900 p-0.5 text-[11px]">
                {(["w30", "w50", "w100"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setWindowKey(k)}
                    className={`rounded-md px-2 py-0.5 font-semibold ${
                      windowKey === k
                        ? "bg-cyan-500 text-slate-950"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {k.slice(1)}t
                  </button>
                ))}
              </div>
            </div>

            {win ? (
              <>
                <div className="flex h-36 items-end justify-between gap-1.5 px-1">
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => {
                    const f = win.freq[d] ?? 0;
                    const heightPct = Math.max(6, (f / maxPct) * 100);
                    const isHot = d === win.hottestDigit;
                    const isCold = d === win.coldestDigit;
                    return (
                      <div
                        key={d}
                        className="flex flex-1 flex-col items-center justify-end gap-1"
                      >
                        <span className="text-[10px] text-slate-400">
                          {(f * 100).toFixed(0)}%
                        </span>
                        <div
                          className={`w-full rounded-t-md transition-all ${
                            isHot
                              ? "bg-rose-500"
                              : isCold
                                ? "bg-emerald-400"
                                : "bg-cyan-500/70"
                          }`}
                          style={{ height: `${heightPct}%` }}
                        />
                        <span className="font-mono text-xs font-bold text-white">
                          {d}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Parity & Streak */}
                <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-lg bg-surface-900 p-2">
                    <div className="text-slate-400">{t.parityStreakTitle}</div>
                    <div className="font-semibold text-white">
                      {(win.evenPct * 100).toFixed(0)}% E /{" "}
                      {(win.oddPct * 100).toFixed(0)}% O (
                      {snapshot?.digits.consecutiveParityStreak.length}x{" "}
                      {snapshot?.digits.consecutiveParityStreak.parity})
                    </div>
                  </div>
                  <div className="rounded-lg bg-surface-900 p-2">
                    <div className="text-slate-400">{t.repeatRateLabel}</div>
                    <div className="font-semibold text-white">
                      {((snapshot?.digits.repeatRate ?? 0) * 100).toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-surface-900 p-2">
                    <div className="text-slate-400">{t.entropyLabel}</div>
                    <div className="font-semibold text-white">
                      {snapshot?.digits.distributionEntropy.toFixed(3)}
                    </div>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </div>

        {/* Bot Entry Condition Checklist */}
        <div className="mt-5 rounded-xl border border-slate-800 bg-surface-950/60 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              {t.entryChecklistTitle}
            </h3>
            {match.bot.xml_verified && (
              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                XML Verified{match.bot.xml_file ? ` · ${match.bot.xml_file}` : ""}
              </span>
            )}
          </div>
          {match.bot.xml_verified && match.bot.xml_params && (
            <div className="mb-3 flex flex-wrap gap-2 text-[11px]">
              {typeof match.bot.xml_params.default_prediction === "number" && (
                <span className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-cyan-200">
                  Prediction: {match.bot.xml_params.default_prediction}
                </span>
              )}
              {typeof match.bot.xml_params.recovery_prediction === "number" && (
                <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-amber-200">
                  Recovery Pred: {match.bot.xml_params.recovery_prediction}
                </span>
              )}
              {match.bot.xml_params.growth_rate && (
                <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-indigo-200">
                  Growth Rate: {match.bot.xml_params.growth_rate}
                </span>
              )}
              {typeof match.bot.xml_params.martingale_multiplier === "number" && (
                <span className="rounded-md border border-slate-700 bg-surface-900 px-2 py-0.5 text-slate-200">
                  Martingale: {match.bot.xml_params.martingale_multiplier}x
                </span>
              )}
              {typeof match.bot.xml_params.martingale_split === "number" && (
                <span className="rounded-md border border-slate-700 bg-surface-900 px-2 py-0.5 text-slate-200">
                  Split: {match.bot.xml_params.martingale_split}x
                </span>
              )}
              {typeof match.bot.xml_params.take_profit_usd === "number" && (
                <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-200">
                  TP: ${match.bot.xml_params.take_profit_usd}
                </span>
              )}
              {typeof match.bot.xml_params.stop_loss_usd === "number" && (
                <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-rose-200">
                  SL: ${match.bot.xml_params.stop_loss_usd}
                </span>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {match.triggers.map((tr) => (
              <div
                key={tr.tag}
                className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-surface-900 px-3 py-2 text-xs"
              >
                {tr.satisfied ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                )}
                <div>
                  <div className="font-semibold text-white">
                    {language === "si" ? tr.labelSi : tr.labelEn}
                  </div>
                  <div className="text-[11px] text-slate-400">{tr.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* One-Click Auto Trader (Only shown when Deriv Token is configured) */}
        {autoTrade?.derivToken?.trim() && (
          <div className="mt-5 rounded-xl border border-amber-500/40 bg-amber-950/20 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
                  <Zap className="h-4 w-4" />
                  <span>
                    {isSi
                      ? "⚡ ක්ෂණික Deriv Trade ක්‍රියාත්මක කරන්න"
                      : "⚡ One-Click Auto Trader (Deriv API)"}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      autoTrade.demoOnly
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-rose-500/20 text-rose-300"
                    }`}
                  >
                    {autoTrade.demoOnly ? "DEMO ONLY" : "LIVE ENABLED"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-300">
                  {match.suggestedSettings.contract_type ?? "CALL"} ·{" "}
                  {match.marketSymbol} · Stake $
                  {Math.min(
                    match.suggestedSettings.suggested_stake_usd,
                    autoTrade.maxStakeUsd
                  ).toFixed(2)}{" "}
                  (Max ${autoTrade.maxStakeUsd.toFixed(2)})
                </p>
              </div>

              <button
                type="button"
                disabled={executingTrade || sessionStatus !== "ACTIVE"}
                onClick={async () => {
                  setExecutingTrade(true);
                  setTradeResult(null);
                  const stakeUsd = Math.min(
                    match.suggestedSettings.suggested_stake_usd,
                    autoTrade.maxStakeUsd
                  );
                  const contractType =
                    match.suggestedSettings.contract_type ?? "CALL";
                  try {
                    if (runtimeMode === "backend" && backendUrl.trim()) {
                      const res = await fetch(`${backendUrl}/api/trade/execute`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          token: autoTrade.derivToken,
                          symbol: match.marketSymbol,
                          contractType,
                          stakeUsd,
                          maxStakeUsd: autoTrade.maxStakeUsd,
                          demoOnly: autoTrade.demoOnly,
                          predictionDigit:
                            match.suggestedSettings.prediction_digit,
                          growthRate: match.suggestedSettings.growth_rate,
                        }),
                      });
                      const data = (await res.json()) as BrowserTradeResult;
                      setTradeResult(data);
                    } else {
                      const res = await executeBrowserDerivTrade({
                        token: autoTrade.derivToken,
                        symbol: match.marketSymbol,
                        contractType,
                        stakeUsd,
                        maxStakeUsd: autoTrade.maxStakeUsd,
                        demoOnly: autoTrade.demoOnly,
                        predictionDigit:
                          match.suggestedSettings.prediction_digit,
                        growthRate: match.suggestedSettings.growth_rate,
                        appId: derivAppId,
                      });
                      setTradeResult(res);
                    }
                  } catch (err) {
                    setTradeResult({
                      ok: false,
                      error:
                        err instanceof Error ? err.message : "Trade failed",
                    });
                  } finally {
                    setExecutingTrade(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
                {executingTrade
                  ? isSi
                    ? "Trade යවමින්..."
                    : "Executing..."
                  : sessionStatus !== "ACTIVE"
                    ? isSi
                      ? "Session නවතා ඇත"
                      : "Paused (Session Limit)"
                    : isSi
                      ? "Trade එක දමන්න"
                      : "Execute Trade"}
              </button>
            </div>

            {tradeResult && (
              <div
                className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
                  tradeResult.ok
                    ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-200"
                    : "border-rose-500/40 bg-rose-950/40 text-rose-200"
                }`}
              >
                {tradeResult.ok
                  ? `✅ Contract #${tradeResult.contractId} opened (${tradeResult.isVirtual ? "Demo" : "Live"}) · Cost: $${tradeResult.buyPrice} · Payout: $${tradeResult.payout} · ${tradeResult.longcode ?? ""}`
                  : `❌ ${tradeResult.error}`}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

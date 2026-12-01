"use client";

import React, { useState } from "react";
import { Plus, Star, X } from "lucide-react";
import type {
  BotCategory,
  BotDefinition,
  RiskTier,
} from "@profithub/shared";
import type { Translations } from "@/lib/i18n";

interface BotManagerProps {
  t: Translations;
  open: boolean;
  bots: BotDefinition[];
  onClose: () => void;
  onToggleBot: (
    id: string,
    updates: { enabled?: boolean; favorite?: boolean }
  ) => void;
  onAddBot: (bot: Omit<BotDefinition, "id" | "custom">) => void;
}

export function BotManager({
  t,
  open,
  bots,
  onClose,
  onToggleBot,
  onAddBot,
}: BotManagerProps) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<BotCategory>("OVER_UNDER");
  const [marketsInput, setMarketsInput] = useState("R_10,R_50,R_100");
  const [summary, setSummary] = useState("");
  const [riskTier, setRiskTier] = useState<RiskTier>("MEDIUM");
  const [minBal, setMinBal] = useState(50);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const targetMarkets = marketsInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    onAddBot({
      catalog_number: `#${bots.length + 1}`,
      name: name.trim(),
      category,
      contract_types:
        category === "OVER_UNDER"
          ? ["DIGITOVER", "DIGITUNDER"]
          : category === "EVEN_ODD"
            ? ["DIGITEVEN", "DIGITODD"]
            : category === "MATCHES_DIFFERS"
              ? ["DIGITDIFF"]
              : category === "ACCUMULATOR"
                ? ["ACCU"]
                : ["CALL", "PUT"],
      analysis_type:
        category === "ACCUMULATOR" || category === "RISE_FALL" || category === "HIGHER_LOWER"
          ? "PRICE_ACTION"
          : "LAST_DIGIT",
      target_markets: targetMarkets.length > 0 ? targetMarkets : ["R_100"],
      target_market_label: targetMarkets.join(", "),
      entry_conditions: {
        summary: summary.trim() || "Custom user-defined ProfitHub bot.",
        triggers:
          category === "OVER_UNDER"
            ? ["LOW_DIGIT_DROUGHT", "FAVORABLE_BARRIER_DENSITY"]
            : category === "EVEN_ODD"
              ? ["PARITY_IMBALANCE_GT_58PCT"]
              : category === "MATCHES_DIFFERS"
                ? ["COLD_DIGIT_UNDER_6PCT"]
                : category === "ACCUMULATOR"
                  ? ["PRICE_INSIDE_BOLLINGER_CHANNEL", "ZERO_SPIKES_LAST_60_TICKS"]
                  : ["MULTI_EMA_ALIGNED", "ADX_GT_25"],
        ideal_regime: "CUSTOM_OPTIMAL",
        avoid_regime: "CHOPPY_SPIKES",
        min_window_ticks: 50,
      },
      martingale: {
        type: riskTier === "LOW" ? "NONE" : "STANDARD_2X",
        multiplier_note: "Custom bot recovery configuration",
        risk_tier: riskTier,
        min_recommended_balance_usd: minBal,
        warning: null,
      },
      compatible_risk_modes:
        riskTier === "LOW" || riskTier === "LOW_MEDIUM"
          ? ["SAFE", "BALANCED", "AGGRESSIVE"]
          : riskTier === "HIGH" || riskTier === "EXTREME"
            ? ["AGGRESSIVE"]
            : ["BALANCED", "AGGRESSIVE"],
    });

    setName("");
    setSummary("");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-700 bg-surface-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <h2 className="text-lg font-bold text-white">{t.botManagerTitle}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-surface-800 p-2 text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Add Custom Bot Form */}
        <form
          onSubmit={handleSubmit}
          className="mt-4 rounded-xl border border-slate-800 bg-surface-950/70 p-4"
        >
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-cyan-300">
            {t.addCustomBotTitle}
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.botNameInput}
              className="rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as BotCategory)}
              className="rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
            >
              <option value="ACCUMULATOR">Accumulators</option>
              <option value="RISE_FALL">Rise / Fall</option>
              <option value="HIGHER_LOWER">Higher / Lower</option>
              <option value="OVER_UNDER">Over / Under</option>
              <option value="EVEN_ODD">Even / Odd</option>
              <option value="MATCHES_DIFFERS">Matches / Differs</option>
              <option value="MIXED_ADAPTIVE">Mixed / Adaptive</option>
            </select>
            <input
              type="text"
              value={marketsInput}
              onChange={(e) => setMarketsInput(e.target.value)}
              placeholder={t.targetMarketsInput}
              className="rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
            />
            <div className="flex gap-2">
              <select
                value={riskTier}
                onChange={(e) => setRiskTier(e.target.value as RiskTier)}
                className="flex-1 rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-xs text-white"
              >
                <option value="LOW">LOW</option>
                <option value="LOW_MEDIUM">LOW_MEDIUM</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
              </select>
              <input
                type="number"
                min={10}
                value={minBal}
                onChange={(e) => setMinBal(Number(e.target.value))}
                placeholder={t.minBalanceInput}
                className="w-28 rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-xs text-white"
              />
            </div>
            <input
              type="text"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={t.summaryInput}
              className="sm:col-span-2 rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.addBotButton}
          </button>
        </form>

        {/* Bot Toggle List */}
        <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {bots.map((b) => (
            <div
              key={b.id}
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-surface-950/50 px-3 py-2 text-xs"
            >
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={b.enabled !== false}
                  onChange={(e) =>
                    onToggleBot(b.id, { enabled: e.target.checked })
                  }
                  className="rounded border-slate-600 bg-surface-900 text-emerald-500"
                />
                <div>
                  <div className="font-semibold text-white">
                    {b.catalog_number} {b.name}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {b.category} · {b.martingale.risk_tier}
                  </div>
                </div>
              </label>

              <button
                type="button"
                onClick={() => onToggleBot(b.id, { favorite: !b.favorite })}
                className={`rounded p-1 ${
                  b.favorite ? "text-amber-400" : "text-slate-600 hover:text-slate-300"
                }`}
              >
                <Star className="h-4 w-4 fill-current" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

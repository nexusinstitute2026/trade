"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, Eye, Search } from "lucide-react";
import type {
  CrashPumpPrediction,
  LanguageCode,
  ScoredBotMatch,
} from "@profithub/shared";
import type { Translations } from "@/lib/i18n";

interface BotLeaderboardProps {
  t: Translations;
  language: LanguageCode;
  items: ScoredBotMatch[];
  crashPumpAlerts?: CrashPumpPrediction[];
  onInspect: (match: ScoredBotMatch) => void;
}

export function BotLeaderboard({
  t,
  language,
  items,
  crashPumpAlerts = [],
  onInspect,
}: BotLeaderboardProps) {
  const isSi = language === "si";
  const [search, setSearch] = useState("");
  const [showFiltered, setShowFiltered] = useState(false);
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "READY" | "BUILDING" | "AVOID"
  >("ALL");
  const [xmlOnly, setXmlOnly] = useState(false);

  const crashMap = useMemo(
    () => new Map(crashPumpAlerts.map((a) => [a.symbol, a])),
    [crashPumpAlerts]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((m) => {
      if (!showFiltered && m.filteredOut) return false;
      if (statusFilter !== "ALL" && m.status !== statusFilter) return false;
      if (xmlOnly && !m.bot.xml_verified) return false;
      if (!q) return true;
      return (
        m.bot.name.toLowerCase().includes(q) ||
        m.bot.catalog_number.toLowerCase().includes(q) ||
        m.marketName.toLowerCase().includes(q) ||
        m.marketNameSi.toLowerCase().includes(q) ||
        m.marketSymbol.toLowerCase().includes(q) ||
        m.bot.category.toLowerCase().includes(q)
      );
    });
  }, [items, search, showFiltered, statusFilter, xmlOnly]);

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#0b101b] p-5">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-white">
            {t.leaderboardHeading}
          </h2>
          <p className="text-xs text-slate-400 tabular-nums">
            {visible.length} / {items.length}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#070a12] p-1 text-[11px]">
            {(["ALL", "READY", "BUILDING", "AVOID"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  statusFilter === st
                    ? "bg-white/[0.08] text-cyan-300"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {st === "ALL" ? (isSi ? "සියල්ල" : "All") : t.statuses[st]}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={xmlOnly}
              onChange={(e) => setXmlOnly(e.target.checked)}
              className="rounded border-white/15 bg-[#070a12] text-emerald-500"
            />
            XML Only
          </label>

          <label className="flex items-center gap-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={showFiltered}
              onChange={(e) => setShowFiltered(e.target.checked)}
              className="rounded border-white/15 bg-[#070a12] text-emerald-500"
            />
            {t.showFilteredBots}
          </label>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.searchBotsPlaceholder}
              className="w-56 rounded-lg border border-white/[0.08] bg-[#070a12] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
            />
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[780px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-slate-500">
              <th className="py-2.5 pr-3">{t.colRank}</th>
              <th className="py-2.5 pr-3">{t.colBotName}</th>
              <th className="py-2.5 pr-3">{t.colCategory}</th>
              <th className="py-2.5 pr-3">{t.colBestMarket}</th>
              <th className="py-2.5 pr-3">{t.colScore}</th>
              <th className="py-2.5 pr-3">{t.colStatus}</th>
              <th className="py-2.5 pr-3">{t.colMartingale}</th>
              <th className="py-2.5 text-right">{t.colAction}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {visible.map((m, idx) => (
              <tr
                key={`${m.bot.id}-${m.marketSymbol}`}
                onClick={() => onInspect(m)}
                className={`cursor-pointer transition hover:bg-white/[0.03] ${
                  m.filteredOut ? "opacity-55" : ""
                }`}
              >
                <td className="py-2.5 pr-3 font-mono text-slate-400 tabular-nums">
                  {idx + 1}
                </td>
                <td className="py-2.5 pr-3">
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-white">
                    <span className="text-cyan-400">
                      {m.bot.catalog_number}
                    </span>
                    <span>{m.bot.name.replace(/^ProfitHub:\s*/i, "")}</span>
                    {m.bot.xml_verified && (
                      <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-300">
                        XML
                      </span>
                    )}
                  </div>
                  {m.highDrawdownWarning && (
                    <div className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-rose-400">
                      <AlertTriangle className="h-3 w-3" />
                      HIGH DRAWDOWN
                    </div>
                  )}
                </td>
                <td className="py-2.5 pr-3 text-slate-300">
                  {t.categories[m.bot.category]}
                </td>
                <td className="py-2.5 pr-3">
                  <div className="font-medium text-cyan-200">
                    {language === "si" ? m.marketNameSi : m.marketName}
                  </div>
                  <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                    <span>{m.marketSymbol}</span>
                    {(() => {
                      const cp = crashMap.get(m.marketSymbol);
                      if (!cp || cp.warningLevel === "SAFE") return null;
                      return cp.warningLevel === "CRITICAL_DUMP_RISK" ? (
                        <span className="rounded bg-rose-500/20 px-1 text-[9px] font-bold text-rose-300">
                          DUMP {cp.probabilityDrop}%
                        </span>
                      ) : cp.warningLevel === "HIGH_PUMP_CHANCE" ? (
                        <span className="rounded bg-emerald-500/20 px-1 text-[9px] font-bold text-emerald-300">
                          PUMP {cp.probabilityPump}%
                        </span>
                      ) : null;
                    })()}
                  </div>
                </td>
                <td className="py-2.5 pr-3">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full ${
                          m.finalScore >= 75
                            ? "bg-emerald-500"
                            : m.finalScore >= 52
                              ? "bg-amber-500"
                              : "bg-rose-500"
                        }`}
                        style={{ width: `${m.finalScore}%` }}
                      />
                    </div>
                    <span className="font-semibold text-white tabular-nums">{m.finalScore}</span>
                  </div>
                </td>
                <td className="py-2.5 pr-3">
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                      m.status === "READY"
                        ? "bg-emerald-500/10 text-emerald-300 border border-emerald-500/20"
                        : m.status === "BUILDING"
                          ? "bg-amber-500/10 text-amber-300 border border-amber-500/20"
                          : "bg-rose-500/10 text-rose-300 border border-rose-500/20"
                    }`}
                  >
                    {t.statuses[m.status]}
                  </span>
                </td>
                <td className="py-2.5 pr-3">
                  <span className="rounded border border-white/[0.06] bg-[#070a12] px-2 py-0.5 text-[10px] text-slate-300">
                    {m.bot.martingale.type} · {m.bot.martingale.risk_tier}
                  </span>
                </td>
                <td className="py-2.5 text-right">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onInspect(m);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1 text-[11px] font-medium text-cyan-300 transition hover:border-cyan-500/40"
                  >
                    <Eye className="h-3 w-3" />
                    {t.inspectBtn}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

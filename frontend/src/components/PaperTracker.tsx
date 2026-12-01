"use client";

import React from "react";
import { Database, FlaskConical } from "lucide-react";
import type { BotPerformanceSummary, PaperTrade } from "@profithub/shared";
import type { Translations } from "@/lib/i18n";

interface PaperTrackerProps {
  t: Translations;
  storageMode: "firebase" | "local_json" | "browser_memory";
  summaries: BotPerformanceSummary[];
  recentTrades: PaperTrade[];
}

export function PaperTracker({
  t,
  storageMode,
  summaries,
  recentTrades,
}: PaperTrackerProps) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-surface-900 p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-white">
            <FlaskConical className="h-5 w-5 text-cyan-400" />
            {t.paperTrackerHeading}
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">{t.paperDisclaimer}</p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-200">
          <Database className="h-3.5 w-3.5" />
          {t.storageLabel}:{" "}
          {storageMode === "firebase"
            ? "Firebase Firestore"
            : storageMode === "local_json"
              ? "Local JSON"
              : "Browser Memory"}
        </span>
      </div>

      {summaries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-surface-950/40 px-4 py-8 text-center text-xs text-slate-400">
          {t.noPaperTradesYet}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3">{t.colBotName}</th>
                  <th className="py-2 pr-3">{t.colTrades}</th>
                  <th className="py-2 pr-3">{t.colWinRate}</th>
                  <th className="py-2 pr-3">{t.colMaxConsecLoss}</th>
                  <th className="py-2 pr-3">{t.colMaxDrawdown}</th>
                  <th className="py-2 pr-3">{t.colNetPnl}</th>
                  <th className="py-2 text-right">{t.colAvgConf}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {summaries.map((s) => (
                  <tr key={s.bot_id}>
                    <td className="py-2 pr-3 font-semibold text-white">
                      {s.bot_name}
                    </td>
                    <td className="py-2 pr-3 text-slate-300">
                      {s.total_trades} ({s.wins}W / {s.losses}L
                      {s.pending > 0 ? ` / ${s.pending}P` : ""})
                    </td>
                    <td className="py-2 pr-3 font-bold text-emerald-300">
                      {s.win_rate_pct}%
                    </td>
                    <td className="py-2 pr-3 text-slate-300">
                      {s.max_consecutive_losses}
                    </td>
                    <td className="py-2 pr-3 text-rose-300">
                      -${s.max_drawdown_usd}
                    </td>
                    <td
                      className={`py-2 pr-3 font-semibold ${
                        s.net_pnl_usd >= 0 ? "text-emerald-300" : "text-rose-400"
                      }`}
                    >
                      {s.net_pnl_usd >= 0 ? `+$${s.net_pnl_usd}` : `-$${Math.abs(s.net_pnl_usd)}`}
                    </td>
                    <td className="py-2 text-right text-cyan-300">
                      {s.avg_confidence}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {recentTrades.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                {t.recentPaperTrades}
              </h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {recentTrades.slice(0, 12).map((pt) => (
                  <div
                    key={pt.id}
                    className="rounded-xl border border-slate-800 bg-surface-950/70 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="truncate font-semibold text-white">
                        {pt.bot_name}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          pt.status === "WIN"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : pt.status === "LOSS"
                              ? "bg-rose-500/20 text-rose-300"
                              : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {pt.status}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                      <span>
                        {pt.market_symbol} · {pt.contract_type}
                        {typeof pt.prediction_digit === "number"
                          ? ` (${pt.prediction_digit})`
                          : ""}
                      </span>
                      <span>
                        {pt.confidence}% ·{" "}
                        {pt.pnl_usd >= 0
                          ? `+$${pt.pnl_usd}`
                          : `-$${Math.abs(pt.pnl_usd)}`}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

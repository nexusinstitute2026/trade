"use client";

import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  Copy,
  Download,
  FileBarChart2,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  Trophy,
  X,
} from "lucide-react";
import type { OverUnderBotId, OverUnderContractName } from "@profithub/shared";

export interface OverUnderTxReportItem {
  id: string;
  time: string;
  timestamp?: number;
  symbol: string;
  marketName: string;
  botId: OverUnderBotId;
  contractType?: "DIGITOVER" | "DIGITUNDER";
  barrier?: number;
  contractName?: OverUnderContractName;
  durationTicks?: number;
  ruleId?: string;
  ruleText?: string;
  stakeUsd: number;
  contractId?: number;
  buyPrice?: number;
  payout?: number;
  profit?: number;
  entrySpot?: number;
  exitSpot?: number;
  entryDigit?: number;
  exitDigit?: number;
  pipSize?: number;
  pattern?: "AAB" | "BAA" | "MANUAL" | "DIRECT" | "CUSTOM_RULE";
  triple?: string;
  barrierPct30AtEntry?: number;
  wins10mAtEntry?: number;
  reason?: string;
  cycleId?: number;
  status: "BUYING" | "OPEN" | "WIN" | "LOSS" | "ERROR";
  error?: string;
}

interface OverUnderReportModalProps {
  open: boolean;
  onClose: () => void;
  records: OverUnderTxReportItem[];
  onClearReport: () => void;
  isSi: boolean;
}

interface GroupStats {
  key: string;
  label: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netProfit: number;
  totalStake: number;
}

function csvEscape(v: unknown): string {
  const s = String(v ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function formatSpot(val: number | undefined, pipSize: number | undefined): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  if (typeof pipSize === "number" && pipSize >= 0 && pipSize <= 8) {
    return val.toFixed(pipSize);
  }
  return String(val);
}

export function OverUnderReportModal({
  open,
  onClose,
  records,
  onClearReport,
  isSi,
}: OverUnderReportModalProps) {
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "WIN" | "LOSS" | "OPEN" | "ERROR"
  >("ALL");
  const [botFilter, setBotFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [marketSort, setMarketSort] = useState<"WINS" | "LOSSES" | "PNL">("WINS");
  const [copied, setCopied] = useState(false);

  const settled = useMemo(
    () => records.filter((r) => r.status === "WIN" || r.status === "LOSS"),
    [records]
  );

  const summary = useMemo(() => {
    const wins = settled.filter((r) => r.status === "WIN");
    const losses = settled.filter((r) => r.status === "LOSS");
    const openCount = records.filter(
      (r) => r.status === "OPEN" || r.status === "BUYING"
    ).length;
    const errorCount = records.filter((r) => r.status === "ERROR").length;

    const totalStake = settled.reduce((s, r) => s + (r.buyPrice ?? r.stakeUsd), 0);
    const totalPayout = wins.reduce((s, r) => s + (r.payout ?? 0), 0);
    const netProfit = settled.reduce((s, r) => s + (r.profit ?? 0), 0);
    const grossWin = wins.reduce((s, r) => s + Math.max(0, r.profit ?? 0), 0);
    const grossLoss = losses.reduce(
      (s, r) => s + Math.abs(Math.min(0, r.profit ?? -(r.buyPrice ?? r.stakeUsd))),
      0
    );
    const profitFactor =
      grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;

    let bestTrade = 0;
    let worstTrade = 0;
    for (const r of settled) {
      const p = r.profit ?? 0;
      if (p > bestTrade) bestTrade = p;
      if (p < worstTrade) worstTrade = p;
    }

    // Current streak (records are newest-first)
    let streakType: "WIN" | "LOSS" | "NONE" = "NONE";
    let streakCount = 0;
    for (const r of settled) {
      if (streakType === "NONE") {
        streakType = r.status === "WIN" ? "WIN" : "LOSS";
        streakCount = 1;
      } else if (
        (streakType === "WIN" && r.status === "WIN") ||
        (streakType === "LOSS" && r.status === "LOSS")
      ) {
        streakCount++;
      } else {
        break;
      }
    }

    const winRatePct =
      settled.length > 0 ? (wins.length / settled.length) * 100 : 0;

    return {
      totalRecords: records.length,
      settledCount: settled.length,
      wins: wins.length,
      losses: losses.length,
      openCount,
      errorCount,
      totalStake,
      totalPayout,
      netProfit,
      grossWin,
      grossLoss,
      profitFactor,
      winRatePct,
      bestTrade,
      worstTrade,
      streakType,
      streakCount,
    };
  }, [records, settled]);

  const byMarket = useMemo(() => {
    const map = new Map<string, GroupStats>();
    for (const r of settled) {
      const cur = map.get(r.symbol) ?? {
        key: r.symbol,
        label: r.marketName || r.symbol,
        trades: 0,
        wins: 0,
        losses: 0,
        winRatePct: 0,
        netProfit: 0,
        totalStake: 0,
      };
      cur.trades++;
      if (r.status === "WIN") cur.wins++;
      else cur.losses++;
      cur.netProfit += r.profit ?? 0;
      cur.totalStake += r.buyPrice ?? r.stakeUsd;
      map.set(r.symbol, cur);
    }
    const list = Array.from(map.values()).map((g) => ({
      ...g,
      winRatePct: g.trades > 0 ? (g.wins / g.trades) * 100 : 0,
      netProfit: Number(g.netProfit.toFixed(2)),
    }));
    return list.sort((a, b) => {
      if (marketSort === "LOSSES") {
        if (b.losses !== a.losses) return b.losses - a.losses;
        return a.netProfit - b.netProfit;
      }
      if (marketSort === "PNL") {
        return b.netProfit - a.netProfit;
      }
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.netProfit - a.netProfit;
    });
  }, [settled, marketSort]);

  const topWinnerMarket = useMemo(() => {
    if (byMarket.length === 0) return null;
    return [...byMarket].sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.netProfit - a.netProfit;
    })[0];
  }, [byMarket]);

  const topLoserMarket = useMemo(() => {
    const withLosses = byMarket.filter((m) => m.losses > 0);
    if (withLosses.length === 0) return null;
    return [...withLosses].sort((a, b) => {
      if (b.losses !== a.losses) return b.losses - a.losses;
      return a.netProfit - b.netProfit;
    })[0];
  }, [byMarket]);

  const byBot = useMemo(() => {
    const map = new Map<string, GroupStats>();
    for (const r of settled) {
      const key = r.contractName ?? r.botId;
      const defaultLabel =
        r.contractName
          ? `${r.contractName} (${r.contractType ?? (r.contractName.startsWith("Over") ? "DIGITOVER" : "DIGITUNDER")})`
          : key === "OVER_0"
            ? "OVER 0 (DIGITOVER)"
            : "UNDER 9 (DIGITUNDER)";
      const cur = map.get(key) ?? {
        key,
        label: defaultLabel,
        trades: 0,
        wins: 0,
        losses: 0,
        winRatePct: 0,
        netProfit: 0,
        totalStake: 0,
      };
      cur.trades++;
      if (r.status === "WIN") cur.wins++;
      else cur.losses++;
      cur.netProfit += r.profit ?? 0;
      cur.totalStake += r.buyPrice ?? r.stakeUsd;
      map.set(key, cur);
    }
    return Array.from(map.values()).map((g) => ({
      ...g,
      winRatePct: g.trades > 0 ? (g.wins / g.trades) * 100 : 0,
      netProfit: Number(g.netProfit.toFixed(2)),
    }));
  }, [settled]);

  const byPattern = useMemo(() => {
    const map = new Map<string, GroupStats>();
    for (const r of settled) {
      const key = r.pattern ?? "UNKNOWN";
      const cur = map.get(key) ?? {
        key,
        label:
          key === "AAB"
            ? "AAB (e.g. 221 / 889)"
            : key === "BAA"
              ? "BAA (e.g. 122 / 988)"
              : key === "CUSTOM_RULE"
                ? "Custom AI Rule"
                : key === "DIRECT"
                  ? "Direct (No XML Wait)"
                  : key === "MANUAL"
                    ? "Manual Trade"
                    : "Unknown / Legacy",
        trades: 0,
        wins: 0,
        losses: 0,
        winRatePct: 0,
        netProfit: 0,
        totalStake: 0,
      };
      cur.trades++;
      if (r.status === "WIN") cur.wins++;
      else cur.losses++;
      cur.netProfit += r.profit ?? 0;
      cur.totalStake += r.buyPrice ?? r.stakeUsd;
      map.set(key, cur);
    }
    return Array.from(map.values())
      .map((g) => ({
        ...g,
        winRatePct: g.trades > 0 ? (g.wins / g.trades) * 100 : 0,
        netProfit: Number(g.netProfit.toFixed(2)),
      }))
      .sort((a, b) => b.trades - a.trades);
  }, [settled]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter === "OPEN") {
        if (r.status !== "OPEN" && r.status !== "BUYING") return false;
      } else if (statusFilter !== "ALL" && r.status !== statusFilter) {
        return false;
      }
      if (botFilter !== "ALL") {
        const itemContractKey = r.contractName ?? r.botId;
        if (itemContractKey !== botFilter && r.botId !== botFilter) return false;
      }
      if (
        q &&
        !r.symbol.toLowerCase().includes(q) &&
        !r.marketName.toLowerCase().includes(q) &&
        !(r.contractName ?? "").toLowerCase().includes(q) &&
        !(r.ruleText ?? "").toLowerCase().includes(q) &&
        !(r.reason ?? "").toLowerCase().includes(q) &&
        !(r.triple ?? "").includes(q) &&
        !String(r.contractId ?? "").includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [records, statusFilter, botFilter, search]);

  if (!open) return null;

  const handleExportCsv = () => {
    const headers = [
      "Time",
      "Symbol",
      "Market",
      "Bot / Contract",
      "Contract Type",
      "Barrier",
      "Duration Ticks",
      "Rule ID",
      "Rule Text",
      "Status",
      "Contract ID",
      "Pattern",
      "Triple",
      "Entry Reason",
      "30t Barrier %",
      "10m Wins",
      "Entry Spot",
      "Entry Digit",
      "Exit Spot",
      "Exit Digit",
      "Stake USD",
      "Payout USD",
      "Profit USD",
      "Error",
    ];
    const lines = [headers.join(",")];
    for (const r of filteredRecords) {
      lines.push(
        [
          r.time,
          r.symbol,
          r.marketName,
          r.contractName ?? r.botId,
          r.contractType ?? (r.botId === "OVER_0" ? "DIGITOVER" : "DIGITUNDER"),
          r.barrier ?? (r.botId === "OVER_0" ? 0 : 9),
          r.durationTicks ?? 5,
          r.ruleId ?? "",
          r.ruleText ?? "",
          r.status,
          r.contractId ?? "",
          r.pattern ?? "",
          r.triple ?? "",
          r.reason ?? "",
          typeof r.barrierPct30AtEntry === "number"
            ? r.barrierPct30AtEntry.toFixed(1)
            : "",
          r.wins10mAtEntry ?? "",
          formatSpot(r.entrySpot, r.pipSize),
          r.entryDigit ?? "",
          formatSpot(r.exitSpot, r.pipSize),
          r.exitDigit ?? "",
          (r.buyPrice ?? r.stakeUsd).toFixed(2),
          typeof r.payout === "number" ? r.payout.toFixed(2) : "",
          typeof r.profit === "number" ? r.profit.toFixed(2) : "",
          r.error ?? "",
        ]
          .map(csvEscape)
          .join(",")
      );
    }
    const blob = new Blob(["\uFEFF" + lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `over-under-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopySummary = async () => {
    const lines = [
      `📊 ProfitHub Over 0 / Under 9 — Full Trade Report`,
      `Settled: ${summary.settledCount} (${summary.wins}W / ${summary.losses}L) · Win Rate: ${summary.winRatePct.toFixed(1)}%`,
      `Net P&L: ${summary.netProfit >= 0 ? "+" : ""}$${summary.netProfit.toFixed(2)} · Stake: $${summary.totalStake.toFixed(2)} · PF: ${summary.profitFactor === Infinity ? "∞" : summary.profitFactor.toFixed(2)}`,
      topWinnerMarket
        ? `🏆 Top Winning Market: ${topWinnerMarket.key} (${topWinnerMarket.wins}W/${topWinnerMarket.losses}L, ${topWinnerMarket.netProfit >= 0 ? "+" : ""}$${topWinnerMarket.netProfit.toFixed(2)})`
        : null,
      topLoserMarket
        ? `⚠️ Top Losing Market: ${topLoserMarket.key} (${topLoserMarket.wins}W/${topLoserMarket.losses}L, ${topLoserMarket.netProfit >= 0 ? "+" : ""}$${topLoserMarket.netProfit.toFixed(2)})`
        : null,
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#090d16] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0b101b] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/15 text-cyan-300">
              <FileBarChart2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                {isSi
                  ? "සම්පූර්ණ Trade Report (Over 0 / Under 9)"
                  : "Full Over 0 / Under 9 Trade Report"}
              </h2>
              <p className="text-[11px] text-slate-400">
                {isSi
                  ? "Entry pattern, Enter/Exit spot & digit, සහ වැඩිපුරම Win/Loss වුණු markets සියල්ල මෙතනින්."
                  : "Complete trade history with XML pattern reason, entry/exit spot & digit, market & pattern analytics."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#070a12] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-cyan-500/40"
            >
              {copied ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span>{copied ? "Copied" : isSi ? "Summary Copy" : "Copy Summary"}</span>
            </button>

            <button
              type="button"
              disabled={filteredRecords.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              disabled={records.length === 0}
              onClick={() => {
                if (
                  window.confirm(
                    isSi
                      ? "සම්පූර්ණ trade report history එක මකන්නද?"
                      : "Clear all saved trade report records?"
                  )
                ) {
                  onClearReport();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/[0.1] bg-[#070a12] p-1.5 text-slate-400 transition hover:text-white"
              aria-label="Close report"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 lg:p-5 space-y-4">
          {/* KPI Summary Row */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-white/[0.07] bg-[#0b101b] p-3">
              <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                Settled (W / L)
              </div>
              <div className="mt-1 font-mono text-base font-bold text-white tabular-nums">
                {summary.wins}W / {summary.losses}L
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                Open: {summary.openCount} · Err: {summary.errorCount}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0b101b] p-3">
              <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                Win Rate
              </div>
              <div
                className={`mt-1 font-mono text-base font-bold tabular-nums ${
                  summary.winRatePct >= 90
                    ? "text-emerald-400"
                    : summary.winRatePct >= 75
                      ? "text-amber-300"
                      : "text-rose-400"
                }`}
              >
                {summary.winRatePct.toFixed(1)}%
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                Baseline: 90.0%
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0b101b] p-3">
              <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                Net P&amp;L
              </div>
              <div
                className={`mt-1 font-mono text-base font-bold tabular-nums ${
                  summary.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {summary.netProfit >= 0 ? "+" : ""}${summary.netProfit.toFixed(2)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                Stake: ${summary.totalStake.toFixed(2)}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0b101b] p-3">
              <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                Profit Factor
              </div>
              <div className="mt-1 font-mono text-base font-bold text-cyan-300 tabular-nums">
                {summary.profitFactor === Infinity
                  ? "∞"
                  : summary.profitFactor.toFixed(2)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                +${summary.grossWin.toFixed(2)} / -${summary.grossLoss.toFixed(2)}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0b101b] p-3">
              <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                Best / Worst
              </div>
              <div className="mt-1 font-mono text-xs font-bold tabular-nums">
                <span className="text-emerald-400">
                  +${summary.bestTrade.toFixed(2)}
                </span>{" "}
                <span className="text-slate-600">/</span>{" "}
                <span className="text-rose-400">
                  ${summary.worstTrade.toFixed(2)}
                </span>
              </div>
              <div className="mt-1 text-[10px] text-slate-500 tabular-nums">
                Payout: ${summary.totalPayout.toFixed(2)}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0b101b] p-3">
              <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                Current Streak
              </div>
              <div
                className={`mt-1 font-mono text-base font-bold tabular-nums ${
                  summary.streakType === "WIN"
                    ? "text-emerald-400"
                    : summary.streakType === "LOSS"
                      ? "text-rose-400"
                      : "text-slate-400"
                }`}
              >
                {summary.streakType === "NONE"
                  ? "—"
                  : `${summary.streakCount} ${summary.streakType}`}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                Total: {summary.totalRecords}
              </div>
            </div>
          </div>

          {/* Highlight Cards: Most Winning & Most Losing Market */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-950/15 px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <Trophy className="h-5 w-5 shrink-0 text-emerald-400" />
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                    {isSi
                      ? "වැඩිපුරම WIN ආපු Market"
                      : "Most Winning Market"}
                  </div>
                  <div className="truncate text-sm font-bold text-white">
                    {topWinnerMarket
                      ? `${topWinnerMarket.key} · ${topWinnerMarket.label}`
                      : "—"}
                  </div>
                </div>
              </div>
              {topWinnerMarket && (
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-xs font-bold text-emerald-300">
                    {topWinnerMarket.wins}W / {topWinnerMarket.losses}L (
                    {topWinnerMarket.winRatePct.toFixed(0)}%)
                  </div>
                  <div
                    className={`text-[11px] font-semibold ${
                      topWinnerMarket.netProfit >= 0
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }`}
                  >
                    {topWinnerMarket.netProfit >= 0 ? "+" : ""}$
                    {topWinnerMarket.netProfit.toFixed(2)}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/25 bg-rose-950/15 px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <TrendingDown className="h-5 w-5 shrink-0 text-rose-400" />
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                    {isSi
                      ? "වැඩිපුරම LOSS ආපු Market"
                      : "Most Losing Market"}
                  </div>
                  <div className="truncate text-sm font-bold text-white">
                    {topLoserMarket
                      ? `${topLoserMarket.key} · ${topLoserMarket.label}`
                      : isSi
                        ? "Losses නැත 🎉"
                        : "No losses yet"}
                  </div>
                </div>
              </div>
              {topLoserMarket && (
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-xs font-bold text-rose-300">
                    {topLoserMarket.wins}W / {topLoserMarket.losses}L (
                    {topLoserMarket.winRatePct.toFixed(0)}%)
                  </div>
                  <div className="text-[11px] font-semibold text-rose-400">
                    {topLoserMarket.netProfit >= 0 ? "+" : ""}$
                    {topLoserMarket.netProfit.toFixed(2)}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Analytics Breakdown: By Market + By Bot / By Pattern */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            <div className="lg:col-span-7 rounded-xl border border-white/[0.07] bg-[#0b101b] p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                  <TrendingUp className="h-3.5 w-3.5 text-cyan-400" />
                  <span>
                    {isSi ? "Market අනුව ප්‍රතිඵල" : "Performance by Market"}
                  </span>
                </span>
                <div className="flex items-center gap-1 rounded-md border border-white/[0.07] bg-[#070a12] p-0.5 text-[10px]">
                  {(
                    [
                      { id: "WINS", label: "Most Wins" },
                      { id: "LOSSES", label: "Most Losses" },
                      { id: "PNL", label: "Net P&L" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMarketSort(opt.id)}
                      className={`rounded px-2 py-0.5 font-medium transition ${
                        marketSort === opt.id
                          ? "bg-cyan-500/20 text-cyan-300"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              {byMarket.length === 0 ? (
                <div className="py-5 text-center text-[11px] text-slate-500">
                  {isSi
                    ? "තවම settle වූ trades නැත."
                    : "No settled trades yet."}
                </div>
              ) : (
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full text-left text-[11px] tabular-nums">
                    <thead className="sticky top-0 bg-[#0b101b] text-[10px] uppercase text-slate-500">
                      <tr>
                        <th className="py-1.5 pr-2">Market</th>
                        <th className="py-1.5 px-2 text-right">W / L</th>
                        <th className="py-1.5 px-2 text-right">Win %</th>
                        <th className="py-1.5 pl-2 text-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04]">
                      {byMarket.map((m) => (
                        <tr key={m.key} className="hover:bg-white/[0.02]">
                          <td className="py-1.5 pr-2 font-mono font-semibold text-white">
                            {m.key}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono">
                            <span className="text-emerald-400">{m.wins}W</span>{" "}
                            <span className="text-rose-400">{m.losses}L</span>
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono text-slate-300">
                            {m.winRatePct.toFixed(1)}%
                          </td>
                          <td
                            className={`py-1.5 pl-2 text-right font-mono font-semibold ${
                              m.netProfit >= 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                            }`}
                          >
                            {m.netProfit >= 0 ? "+" : ""}$
                            {m.netProfit.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 space-y-3">
              <div className="rounded-xl border border-white/[0.07] bg-[#0b101b] p-3">
                <div className="mb-2 text-[11px] font-semibold text-slate-200">
                  {isSi ? "Bot / Contract අනුව" : "By Bot / Contract"}
                </div>
                {byBot.length === 0 ? (
                  <div className="py-2 text-[11px] text-slate-500">—</div>
                ) : (
                  <div className="space-y-1.5">
                    {byBot.map((b) => {
                      const isOver =
                        b.key === "OVER_0" || b.key.startsWith("Over");
                      const displayTag =
                        b.key === "OVER_0"
                          ? "OVER 0"
                          : b.key === "UNDER_9"
                            ? "UNDER 9"
                            : b.key;
                      return (
                        <div
                          key={b.key}
                          className="flex items-center justify-between rounded-lg bg-[#070a12] px-2.5 py-1.5 text-[11px] font-mono tabular-nums"
                        >
                          <span
                            className={`font-semibold ${
                              isOver ? "text-cyan-300" : "text-indigo-300"
                            }`}
                          >
                            {displayTag}
                          </span>
                          <span>
                            <span className="text-emerald-400">{b.wins}W</span>{" "}
                            <span className="text-rose-400">{b.losses}L</span> ·{" "}
                            {b.winRatePct.toFixed(0)}%
                          </span>
                          <span
                            className={`font-bold ${
                              b.netProfit >= 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                            }`}
                          >
                            {b.netProfit >= 0 ? "+" : ""}$
                            {b.netProfit.toFixed(2)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-white/[0.07] bg-[#0b101b] p-3">
                <div className="mb-2 text-[11px] font-semibold text-slate-200">
                  {isSi
                    ? "Pattern අනුව (AAB vs BAA)"
                    : "By Entry Pattern"}
                </div>
                {byPattern.length === 0 ? (
                  <div className="py-2 text-[11px] text-slate-500">—</div>
                ) : (
                  <div className="space-y-1.5">
                    {byPattern.map((p) => (
                      <div
                        key={p.key}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[#070a12] px-2.5 py-1.5 text-[11px] tabular-nums"
                      >
                        <span className="truncate font-semibold text-slate-200">
                          {p.label}
                        </span>
                        <span className="shrink-0 font-mono">
                          <span className="text-emerald-400">{p.wins}W</span>{" "}
                          <span className="text-rose-400">{p.losses}L</span> ·{" "}
                          <span
                            className={
                              p.netProfit >= 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                            }
                          >
                            {p.netProfit >= 0 ? "+" : ""}$
                            {p.netProfit.toFixed(2)}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Full Detailed Trade Table */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0b101b] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(["ALL", "WIN", "LOSS", "OPEN", "ERROR"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStatusFilter(s)}
                    className={`rounded-md border px-2 py-1 text-[10px] font-semibold transition ${
                      statusFilter === s
                        ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
                        : "border-white/[0.07] bg-[#070a12] text-slate-400 hover:text-white"
                    }`}
                  >
                    {s}
                  </button>
                ))}
                <select
                  value={botFilter}
                  onChange={(e) => setBotFilter(e.target.value)}
                  className="rounded-md border border-white/[0.08] bg-[#070a12] px-2 py-1 text-[10px] text-slate-200 focus:outline-none"
                >
                  <option value="ALL">All Bots / Contracts</option>
                  <option value="OVER_0">OVER 0</option>
                  <option value="UNDER_9">UNDER 9</option>
                  <option value="Over0">Over0</option>
                  <option value="Over1">Over1</option>
                  <option value="Over2">Over2</option>
                  <option value="Over3">Over3</option>
                  <option value="Under6">Under6</option>
                  <option value="Under7">Under7</option>
                  <option value="Under8">Under8</option>
                  <option value="Under9">Under9</option>
                </select>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search market / pattern / #id..."
                  className="w-56 rounded-md border border-white/[0.08] bg-[#070a12] py-1 pl-7 pr-2 text-[11px] text-white placeholder:text-slate-600 focus:border-cyan-500/40 focus:outline-none"
                />
              </div>
            </div>

            {filteredRecords.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                {isSi
                  ? "පෙන්වීමට ගනුදෙනු වාර්තා නැත."
                  : "No matching trade records."}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px] tabular-nums">
                  <thead className="border-b border-white/[0.07] text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-2">Time</th>
                      <th className="py-2 px-2">Market / Bot</th>
                      <th className="py-2 px-2">Reason / Pattern</th>
                      <th className="py-2 px-2 text-right">Entry (Digit)</th>
                      <th className="py-2 px-2 text-right">Exit (Digit)</th>
                      <th className="py-2 px-2 text-right">Stake / P&amp;L</th>
                      <th className="py-2 pl-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {filteredRecords.map((r) => (
                      <tr key={r.id} className="hover:bg-white/[0.02]">
                        <td className="py-2 pr-2 whitespace-nowrap font-mono text-[10px] text-slate-400">
                          <div>{r.time}</div>
                          {r.contractId && (
                            <div className="text-slate-600">#{r.contractId}</div>
                          )}
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          <div className="font-mono font-bold text-white">
                            {r.symbol}
                          </div>
                          <span
                            className={`inline-block rounded px-1 py-0.2 text-[9px] font-semibold ${
                              r.contractType === "DIGITOVER" ||
                              r.botId === "OVER_0"
                                ? "bg-cyan-500/15 text-cyan-300"
                                : "bg-indigo-500/15 text-indigo-300"
                            }`}
                          >
                            {r.contractName
                              ? `${r.contractName} (${r.durationTicks ?? 1}t)`
                              : r.botId === "OVER_0"
                                ? "OVR 0"
                                : "UND 9"}
                          </span>
                        </td>
                        <td className="py-2 px-2 max-w-[240px]">
                          <div className="font-mono text-[10px] font-semibold text-amber-300">
                            {r.pattern && r.triple
                              ? `${r.pattern} = ${r.triple}`
                              : r.ruleText
                                ? r.ruleText
                                : r.pattern ?? "—"}
                          </div>
                          <div className="truncate text-[10px] text-slate-400">
                            {r.reason ?? r.error ?? "—"}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right whitespace-nowrap font-mono text-slate-200">
                          {formatSpot(r.entrySpot, r.pipSize)}
                          {typeof r.entryDigit === "number" && (
                            <span className="ml-1 rounded bg-white/[0.06] px-1 text-[10px] font-bold text-cyan-300">
                              {r.entryDigit}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right whitespace-nowrap font-mono text-slate-200">
                          {formatSpot(r.exitSpot, r.pipSize)}
                          {typeof r.exitDigit === "number" && (
                            <span
                              className={`ml-1 rounded px-1 text-[10px] font-bold ${
                                r.status === "WIN"
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : r.status === "LOSS"
                                    ? "bg-rose-500/20 text-rose-300"
                                    : "bg-white/[0.06] text-slate-300"
                              }`}
                            >
                              {r.exitDigit}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right whitespace-nowrap font-mono">
                          <div className="text-slate-400">
                            ${(r.buyPrice ?? r.stakeUsd).toFixed(2)}
                          </div>
                          {typeof r.profit === "number" &&
                            (r.status === "WIN" || r.status === "LOSS") && (
                              <div
                                className={`font-bold ${
                                  r.profit >= 0
                                    ? "text-emerald-400"
                                    : "text-rose-400"
                                }`}
                              >
                                {r.profit >= 0 ? "+" : ""}${r.profit.toFixed(2)}
                              </div>
                            )}
                        </td>
                        <td className="py-2 pl-2 text-right whitespace-nowrap">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                              r.status === "WIN"
                                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                                : r.status === "LOSS" || r.status === "ERROR"
                                  ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                                  : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

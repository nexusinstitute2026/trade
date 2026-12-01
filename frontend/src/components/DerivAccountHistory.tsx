"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { LanguageCode } from "@profithub/shared";
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Wallet,
  XCircle,
} from "lucide-react";
import type { AutoTradeSettings } from "@/hooks/useScannerEngine";
import {
  fetchBrowserDerivHistory,
  type BrowserAccountHistoryResult,
} from "@/lib/derivBrowserTrader";

interface DerivAccountHistoryProps {
  language: LanguageCode;
  autoTrade: AutoTradeSettings;
  onSaveAutoTrade: (next: AutoTradeSettings) => void;
  runtimeMode: "backend" | "browser";
  backendUrl: string;
  derivAppId: string;
}

export function DerivAccountHistory({
  language,
  autoTrade,
  onSaveAutoTrade,
  runtimeMode,
  backendUrl,
  derivAppId,
}: DerivAccountHistoryProps) {
  const isSi = language === "si";
  const [tokenInput, setTokenInput] = useState(autoTrade.derivToken);
  const [limit, setLimit] = useState<number>(50);
  const [outcomeFilter, setOutcomeFilter] = useState<"ALL" | "WON" | "LOST">(
    "ALL"
  );
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<BrowserAccountHistoryResult | null>(null);

  useEffect(() => {
    setTokenInput(autoTrade.derivToken);
  }, [autoTrade.derivToken]);

  const loadHistory = useCallback(
    async (overrideToken?: string) => {
      const tok = (overrideToken ?? tokenInput).trim();
      if (!tok) return;
      setLoading(true);
      try {
        if (runtimeMode === "backend" && backendUrl.trim()) {
          try {
            const res = await fetch(`${backendUrl}/api/trade/history`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token: tok, limit }),
            });
            const json = (await res.json()) as BrowserAccountHistoryResult;
            if (json.ok) {
              setData(json);
              return;
            }
          } catch {
            // fallback cleanly to direct browser Deriv WS below
          }
        }
        const json = await fetchBrowserDerivHistory(tok, limit, derivAppId);
        setData(json);
      } catch (err) {
        setData({
          ok: false,
          transactions: [],
          error:
            err instanceof Error
              ? err.message
              : "Failed to load Deriv history",
        });
      } finally {
        setLoading(false);
      }
    },
    [tokenInput, runtimeMode, backendUrl, limit, derivAppId]
  );

  useEffect(() => {
    if (autoTrade.derivToken.trim()) {
      void loadHistory(autoTrade.derivToken);
    }
  }, [autoTrade.derivToken, limit, loadHistory]);

  const filteredTx = useMemo(() => {
    const list = data?.transactions ?? [];
    if (outcomeFilter === "WON") return list.filter((t) => t.won);
    if (outcomeFilter === "LOST") return list.filter((t) => !t.won);
    return list;
  }, [data?.transactions, outcomeFilter]);

  return (
    <div className="space-y-5">
      {/* Header & Token Connect Card */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <Wallet className="h-5 w-5 text-cyan-400" />
              {isSi
                ? "📜 Deriv ගිණුමේ සැබෑ Trade ඉතිහාසය (Profit Table)"
                : "📜 Deriv Account Trading History (Live Profit Table)"}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {isSi
                ? "ඔබේ Deriv API Token එක (Read + Trade) හරහා ගිණුම් ශේෂය සහ අවසන් ගනුදෙනු ඉතිහාසය බලන්න. Token එක session memory හි පමණක් තබා ගනී."
                : "View your Deriv account balance, win rate, and closed contracts directly from Deriv API. Token stays in session memory only (never stored in Firebase)."}
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveAutoTrade({
              ...autoTrade,
              derivToken: tokenInput.trim(),
            });
            void loadHistory(tokenInput.trim());
          }}
          className="mt-4 flex flex-wrap items-end gap-3 text-xs"
        >
          <label className="flex-1 min-w-[240px]">
            <span className="flex items-center gap-1 text-slate-300">
              <KeyRound className="h-3.5 w-3.5 text-amber-400" />
              {isSi ? "Deriv API Token" : "Deriv API Token (Read scope required)"}
            </span>
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste your Deriv Demo/Real API Token..."
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />
          </label>

          <label className="w-32">
            <span className="text-slate-300">{isSi ? "ගනුදෙනු ගණන" : "Rows"}</span>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            >
              <option value={25}>Last 25</option>
              <option value={50}>Last 50</option>
              <option value={100}>Last 100</option>
            </select>
          </label>

          <button
            type="submit"
            disabled={loading || !tokenInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {loading
              ? isSi
                ? "ලබා ගනිමින්..."
                : "Loading..."
              : isSi
                ? "ඉතිහාසය පෙන්වන්න"
                : "Fetch History"}
          </button>
        </form>

        {data?.error && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{data.error}</span>
          </div>
        )}
      </div>

      {/* Account Summary + Table */}
      {data?.ok && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "ගිණුම" : "Account"}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-white">
                <span>{data.loginid}</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] ${
                    data.isVirtual
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-rose-500/20 text-rose-300"
                  }`}
                >
                  {data.isVirtual ? "DEMO" : "REAL"}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "ශේෂය" : "Balance"}
              </div>
              <div className="mt-1 text-lg font-bold text-cyan-300">
                {data.balance?.toFixed(2)} {data.currency}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "ගනුදෙනු" : "Trades"}
              </div>
              <div className="mt-1 text-lg font-bold text-white">
                {data.summary?.totalTrades ?? 0} ({data.summary?.wins ?? 0}W /{" "}
                {data.summary?.losses ?? 0}L)
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "දිනුම් %" : "Win Rate"}
              </div>
              <div className="mt-1 text-lg font-bold text-emerald-300">
                {data.summary?.winRatePct ?? 0}%
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "ශුද්ධ ලාභ/අලාභ" : "Net P&L"}
              </div>
              <div
                className={`mt-1 text-lg font-bold ${
                  (data.summary?.netProfitUsd ?? 0) >= 0
                    ? "text-emerald-400"
                    : "text-rose-400"
                }`}
              >
                {(data.summary?.netProfitUsd ?? 0) >= 0
                  ? `+$${(data.summary?.netProfitUsd ?? 0).toFixed(2)}`
                  : `-$${Math.abs(data.summary?.netProfitUsd ?? 0).toFixed(2)}`}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs">
              {(["ALL", "WON", "LOST"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setOutcomeFilter(f)}
                  className={`rounded-md px-3 py-1 font-semibold transition ${
                    outcomeFilter === f
                      ? "bg-cyan-500/20 text-cyan-300"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-400">
              {filteredTx.length} {isSi ? "වාර්තා" : "records"}
            </span>
          </div>

          {filteredTx.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-8 text-center text-xs text-slate-400">
              {isSi
                ? "මෙම ගිණුමේ අවසන් කළ ගනුදෙනු හමු නොවීය."
                : "No closed contracts found on this Deriv account."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-3">{isSi ? "වේලාව" : "Time"}</th>
                    <th className="py-2 pr-3">{isSi ? "කොන්ත්‍රාත්තුව" : "Contract"}</th>
                    <th className="py-2 pr-3">{isSi ? "Stake" : "Buy"}</th>
                    <th className="py-2 pr-3">{isSi ? "Sell" : "Sell"}</th>
                    <th className="py-2 pr-3">{isSi ? "ලාභ/අලාභ" : "P&L"}</th>
                    <th className="py-2 text-right">{isSi ? "තත්ත්වය" : "Result"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredTx.map((tx) => (
                    <tr key={`${tx.contractId}-${tx.transactionId}`}>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-400">
                        {tx.sellTime
                          ? new Date(tx.sellTime * 1000).toLocaleString()
                          : "-"}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="font-semibold text-white">
                          {tx.shortcode || `#${tx.contractId}`}
                        </div>
                        <div className="text-[11px] text-slate-400 line-clamp-1">
                          {tx.longcode}
                        </div>
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-300">
                        ${tx.buyPrice.toFixed(2)}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-300">
                        ${tx.sellPrice.toFixed(2)}
                      </td>
                      <td
                        className={`py-2 pr-3 font-mono font-bold ${
                          tx.profitUsd >= 0
                            ? "text-emerald-400"
                            : "text-rose-400"
                        }`}
                      >
                        {tx.profitUsd >= 0
                          ? `+$${tx.profitUsd.toFixed(2)}`
                          : `-$${Math.abs(tx.profitUsd).toFixed(2)}`}
                      </td>
                      <td className="py-2 text-right">
                        {tx.won ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" /> WIN
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                            <XCircle className="h-3 w-3" /> LOSS
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

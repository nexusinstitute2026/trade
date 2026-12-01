"use client";

import React, { useMemo, useState } from "react";
import {
  MARKETS,
  runBacktestSimulation,
  type BacktestResult,
  type BotDefinition,
  type LanguageCode,
  type RiskMode,
} from "@profithub/shared";
import { Play, TrendingUp, AlertCircle } from "lucide-react";

interface BacktestPanelProps {
  language: LanguageCode;
  bots: BotDefinition[];
  balanceUsd: number;
  riskMode: RiskMode;
  runtimeMode: "backend" | "browser";
  backendUrl: string;
  derivAppId: string;
}

async function fetchBrowserTicksHistory(
  symbol: string,
  count: number,
  appId: string
): Promise<{ prices: number[]; times: number[]; pipSize: number }> {
  const safeAppId = encodeURIComponent(appId || "1089");
  const endpoints = [
    "wss://api.derivws.com/trading/v1/options/ws/public",
    `wss://ws.derivws.com/websockets/v3?app_id=${safeAppId}`,
    `wss://ws.binaryws.com/websockets/v3?app_id=${safeAppId}`,
  ];

  let lastErr: Error | null = null;
  for (const url of endpoints) {
    try {
      return await new Promise((resolve, reject) => {
        const ws = new WebSocket(url);
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error("Deriv history request timed out"));
        }, 12_000);

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              ticks_history: symbol,
              adjust_start_time: 1,
              count,
              end: "latest",
              style: "ticks",
            })
          );
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as {
              error?: { message?: string };
              pip_size?: number;
              history?: { prices?: number[]; times?: number[] };
            };
            if (msg.error) {
              clearTimeout(timer);
              ws.close();
              reject(new Error(msg.error.message || "Deriv API error"));
              return;
            }
            if (msg.history?.prices && msg.history?.times) {
              clearTimeout(timer);
              ws.close();
              resolve({
                prices: msg.history.prices,
                times: msg.history.times,
                pipSize: msg.pip_size ?? 2,
              });
            }
          } catch (err) {
            clearTimeout(timer);
            ws.close();
            reject(err instanceof Error ? err : new Error("Invalid response"));
          }
        };

        ws.onerror = () => {
          clearTimeout(timer);
          reject(new Error("WebSocket connection failed"));
        };
      });
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastErr ?? new Error("Unable to fetch Deriv history");
}

function EquityCurveChart({ curve }: { curve: number[] }) {
  if (curve.length < 2) {
    return (
      <div className="flex h-40 items-center justify-center text-xs text-slate-500">
        No trades triggered in this window.
      </div>
    );
  }
  const min = Math.min(...curve, 0);
  const max = Math.max(...curve, 0);
  const span = max - min || 1;
  const w = 640;
  const h = 160;
  const zeroY = h - ((0 - min) / span) * (h - 20) - 10;

  const points = curve
    .map((v, i) => {
      const x = (i / (curve.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 20) - 10;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const finalVal = curve[curve.length - 1] ?? 0;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-44 w-full rounded-xl border border-slate-800 bg-slate-950 p-2"
    >
      <line
        x1={0}
        y1={zeroY}
        x2={w}
        y2={zeroY}
        stroke="#334155"
        strokeDasharray="4 4"
        strokeWidth="1"
      />
      <polyline
        fill="none"
        stroke={finalVal >= 0 ? "#10b981" : "#f43f5e"}
        strokeWidth="2.5"
        points={points}
      />
    </svg>
  );
}

export function BacktestPanel({
  language,
  bots,
  balanceUsd,
  riskMode,
  runtimeMode,
  backendUrl,
  derivAppId,
}: BacktestPanelProps) {
  const isSi = language === "si";
  const enabledBots = useMemo(
    () => bots.filter((b) => b.enabled !== false),
    [bots]
  );

  const [botId, setBotId] = useState<string>(enabledBots[0]?.id ?? "");
  const [symbol, setSymbol] = useState<string>("R_100");
  const [tickCount, setTickCount] = useState<number>(1000);
  const [initialStake, setInitialStake] = useState<number>(1);
  const [martingaleMultiplier, setMartingaleMultiplier] = useState<number>(1);
  const [minConfidence, setMinConfidence] = useState<number>(75);
  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResult | null>(null);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedBot = enabledBots.find((b) => b.id === botId) ?? enabledBots[0];
    if (!selectedBot) return;

    setRunning(true);
    setError(null);
    try {
      if (runtimeMode === "backend" && backendUrl.trim()) {
        const res = await fetch(`${backendUrl}/api/backtest`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            botId: selectedBot.id,
            symbol,
            tickCount,
            initialStake,
            martingaleMultiplier,
            minConfidence,
            balanceUsd,
            riskMode,
          }),
        });
        const data = (await res.json()) as BacktestResult & { error?: string };
        if (!res.ok) throw new Error(data.error || "Backtest failed");
        setResult(data);
      } else {
        const hist = await fetchBrowserTicksHistory(symbol, tickCount, derivAppId);
        const sim = runBacktestSimulation({
          bot: selectedBot,
          symbol,
          prices: hist.prices,
          times: hist.times,
          pipSize: hist.pipSize,
          initialStake,
          martingaleMultiplier,
          minConfidence,
          balanceUsd,
          riskMode,
        });
        setResult(sim);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run backtest");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex items-center gap-2 text-base font-bold text-white">
          <TrendingUp className="h-5 w-5 text-emerald-400" />
          <span>
            {isSi
              ? "📈 අතීත දත්ත පරීක්ෂාව (Historical Backtest Simulator)"
              : "📈 Historical Backtesting & Win Rate Simulator"}
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          {isSi
            ? "සැබෑ මුදල් යෙදවීමට පෙර අවසන් Deriv ticks 500–5,000 මත ඕනෑම Bot එකක Win Rate සහ Drawdown පරීක්ෂා කරන්න."
            : "Replay real historical Deriv ticks (500–5,000) through the Scoring Engine to estimate win rate, P&L, and max drawdown before trading live."}
        </p>

        <form
          onSubmit={handleRun}
          className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-6"
        >
          <label className="block lg:col-span-2">
            <span className="text-slate-300">{isSi ? "බොට් එක" : "Select Bot"}</span>
            <select
              value={botId}
              onChange={(e) => setBotId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            >
              {enabledBots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.catalog_number} {b.name} ({b.category})
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-slate-300">{isSi ? "වෙළඳපොල" : "Market"}</span>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            >
              {MARKETS.map((m) => (
                <option key={m.symbol} value={m.symbol}>
                  {isSi ? m.nameSi : m.name} ({m.symbol})
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-slate-300">{isSi ? "ටික් ගණන" : "Tick Window"}</span>
            <select
              value={tickCount}
              onChange={(e) => setTickCount(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            >
              <option value={500}>500 Ticks</option>
              <option value={1000}>1,000 Ticks</option>
              <option value={2500}>2,500 Ticks</option>
              <option value={5000}>5,000 Ticks</option>
            </select>
          </label>

          <label className="block">
            <span className="text-slate-300">{isSi ? "ආරම්භක Stake ($)" : "Stake ($)"}</span>
            <input
              type="number"
              min={0.35}
              step={0.5}
              value={initialStake}
              onChange={(e) => setInitialStake(Math.max(0.35, Number(e.target.value) || 1))}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />
          </label>

          <label className="block">
            <span className="text-slate-300">{isSi ? "Martingale (x)" : "Martingale (x)"}</span>
            <input
              type="number"
              min={1}
              max={5}
              step={0.1}
              value={martingaleMultiplier}
              onChange={(e) => setMartingaleMultiplier(Math.max(1, Number(e.target.value) || 1))}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />
          </label>

          <div className="flex items-end gap-2 lg:col-span-6">
            <label className="w-44">
              <span className="text-slate-300">
                {isSi ? "අවම Confidence (%)" : "Min Confidence (%)"}
              </span>
              <input
                type="number"
                min={50}
                max={95}
                value={minConfidence}
                onChange={(e) =>
                  setMinConfidence(Math.min(95, Math.max(50, Number(e.target.value) || 75)))
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </label>
            <button
              type="submit"
              disabled={running}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              <Play className="h-4 w-4" />
              {running
                ? isSi
                  ? "පරීක්ෂා කරමින්..."
                  : "Running Backtest..."
                : isSi
                  ? "Backtest ධාවනය කරන්න"
                  : "Run Backtest"}
            </button>
          </div>
        </form>

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {result && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "මුළු ගනුදෙනු" : "Trades"}
              </div>
              <div className="mt-1 text-lg font-bold text-white">
                {result.totalTrades}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "දිනුම් %" : "Win Rate"}
              </div>
              <div className="mt-1 text-lg font-bold text-cyan-300">
                {result.winRatePct}% ({result.wins}W / {result.losses}L)
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "ශුද්ධ ලාභය" : "Net P&L"}
              </div>
              <div
                className={`mt-1 text-lg font-bold ${
                  result.netPnL >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {result.netPnL >= 0
                  ? `+$${result.netPnL.toFixed(2)}`
                  : `-$${Math.abs(result.netPnL).toFixed(2)}`}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "උපරිම Drawdown" : "Max Drawdown"}
              </div>
              <div className="mt-1 text-lg font-bold text-amber-300">
                ${result.maxDrawdown.toFixed(2)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="text-[11px] text-slate-400">
                {isSi ? "උපරිම පරාජ රැල්ල" : "Max Loss Streak"}
              </div>
              <div className="mt-1 text-lg font-bold text-rose-300">
                {result.maxLossStreak}
              </div>
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-slate-300">
              {isSi ? "Equity Curve (ලාභ/අලාභ ප්‍රස්තාරය)" : "Simulated Equity Curve"}
            </div>
            <EquityCurveChart curve={result.equityCurve} />
          </div>
        </div>
      )}
    </div>
  );
}

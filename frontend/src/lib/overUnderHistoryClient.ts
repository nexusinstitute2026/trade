import {
  analyzeOverUnderMarketsFromSnapshots,
  backtestOverUnderDigits,
  computeDigitMetrics,
  computePriceMetrics,
  extractLastDigit,
  OVER_UNDER_MARKET_MAP,
  OVER_UNDER_MARKETS,
  type MarketSnapshot,
  type OverUnderBacktestResult,
  type OverUnderBotId,
  type OverUnderMarketSignal,
  type TickPoint,
} from "@profithub/shared";

export interface OverUnderDeepBacktest {
  symbol: string;
  tickCount: number;
  pipSize: number;
  fetchedAt: number;
  over0: OverUnderBacktestResult;
  under9: OverUnderBacktestResult;
  barrierPct0: number;
  barrierPct9: number;
}

export interface OverUnderLast10mEntry {
  symbol: string;
  marketName: string;
  marketNameSi: string;
  over0: OverUnderBacktestResult;
  under9: OverUnderBacktestResult;
  bestBot: OverUnderBotId;
  bestWins: number;
  bestLosses: number;
  bestTotal: number;
  bestWinRatePct: number;
  totalCombinedWins: number;
  totalCombinedLosses: number;
  totalCombinedTriggers: number;
  /** Full live signal computed from the fetched tick window (covers 1HZ90V, RDBEAR, RDBULL too) */
  liveSignal: OverUnderMarketSignal;
}

async function fetchTicksHistory(
  symbol: string,
  count: number,
  appId: string
): Promise<{ prices: number[]; times: number[]; pipSize: number }> {
  const safeCount = Math.min(5000, Math.max(100, count));
  const isNumericLegacyId = /^\d+$/.test((appId || "").trim());
  const endpoints = [
    "wss://api.derivws.com/trading/v1/options/ws/public",
    ...(isNumericLegacyId
      ? [`wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId.trim())}`]
      : []),
  ];

  let lastErr: Error | null = null;
  for (const url of endpoints) {
    try {
      return await new Promise<{
        prices: number[];
        times: number[];
        pipSize: number;
      }>((resolve, reject) => {
        const ws = new WebSocket(url);
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error("Deriv ticks_history timeout"));
        }, 12_000);

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              ticks_history: symbol,
              adjust_start_time: 1,
              count: safeCount,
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
                pipSize:
                  msg.pip_size ??
                  OVER_UNDER_MARKET_MAP[symbol]?.defaultPipSize ??
                  2,
              });
            }
          } catch (err) {
            clearTimeout(timer);
            ws.close();
            reject(
              err instanceof Error ? err : new Error("Invalid Deriv payload")
            );
          }
        };

        ws.onerror = () => {
          clearTimeout(timer);
          ws.close();
          reject(new Error("Deriv WebSocket connection failed"));
        };
      });
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr ?? new Error("Failed to fetch Deriv tick history");
}

/**
 * Fetch up to `count` (max 5,000) recent ticks as compact digits/epochs arrays
 * for the inbuilt AI auto-training & walk-forward rule discovery engine.
 */
export async function fetchTicksHistoryForTraining(params: {
  symbol: string;
  count?: number;
  appId?: string;
}): Promise<{ digits: number[]; epochs: number[]; pipSize: number }> {
  const { symbol, count = 2000, appId = "1089" } = params;
  const result = await fetchTicksHistory(symbol, count, appId);
  const len = Math.min(result.prices.length, result.times.length);
  const digits: number[] = [];
  const epochs: number[] = [];
  for (let i = 0; i < len; i++) {
    const p = result.prices[i];
    if (!Number.isFinite(p)) continue;
    digits.push(extractLastDigit(p, result.pipSize));
    epochs.push(result.times[i]);
  }
  return { digits, epochs, pipSize: result.pipSize };
}

/**
 * Fetch up to `count` recent ticks from Deriv WebSocket and run exact
 * `over 0.xml` and `under 9 .xml` historical trigger backtests.
 */
export async function fetchOverUnderDeepBacktest(params: {
  symbol: string;
  count?: number;
  durationTicks?: number;
  appId?: string;
}): Promise<OverUnderDeepBacktest> {
  const { symbol, count = 1000, durationTicks = 5, appId = "1089" } = params;
  const result = await fetchTicksHistory(symbol, count, appId);

  const digits = result.prices.map((p) => extractLastDigit(p, result.pipSize));
  const count0 = digits.filter((d) => d === 0).length;
  const count9 = digits.filter((d) => d === 9).length;
  const denom = Math.max(1, digits.length);

  return {
    symbol,
    tickCount: digits.length,
    pipSize: result.pipSize,
    fetchedAt: Date.now(),
    over0: backtestOverUnderDigits({
      symbol,
      digits,
      epochs: result.times,
      botId: "OVER_0",
      durationTicks,
    }),
    under9: backtestOverUnderDigits({
      symbol,
      digits,
      epochs: result.times,
      botId: "UNDER_9",
      durationTicks,
    }),
    barrierPct0: Number(((count0 / denom) * 100).toFixed(1)),
    barrierPct9: Number(((count9 / denom) * 100).toFixed(1)),
  };
}

/**
 * Scan the exact 19 Over/Under Deriv markets for the last 10 minutes (600s)
 * and rank which markets produced the most winning `over 0.xml` & `under 9 .xml` triggers.
 */
export async function fetchOverUnderLast10MinRanking(params?: {
  appId?: string;
  windowSeconds?: number;
  durationTicks?: number;
}): Promise<{ entries: OverUnderLast10mEntry[]; scannedAt: number }> {
  const appId = params?.appId ?? "1089";
  const windowSeconds = params?.windowSeconds ?? 600;
  const durationTicks = params?.durationTicks ?? 5;
  const entries: OverUnderLast10mEntry[] = [];
  const batchSize = 5;

  for (let i = 0; i < OVER_UNDER_MARKETS.length; i += batchSize) {
    const batch = OVER_UNDER_MARKETS.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (m) => {
        try {
          const hist = await fetchTicksHistory(m.symbol, 650, appId);
          const ticks: TickPoint[] = [];
          const len = Math.min(hist.prices.length, hist.times.length);
          for (let j = 0; j < len; j++) {
            const quote = hist.prices[j];
            if (!Number.isFinite(quote)) continue;
            ticks.push({
              symbol: m.symbol,
              quote,
              epoch: hist.times[j],
              pipSize: hist.pipSize,
              lastDigit: extractLastDigit(quote, hist.pipSize),
            });
          }
          const digits = ticks.map((t) => t.lastDigit);
          const epochs = ticks.map((t) => t.epoch);

          const snap: MarketSnapshot = {
            symbol: m.symbol,
            name: m.name,
            nameSi: m.nameSi,
            group:
              m.group === "DAILY_RESET" ? "VOLATILITY_STANDARD" : m.group,
            updatedAt: Date.now(),
            warmedUp: ticks.length >= 50,
            tickCount: ticks.length,
            price: computePriceMetrics(m.symbol, ticks),
            digits: computeDigitMetrics(m.symbol, ticks),
          };
          const [liveSignal] = analyzeOverUnderMarketsFromSnapshots([snap]);
          if (!liveSignal) return;

          const over0 = backtestOverUnderDigits({
            symbol: m.symbol,
            digits,
            epochs,
            botId: "OVER_0",
            durationTicks,
            windowSeconds,
          });
          const under9 = backtestOverUnderDigits({
            symbol: m.symbol,
            digits,
            epochs,
            botId: "UNDER_9",
            durationTicks,
            windowSeconds,
          });

          const pickOver =
            over0.wins > under9.wins ||
            (over0.wins === under9.wins &&
              over0.winRatePct >= under9.winRatePct);
          const best = pickOver ? over0 : under9;

          entries.push({
            symbol: m.symbol,
            marketName: m.name,
            marketNameSi: m.nameSi,
            over0,
            under9,
            bestBot: best.botId,
            bestWins: best.wins,
            bestLosses: best.losses,
            bestTotal: best.totalTriggers,
            bestWinRatePct: best.winRatePct,
            totalCombinedWins: over0.wins + under9.wins,
            totalCombinedLosses: over0.losses + under9.losses,
            totalCombinedTriggers: over0.totalTriggers + under9.totalTriggers,
            liveSignal,
          });
        } catch {
          // skip failed symbol gracefully
        }
      })
    );
  }

  entries.sort((a, b) => {
    if (b.totalCombinedWins !== a.totalCombinedWins) {
      return b.totalCombinedWins - a.totalCombinedWins;
    }
    if (b.bestWinRatePct !== a.bestWinRatePct) {
      return b.bestWinRatePct - a.bestWinRatePct;
    }
    return a.totalCombinedLosses - b.totalCombinedLosses;
  });

  return { entries, scannedAt: Date.now() };
}

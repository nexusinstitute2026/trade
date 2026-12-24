import {
  backtestOverUnderDigits,
  extractLastDigit,
  MARKET_MAP,
  type OverUnderBacktestResult,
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
  const safeCount = Math.min(5000, Math.max(100, count));
  const endpoints = [
    "wss://api.derivws.com/trading/v1/options/ws/public",
    `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId)}`,
  ];

  let lastErr: Error | null = null;
  for (const url of endpoints) {
    try {
      const result = await new Promise<{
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
                  msg.pip_size ?? MARKET_MAP[symbol]?.defaultPipSize ?? 2,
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

      const digits = result.prices.map((p) =>
        extractLastDigit(p, result.pipSize)
      );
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
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr ?? new Error("Failed to fetch Deriv tick history");
}

import WebSocket from "ws";

export interface HistoricalTicksPayload {
  prices: number[];
  times: number[];
  pipSize: number;
}

/**
 * Fetch historical ticks from Deriv WebSocket `ticks_history` API.
 */
export async function fetchDerivTicksHistory(
  symbol: string,
  count: number,
  appId = "1089",
  customWsUrl?: string
): Promise<HistoricalTicksPayload> {
  const safeCount = Math.min(5000, Math.max(100, count));
  const endpoints = [
    ...(customWsUrl?.trim() ? [customWsUrl.trim()] : []),
    "wss://api.derivws.com/trading/v1/options/ws/public",
    `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId)}`,
  ];

  let lastErr: Error | null = null;
  for (const url of endpoints) {
    try {
      const result = await new Promise<HistoricalTicksPayload>(
        (resolve, reject) => {
          const ws = new WebSocket(url);
          const timer = setTimeout(() => {
            ws.close();
            reject(new Error("Deriv ticks_history timeout"));
          }, 12_000);

          ws.on("open", () => {
            ws.send(
              JSON.stringify({
                ticks_history: symbol,
                adjust_start_time: 1,
                count: safeCount,
                end: "latest",
                style: "ticks",
              })
            );
          });

          ws.on("message", (raw) => {
            try {
              const msg = JSON.parse(String(raw)) as {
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
              reject(
                err instanceof Error ? err : new Error("Invalid Deriv response")
              );
            }
          });

          ws.on("error", (err) => {
            clearTimeout(timer);
            reject(err);
          });
        }
      );
      return result;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr ?? new Error("Failed to fetch Deriv historical ticks");
}

import {
  ALL_RISE_FALL_MARKETS,
  buildHtfContextFromCandles,
  evaluateRiseFallFromCandles,
  findHistoricalRiseFallMatches,
  MARKET_MAP,
  rankRiseFallSignals,
  resolveCandlePlan,
  resolveHigherTimeframe,
  type CustomDurationSpec,
  type DurationUnit,
  type HigherTimeframeContext,
  type HistoricalPatternStats,
  type RiseFallCandle,
  type RiseFallMarketSignal,
} from "@profithub/shared";

/**
 * Fetches Higher Timeframe (HTF) EMA50 contexts across all 24 markets for MTF confirmation
 * (used by 10t live tick mode as well as candle modes).
 */
export async function fetchHigherTimeframeMap(
  duration: CustomDurationSpec,
  appId = "1089"
): Promise<Map<string, HigherTimeframeContext>> {
  const htfPlan = resolveHigherTimeframe(
    duration.durationValue,
    duration.durationUnit
  );
  const safeAppId = encodeURIComponent(appId || "1089");
  const endpoints = [
    "wss://api.derivws.com/trading/v1/options/ws/public",
    `wss://ws.derivws.com/websockets/v3?app_id=${safeAppId}`,
    `wss://ws.binaryws.com/websockets/v3?app_id=${safeAppId}`,
  ];

  for (const wsUrl of endpoints) {
    try {
      return await new Promise<Map<string, HigherTimeframeContext>>(
        (resolve, reject) => {
          const ws = new WebSocket(wsUrl);
          let opened = false;
          const map = new Map<string, HigherTimeframeContext>();
          let responses = 0;

          const finish = () => {
            clearTimeout(timer);
            ws.close();
            resolve(map);
          };

          const timer = setTimeout(() => {
            if (!opened) {
              ws.close();
              reject(new Error("HTF WebSocket timeout"));
              return;
            }
            finish();
          }, 10_000);

          ws.onopen = () => {
            opened = true;
            ALL_RISE_FALL_MARKETS.forEach((m, idx) => {
              setTimeout(() => {
                if (ws.readyState !== WebSocket.OPEN) return;
                ws.send(
                  JSON.stringify({
                    ticks_history: m.symbol,
                    adjust_start_time: 1,
                    count: htfPlan.candleCount,
                    end: "latest",
                    style: "candles",
                    granularity: htfPlan.granularitySec,
                  })
                );
              }, idx * 60);
            });
          };

          ws.onmessage = (ev) => {
            try {
              const msg = JSON.parse(String(ev.data)) as {
                echo_req?: { ticks_history?: string };
                candles?: RiseFallCandle[];
              };
              const sym = msg.echo_req?.ticks_history;
              if (!sym) return;
              responses++;
              const meta = MARKET_MAP[sym];
              if (meta && Array.isArray(msg.candles)) {
                const ctx = buildHtfContextFromCandles(
                  meta,
                  msg.candles,
                  htfPlan
                );
                if (ctx) map.set(sym, ctx);
              }
              if (responses >= ALL_RISE_FALL_MARKETS.length) {
                finish();
              }
            } catch {
              // ignore
            }
          };

          ws.onerror = () => {
            clearTimeout(timer);
            if (!opened) reject(new Error("HTF WebSocket handshake failed"));
            else finish();
          };
        }
      );
    } catch {
      // try next endpoint
    }
  }

  return new Map();
}

/**
 * Fetches BOTH selected-timeframe candles AND Higher-Timeframe (HTF) candles across all 24 markets
 * over a single multiplexed public WebSocket connection and returns MTF-verified Rise/Fall signals.
 */
export async function fetchRiseFallCandleSignals(
  duration: CustomDurationSpec,
  appId = "1089"
): Promise<RiseFallMarketSignal[]> {
  if (duration.durationUnit === "t") return [];
  const plan = resolveCandlePlan(duration.durationValue, duration.durationUnit);
  if (plan.granularitySec <= 0) return [];
  const htfPlan = resolveHigherTimeframe(
    duration.durationValue,
    duration.durationUnit
  );
  const sameGranularity = htfPlan.granularitySec === plan.granularitySec;

  const safeAppId = encodeURIComponent(appId || "1089");
  const endpoints = [
    "wss://api.derivws.com/trading/v1/options/ws/public",
    `wss://ws.derivws.com/websockets/v3?app_id=${safeAppId}`,
    `wss://ws.binaryws.com/websockets/v3?app_id=${safeAppId}`,
  ];

  let lastErr: Error | null = null;
  for (const wsUrl of endpoints) {
    try {
      return await new Promise<RiseFallMarketSignal[]>((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        let opened = false;
        const ltfMap = new Map<string, RiseFallCandle[]>();
        const htfMap = new Map<string, RiseFallCandle[]>();
        const expected =
          ALL_RISE_FALL_MARKETS.length * (sameGranularity ? 1 : 2);
        let received = 0;

        const finish = () => {
          clearTimeout(timer);
          ws.close();
          const signals: RiseFallMarketSignal[] = [];
          for (const meta of ALL_RISE_FALL_MARKETS) {
            const candles = ltfMap.get(meta.symbol);
            if (candles && candles.length >= 10) {
              const htfCandles = sameGranularity
                ? candles
                : htfMap.get(meta.symbol);
              const htfCtx = htfCandles
                ? buildHtfContextFromCandles(meta, htfCandles, htfPlan)
                : undefined;
              signals.push(
                evaluateRiseFallFromCandles(
                  meta,
                  candles,
                  "custom",
                  duration,
                  htfCtx
                )
              );
            }
          }
          resolve(rankRiseFallSignals(signals));
        };

        const timer = setTimeout(() => {
          if (!opened) {
            ws.close();
            reject(new Error("Deriv candle WebSocket timeout"));
            return;
          }
          finish();
        }, 14_000);

        ws.onopen = () => {
          opened = true;
          ALL_RISE_FALL_MARKETS.forEach((m, idx) => {
            setTimeout(() => {
              if (ws.readyState !== WebSocket.OPEN) return;
              ws.send(
                JSON.stringify({
                  ticks_history: m.symbol,
                  adjust_start_time: 1,
                  count: plan.candleCount,
                  end: "latest",
                  style: "candles",
                  granularity: plan.granularitySec,
                })
              );
              if (!sameGranularity) {
                ws.send(
                  JSON.stringify({
                    ticks_history: m.symbol,
                    adjust_start_time: 1,
                    count: htfPlan.candleCount,
                    end: "latest",
                    style: "candles",
                    granularity: htfPlan.granularitySec,
                  })
                );
              }
            }, idx * 80);
          });
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as {
              echo_req?: { ticks_history?: string; granularity?: number };
              candles?: RiseFallCandle[];
              error?: { message?: string };
            };
            const sym = msg.echo_req?.ticks_history;
            const gran = msg.echo_req?.granularity;
            if (!sym) return;
            received++;
            if (Array.isArray(msg.candles)) {
              if (gran === plan.granularitySec) {
                ltfMap.set(sym, msg.candles);
              } else if (gran === htfPlan.granularitySec) {
                htfMap.set(sym, msg.candles);
              }
            }
            if (received >= expected) {
              finish();
            }
          } catch {
            // ignore
          }
        };

        ws.onerror = () => {
          clearTimeout(timer);
          if (!opened) reject(new Error("WebSocket handshake failed"));
          else finish();
        };
      });
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr ?? new Error("Unable to fetch candle signals");
}

/**
 * Fetches extended historical ticks (for Tick durations) or candles (for Minute/Hour durations)
 * for a specific market and computes how many times the current signal setup occurred & won in the past.
 */
export async function analyzeHistoricalSignalOccurrences(
  targetSignal: RiseFallMarketSignal,
  durationValue: number,
  durationUnit: DurationUnit,
  appId = "1089"
): Promise<HistoricalPatternStats> {
  const plan = resolveCandlePlan(durationValue, durationUnit);
  const meta = MARKET_MAP[targetSignal.symbol] ?? {
    symbol: targetSignal.symbol,
    name: targetSignal.marketName,
    nameSi: targetSignal.marketNameSi,
    group: targetSignal.group,
    defaultPipSize: 2,
  };

  const safeAppId = encodeURIComponent(appId || "1089");
  const endpoints = [
    "wss://api.derivws.com/trading/v1/options/ws/public",
    `wss://ws.derivws.com/websockets/v3?app_id=${safeAppId}`,
    `wss://ws.binaryws.com/websockets/v3?app_id=${safeAppId}`,
  ];

  const isTicks = durationUnit === "t";
  const count = isTicks ? 1200 : 400;

  let lastErr: Error | null = null;
  for (const wsUrl of endpoints) {
    try {
      const series = await new Promise<{ epoch: number; close: number }[]>(
        (resolve, reject) => {
          const ws = new WebSocket(wsUrl);
          const timer = setTimeout(() => {
            ws.close();
            reject(new Error("Historical pattern fetch timeout"));
          }, 12_000);

          ws.onopen = () => {
            ws.send(
              JSON.stringify(
                isTicks
                  ? {
                      ticks_history: targetSignal.symbol,
                      adjust_start_time: 1,
                      count,
                      end: "latest",
                      style: "ticks",
                    }
                  : {
                      ticks_history: targetSignal.symbol,
                      adjust_start_time: 1,
                      count,
                      end: "latest",
                      style: "candles",
                      granularity: plan.granularitySec,
                    }
              )
            );
          };

          ws.onmessage = (ev) => {
            try {
              const msg = JSON.parse(String(ev.data)) as {
                error?: { message?: string };
                candles?: RiseFallCandle[];
                history?: { prices?: number[]; times?: number[] };
              };
              if (msg.error) {
                clearTimeout(timer);
                ws.close();
                reject(new Error(msg.error.message || "Deriv API error"));
                return;
              }
              if (Array.isArray(msg.candles)) {
                clearTimeout(timer);
                ws.close();
                resolve(
                  msg.candles.map((c) => ({ epoch: c.epoch, close: c.close }))
                );
                return;
              }
              if (msg.history?.prices && msg.history?.times) {
                clearTimeout(timer);
                ws.close();
                const out: { epoch: number; close: number }[] = [];
                for (let i = 0; i < msg.history.prices.length; i++) {
                  out.push({
                    epoch: msg.history.times[i] ?? i,
                    close: msg.history.prices[i],
                  });
                }
                resolve(out);
              }
            } catch (err) {
              clearTimeout(timer);
              ws.close();
              reject(err instanceof Error ? err : new Error("Invalid data"));
            }
          };

          ws.onerror = () => {
            clearTimeout(timer);
            reject(new Error("WebSocket handshake failed"));
          };
        }
      );

      return findHistoricalRiseFallMatches({
        targetSignal,
        meta,
        series,
        lookaheadSteps: plan.lookaheadSteps,
        durationLabel: plan.labelEn,
      });
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr ?? new Error("Unable to fetch historical pattern matches");
}

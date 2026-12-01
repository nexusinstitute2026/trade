import WebSocket from "ws";
import { MARKETS, MarketStore, type TickPoint } from "@profithub/shared";

type TickListener = (symbol: string, tick: TickPoint) => void;

export class DerivClient {
  private ws: WebSocket | null = null;
  private readonly appId: string;
  private readonly endpoints: string[];
  private endpointIndex = 0;
  private readonly store: MarketStore;
  private reconnectAttempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private connected = false;
  private readonly listeners = new Set<TickListener>();

  constructor(store: MarketStore, appId = "1089", customWsUrl?: string) {
    this.store = store;
    this.appId = appId;
    const defaults = [
      "wss://api.derivws.com/trading/v1/options/ws/public",
      `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(this.appId)}`,
      `wss://ws.binaryws.com/websockets/v3?app_id=${encodeURIComponent(this.appId)}`,
    ];
    this.endpoints = customWsUrl?.trim()
      ? [customWsUrl.trim(), ...defaults]
      : defaults;
  }

  isConnected(): boolean {
    return this.connected;
  }

  onTick(listener: TickListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.connected = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = null;
    }
  }

  private connect(): void {
    if (this.stopped) return;
    const url = this.endpoints[this.endpointIndex % this.endpoints.length];
    let opened = false;
    const ws = new WebSocket(url, {
      headers: {
        Origin: "https://app.deriv.com",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      },
    });
    this.ws = ws;

    ws.on("open", () => {
      opened = true;
      this.connected = true;
      this.reconnectAttempt = 0;
      console.log(`[DerivClient] Connected to ${url}`);
      this.subscribeAllMarkets();

      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ ping: 1 }));
        }
      }, 25000);
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          msg_type?: string;
          error?: { code?: string; message?: string };
          echo_req?: { ticks_history?: string };
          pip_size?: number;
          history?: { prices?: number[]; times?: number[] };
          tick?: {
            symbol?: string;
            quote?: number;
            epoch?: number;
            pip_size?: number;
          };
        };

        if (msg.error) {
          if (msg.error.code !== "AlreadySubscribed") {
            console.warn(
              `[DerivClient] API warning (${msg.echo_req?.ticks_history ?? "unknown"}): ${msg.error.message}`
            );
          }
          return;
        }

        if (msg.msg_type === "history" && msg.history && msg.echo_req?.ticks_history) {
          const symbol = msg.echo_req.ticks_history;
          const prices = msg.history.prices ?? [];
          const times = msg.history.times ?? [];
          this.store.ingestHistory(symbol, prices, times, msg.pip_size);
          return;
        }

        if (msg.msg_type === "tick" && msg.tick?.symbol && typeof msg.tick.quote === "number") {
          const tick = this.store.ingestTickFast(
            msg.tick.symbol,
            msg.tick.quote,
            msg.tick.epoch ?? Math.floor(Date.now() / 1000),
            msg.tick.pip_size
          );
          if (tick) {
            for (const listener of this.listeners) {
              listener(tick.symbol, tick);
            }
          }
        }
      } catch (err) {
        console.error("[DerivClient] Failed to parse message:", err);
      }
    });

    ws.on("close", () => {
      this.connected = false;
      if (this.pingTimer) clearInterval(this.pingTimer);
      if (!opened && this.endpoints.length > 1) {
        this.endpointIndex = (this.endpointIndex + 1) % this.endpoints.length;
      }
      if (!this.stopped) {
        this.scheduleReconnect();
      }
    });

    ws.on("error", (err) => {
      console.error("[DerivClient] WebSocket error:", err.message);
    });
  }

  private subscribeAllMarkets(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    // Stagger requests gently to respect Deriv rate limits
    MARKETS.forEach((market, idx) => {
      setTimeout(() => {
        if (this.ws?.readyState !== WebSocket.OPEN) return;
        this.ws.send(
          JSON.stringify({
            ticks_history: market.symbol,
            adjust_start_time: 1,
            count: 250,
            end: "latest",
            style: "ticks",
            subscribe: 1,
          })
        );
      }, idx * 75);
    });
  }

  private scheduleReconnect(): void {
    const delayMs = Math.min(30000, 1000 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt++;
    console.log(`[DerivClient] Reconnecting in ${delayMs}ms...`);
    this.reconnectTimer = setTimeout(() => this.connect(), delayMs);
  }
}

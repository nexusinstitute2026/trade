import { computeDigitMetrics } from "./DigitMetrics";
import { computePriceMetrics } from "./PriceMetrics";
import { RingBuffer } from "./RingBuffer";
import { extractLastDigit, MARKET_MAP, MARKETS } from "./symbols";
import type { MarketSnapshot, TickPoint } from "./types";

export class MarketStore {
  private readonly buffers = new Map<string, RingBuffer<TickPoint>>();
  private readonly snapshots = new Map<string, MarketSnapshot>();
  private readonly dirtySymbols = new Set<string>();
  private readonly warmUpThreshold: number;
  private version = 0;

  constructor(capacity = 300, warmUpThreshold = 50) {
    this.warmUpThreshold = warmUpThreshold;
    for (const market of MARKETS) {
      this.buffers.set(market.symbol, new RingBuffer<TickPoint>(capacity));
    }
  }

  getVersion(): number {
    return this.version;
  }

  /**
   * High-frequency tick ingestion: appends to ring buffer and marks symbol dirty
   * without recalculating full Bollinger/ADX/RSI until snapshot is read.
   */
  ingestTickFast(
    symbol: string,
    quote: number,
    epoch: number,
    pipSize?: number
  ): TickPoint | null {
    const meta = MARKET_MAP[symbol];
    if (!meta) return null;

    let buf = this.buffers.get(symbol);
    if (!buf) {
      buf = new RingBuffer<TickPoint>(300);
      this.buffers.set(symbol, buf);
    }

    const resolvedPipSize = pipSize ?? meta.defaultPipSize;
    const tick: TickPoint = {
      symbol,
      quote,
      epoch,
      pipSize: resolvedPipSize,
      lastDigit: extractLastDigit(quote, resolvedPipSize),
    };

    buf.push(tick);
    this.dirtySymbols.add(symbol);
    this.version++;
    return tick;
  }

  ingestTick(
    symbol: string,
    quote: number,
    epoch: number,
    pipSize?: number
  ): MarketSnapshot | null {
    const tick = this.ingestTickFast(symbol, quote, epoch, pipSize);
    if (!tick) return null;
    return this.recompute(symbol);
  }

  ingestHistory(
    symbol: string,
    prices: readonly number[],
    times: readonly number[],
    pipSize?: number
  ): MarketSnapshot | null {
    const meta = MARKET_MAP[symbol];
    if (!meta) return null;

    const buf = new RingBuffer<TickPoint>(300);
    this.buffers.set(symbol, buf);

    const resolvedPipSize = pipSize ?? meta.defaultPipSize;
    const len = Math.min(prices.length, times.length);
    for (let i = 0; i < len; i++) {
      const quote = prices[i];
      const epoch = times[i];
      if (!Number.isFinite(quote)) continue;
      buf.push({
        symbol,
        quote,
        epoch,
        pipSize: resolvedPipSize,
        lastDigit: extractLastDigit(quote, resolvedPipSize),
      });
    }

    return this.recompute(symbol);
  }

  private recompute(symbol: string): MarketSnapshot | null {
    const meta = MARKET_MAP[symbol];
    const buf = this.buffers.get(symbol);
    if (!meta || !buf) return null;

    const ticks = buf.toArray();
    const price = computePriceMetrics(symbol, ticks);
    const digits = computeDigitMetrics(symbol, ticks);

    const snapshot: MarketSnapshot = {
      symbol,
      name: meta.name,
      nameSi: meta.nameSi,
      group: meta.group,
      updatedAt: Date.now(),
      warmedUp: ticks.length >= this.warmUpThreshold,
      tickCount: ticks.length,
      price,
      digits,
    };

    this.dirtySymbols.delete(symbol);
    this.snapshots.set(symbol, snapshot);
    return snapshot;
  }

  recomputeDirty(): number {
    let count = 0;
    for (const symbol of this.dirtySymbols) {
      this.recompute(symbol);
      count++;
    }
    this.dirtySymbols.clear();
    return count;
  }

  getSnapshot(symbol: string): MarketSnapshot | undefined {
    if (this.dirtySymbols.has(symbol)) {
      this.recompute(symbol);
    }
    return this.snapshots.get(symbol);
  }

  getAllSnapshots(): MarketSnapshot[] {
    if (this.dirtySymbols.size > 0) {
      this.recomputeDirty();
    }
    return Array.from(this.snapshots.values());
  }

  getWarmedUpCount(): number {
    if (this.dirtySymbols.size > 0) {
      this.recomputeDirty();
    }
    let count = 0;
    for (const s of this.snapshots.values()) {
      if (s.warmedUp) count++;
    }
    return count;
  }
}

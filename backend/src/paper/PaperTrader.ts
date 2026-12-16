import type {
  AIRecommendation,
  BotPerformanceSummary,
  MarketSnapshot,
  PaperTrade,
  TickPoint,
} from "@profithub/shared";
import { computeRiseFallPaperStats } from "@profithub/shared";
import { FirebaseStore } from "./FirebaseStore";

function payoutMultiplier(contractType: string): number {
  switch (contractType) {
    case "DIGITDIFF":
      return 0.095; // ~9.5% net profit
    case "DIGITMATCH":
      return 8.0; // ~800% net profit
    case "DIGITOVER":
    case "DIGITUNDER":
      return 0.4; // blended Over2/Under7 ~40%
    case "DIGITEVEN":
    case "DIGITODD":
      return 0.95;
    case "ACCU":
      return 0.05; // 5 ticks at 1% growth
    case "CALL":
    case "PUT":
    default:
      return 0.95;
  }
}

function ticksRequiredToSettle(contractType: string): number {
  if (
    contractType === "DIGITDIFF" ||
    contractType === "DIGITMATCH" ||
    contractType === "DIGITOVER" ||
    contractType === "DIGITUNDER" ||
    contractType === "DIGITEVEN" ||
    contractType === "DIGITODD"
  ) {
    return 1;
  }
  return 5;
}

export class PaperTrader {
  private readonly store: FirebaseStore;
  private trades: PaperTrade[] = [];
  private readonly lastEntryAt = new Map<string, number>();
  private readonly cooldownMs = 30_000;

  constructor(store: FirebaseStore) {
    this.store = store;
  }

  async init(): Promise<void> {
    this.trades = await this.store.loadTrades(400);
  }

  maybeOpenFromRecommendation(
    rec: AIRecommendation,
    snapshot: MarketSnapshot | undefined
  ): PaperTrade | null {
    const top = rec.top_recommendation;
    if (!top || !snapshot) return null;
    if (top.confidence < 85) return null;
    if (top.status === "HOLD_NO_EDGE") return null;

    const key = `${top.bot_id}:${top.market_symbol}`;
    const now = Date.now();
    const prev = this.lastEntryAt.get(key) ?? 0;
    if (now - prev < this.cooldownMs) return null;

    // Avoid duplicate pending trade for the same bot+market
    const hasPending = this.trades.some(
      (t) =>
        t.status === "PENDING" &&
        t.bot_id === top.bot_id &&
        t.market_symbol === top.market_symbol
    );
    if (hasPending) return null;

    this.lastEntryAt.set(key, now);
    const contractType = top.suggested_settings.contract_type ?? "CALL";

    const trade: PaperTrade = {
      id: `pt_${now}_${Math.random().toString(36).slice(2, 7)}`,
      bot_id: top.bot_id,
      bot_name: top.bot_name,
      bot_category: top.bot_category,
      market_symbol: top.market_symbol,
      market_name: top.market_name,
      contract_type: contractType,
      prediction_digit: top.suggested_settings.prediction_digit ?? top.target_digit,
      signal_direction: top.suggested_settings.signal_direction ?? top.signal,
      entry_quote: snapshot.price.lastPrice,
      confidence: top.confidence,
      stake_usd: top.suggested_settings.suggested_stake_usd || 1,
      pnl_usd: 0,
      status: "PENDING",
      ticks_to_settle: ticksRequiredToSettle(contractType),
      ticks_elapsed: 0,
      created_at: new Date().toISOString(),
    };

    this.trades.push(trade);
    if (this.trades.length > 500) {
      this.trades = this.trades.slice(-500);
    }

    void this.store.saveTrade(trade);
    this.store.saveLocalSnapshot(this.trades);
    return trade;
  }

  onTick(symbol: string, tick: TickPoint, snapshot?: MarketSnapshot): void {
    let changed = false;

    for (const trade of this.trades) {
      if (trade.status !== "PENDING" || trade.market_symbol !== symbol) continue;

      trade.ticks_elapsed += 1;

      // Accumulator knockout check on every tick
      if (trade.contract_type === "ACCU" && snapshot) {
        const ret =
          trade.entry_quote !== 0
            ? Math.abs(tick.quote - trade.entry_quote) / trade.entry_quote
            : 0;
        if (snapshot.price.returnStdDev > 0 && ret > snapshot.price.returnStdDev * 3.5) {
          trade.status = "LOSS";
          trade.exit_quote = tick.quote;
          trade.exit_digit = tick.lastDigit;
          trade.pnl_usd = -trade.stake_usd;
          trade.settled_at = new Date().toISOString();
          changed = true;
          void this.store.saveTrade(trade);
          continue;
        }
      }

      if (trade.ticks_elapsed >= trade.ticks_to_settle) {
        const won = this.evaluateOutcome(trade, tick);
        trade.status = won ? "WIN" : "LOSS";
        trade.exit_quote = tick.quote;
        trade.exit_digit = tick.lastDigit;
        trade.pnl_usd = won
          ? Number((trade.stake_usd * payoutMultiplier(trade.contract_type)).toFixed(2))
          : -trade.stake_usd;
        trade.settled_at = new Date().toISOString();
        changed = true;
        void this.store.saveTrade(trade);
      }
    }

    if (changed) {
      this.store.saveLocalSnapshot(this.trades);
    }
  }

  private evaluateOutcome(trade: PaperTrade, tick: TickPoint): boolean {
    const d = tick.lastDigit;
    const pred = trade.prediction_digit ?? 2;

    switch (trade.contract_type) {
      case "DIGITDIFF":
        return d !== pred;
      case "DIGITMATCH":
        return d === pred;
      case "DIGITOVER":
        return d > pred;
      case "DIGITUNDER":
        return d < pred;
      case "DIGITEVEN":
        return d % 2 === 0;
      case "DIGITODD":
        return d % 2 !== 0;
      case "PUT":
        return tick.quote < trade.entry_quote;
      case "ACCU":
        return true;
      case "CALL":
      default:
        return tick.quote > trade.entry_quote;
    }
  }

  getStats(): {
    storageMode: "firebase" | "local_json";
    summaries: BotPerformanceSummary[];
    recentTrades: PaperTrade[];
    riseFall: ReturnType<typeof computeRiseFallPaperStats>;
  } {
    const map = new Map<string, PaperTrade[]>();
    for (const t of this.trades) {
      const list = map.get(t.bot_id) ?? [];
      list.push(t);
      map.set(t.bot_id, list);
    }

    const summaries: BotPerformanceSummary[] = [];
    for (const [botId, list] of map.entries()) {
      let wins = 0;
      let losses = 0;
      let pending = 0;
      let curConsecLoss = 0;
      let maxConsecLoss = 0;
      let equity = 0;
      let peak = 0;
      let maxDd = 0;
      let confSum = 0;

      for (const t of list) {
        confSum += t.confidence;
        if (t.status === "PENDING") {
          pending++;
          continue;
        }
        if (t.status === "WIN") {
          wins++;
          curConsecLoss = 0;
        } else {
          losses++;
          curConsecLoss++;
          if (curConsecLoss > maxConsecLoss) maxConsecLoss = curConsecLoss;
        }
        equity += t.pnl_usd;
        if (equity > peak) peak = equity;
        const dd = peak - equity;
        if (dd > maxDd) maxDd = dd;
      }

      const settled = wins + losses;
      const latest = list[list.length - 1];
      summaries.push({
        bot_id: botId,
        bot_name: latest.bot_name,
        bot_category: latest.bot_category,
        total_trades: list.length,
        wins,
        losses,
        pending,
        win_rate_pct: settled > 0 ? Number(((wins / settled) * 100).toFixed(1)) : 0,
        max_consecutive_losses: maxConsecLoss,
        max_drawdown_usd: Number(maxDd.toFixed(2)),
        net_pnl_usd: Number(equity.toFixed(2)),
        avg_confidence: Number((confSum / list.length).toFixed(1)),
        last_trade_at: latest.created_at,
      });
    }

    summaries.sort((a, b) => b.total_trades - a.total_trades);
    return {
      storageMode: this.store.getStorageMode(),
      summaries,
      recentTrades: this.trades.slice(-40).reverse(),
      riseFall: computeRiseFallPaperStats(this.trades),
    };
  }
}

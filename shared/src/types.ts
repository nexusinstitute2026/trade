export type RiskMode = "SAFE" | "BALANCED" | "AGGRESSIVE";

export type LanguageCode = "en" | "si";

export type BotCategory =
  | "ACCUMULATOR"
  | "RISE_FALL"
  | "HIGHER_LOWER"
  | "OVER_UNDER"
  | "EVEN_ODD"
  | "MATCHES_DIFFERS"
  | "MIXED_ADAPTIVE";

export type RiskTier =
  | "LOW"
  | "LOW_MEDIUM"
  | "MEDIUM"
  | "MEDIUM_HIGH"
  | "HIGH"
  | "EXTREME";

export type AnalysisType = "PRICE_ACTION" | "LAST_DIGIT" | "HYBRID";

export type BotStatus = "READY" | "BUILDING" | "AVOID";

export type AIActionStatus =
  | "RUN_BOT"
  | "WAIT_FOR_TRIGGER"
  | "HOLD_NO_EDGE"
  | "QUANT_ONLY";

export type AIProviderId =
  | "gemini"
  | "openai"
  | "openrouter"
  | "groq"
  | "anthropic";

export interface AIProviderEntry {
  provider: AIProviderId;
  enabled: boolean;
  apiKey: string;
  model: string;
}

export interface TickPoint {
  symbol: string;
  quote: number;
  epoch: number;
  pipSize: number;
  lastDigit: number;
}

export interface MarketMeta {
  symbol: string;
  name: string;
  nameSi: string;
  group:
    | "VOLATILITY_STANDARD"
    | "VOLATILITY_1S"
    | "JUMP"
    | "STEP"
    | "BOOM_CRASH";
  defaultPipSize: number;
}

export interface PriceState {
  symbol: string;
  lastPrice: number;
  tickCount: number;
  ema9: number;
  ema21: number;
  ema50: number;
  emaAlignment: "BULLISH" | "BEARISH" | "MIXED";
  macd: number;
  macdSignal: number;
  macdHistogram: number;
  macdSlope: "UP" | "DOWN" | "FLAT";
  adx: number;
  rsi: number;
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  bbPosition: "INSIDE" | "UPPER_TOUCH" | "LOWER_TOUCH" | "OUTSIDE";
  bbWidth: number;
  returnStdDev: number;
  spikeCount60: number;
  lrAngle: number;
  regime:
    | "STRONG_UPTREND"
    | "STRONG_DOWNTREND"
    | "SIDEWAYS_CHOPPY"
    | "STABLE_RANGE"
    | "VOLATILE";
  recentPrices: number[];
  recentUpperBand: number[];
  recentMiddleBand: number[];
  recentLowerBand: number[];
}

export interface DigitWindow {
  windowSize: number;
  sampleCount: number;
  freq: Record<number, number>; // 0-9 -> 0.0 to 1.0
  counts: Record<number, number>; // 0-9 -> raw integer count
  hottestDigit: number;
  hottestPct: number;
  coldestDigit: number;
  coldestPct: number;
  evenPct: number;
  oddPct: number;
  parityImbalance: number; // |evenPct - 0.5| * 2 -> 0..1
  overHitRate: {
    0: number;
    1: number;
    2: number;
    3: number;
  };
  underHitRate: {
    6: number;
    7: number;
    8: number;
    9: number;
  };
  tailCompare: {
    low12: number; // % of digits 1 or 2
    high89: number; // % of digits 8 or 9
  };
}

export interface DigitState {
  symbol: string;
  lastDigit: number;
  recentDigits: number[]; // newest at end, up to 30
  windows: {
    w30: DigitWindow;
    w50: DigitWindow;
    w100: DigitWindow;
  };
  consecutiveParityStreak: {
    parity: "EVEN" | "ODD";
    length: number;
  };
  consecutiveDigitStreak: {
    digit: number;
    length: number;
  };
  repeatRate: number; // % of consecutive identical digits in last 60 ticks
  tripleRepeatRate: number; // % of 3 consecutive identical digits in last 100 ticks
  distributionEntropy: number; // 0..1 normalized Shannon entropy
}

export interface MarketSnapshot {
  symbol: string;
  name: string;
  nameSi: string;
  group: MarketMeta["group"];
  updatedAt: number;
  warmedUp: boolean;
  tickCount: number;
  price: PriceState;
  digits: DigitState;
}

export interface BotDefinition {
  id: string;
  catalog_number: string;
  name: string;
  category: BotCategory;
  contract_types: string[];
  analysis_type: AnalysisType;
  target_markets: string[];
  target_market_label: string;
  entry_conditions: {
    summary: string;
    triggers: string[];
    ideal_regime: string;
    avoid_regime: string;
    min_window_ticks: number;
  };
  martingale: {
    type: string;
    multiplier_note: string;
    risk_tier: RiskTier;
    min_recommended_balance_usd: number;
    warning: string | null;
  };
  compatible_risk_modes: RiskMode[];
  enabled?: boolean;
  favorite?: boolean;
  custom?: boolean;
  xml_verified?: boolean;
  xml_file?: string;
  xml_params?: {
    growth_rate?: string;
    default_prediction?: number;
    recovery_prediction?: number;
    martingale_multiplier?: number;
    martingale_split?: number;
    take_profit_usd?: number;
    stop_loss_usd?: number;
  };
}

export interface BotsCatalogFile {
  schema_version: string;
  source: string;
  total_bots: number;
  risk_tier_definitions: Record<string, string>;
  market_groups: Record<string, string[]>;
  bots: BotDefinition[];
}

export interface TriggerEvaluation {
  tag: string;
  labelEn: string;
  labelSi: string;
  satisfied: boolean;
  score: number; // 0..1
  detail: string;
}

export interface SuggestedSettings {
  growth_rate?: string;
  stake_percent_of_balance: string;
  suggested_stake_usd: number;
  take_profit_ticks?: number;
  stop_loss_rule: string;
  contract_type?: string;
  prediction_digit?: number;
  signal_direction?: "CALL" | "PUT";
}

export interface ScoredBotMatch {
  bot: BotDefinition;
  marketSymbol: string;
  marketName: string;
  marketNameSi: string;
  rawScore: number; // 0-100
  finalScore: number; // 0-100 after risk/priority adjustments
  status: BotStatus;
  filteredOut: boolean;
  filterReason?: string;
  highDrawdownWarning: string | null;
  triggers: TriggerEvaluation[];
  suggestedSettings: SuggestedSettings;
  rationaleEn: string;
  rationaleSi: string;
}

export interface AlternativeRecommendation {
  bot_id: string;
  bot_name: string;
  bot_category: BotCategory;
  market_symbol: string;
  market_name: string;
  confidence: number;
  risk_badge: RiskTier;
  target_digit?: number;
  signal?: "CALL" | "PUT";
  rationale: string;
  rationale_si: string;
}

export interface AIRecommendation {
  timestamp: string;
  provider_used: AIProviderId | "quant_fallback";
  model_used: string;
  user_risk_mode: RiskMode;
  top_recommendation: {
    status: AIActionStatus;
    bot_id: string;
    bot_name: string;
    bot_category: BotCategory;
    market_symbol: string;
    market_name: string;
    confidence: number;
    risk_badge: RiskTier;
    target_digit?: number;
    signal?: "CALL" | "PUT";
    suggested_settings: SuggestedSettings;
    rationale: string;
    rationale_si: string;
  } | null;
  alternatives: AlternativeRecommendation[];
  avoid_warnings: string[];
  avoid_warnings_si: string[];
}

export type SessionStatus = "ACTIVE" | "PROFIT_TARGET_HIT" | "LOSS_LIMIT_HIT";

export interface UserConfig {
  balanceUsd: number;
  riskMode: RiskMode;
  categoryFilter: "ALL" | BotCategory;
  language: LanguageCode;
  soundAlerts: boolean;
  dailyProfitTargetUsd?: number;
  dailyLossLimitUsd?: number;
}

export interface PaperTrade {
  id: string;
  bot_id: string;
  bot_name: string;
  bot_category: BotCategory;
  market_symbol: string;
  market_name: string;
  contract_type: string;
  prediction_digit?: number;
  signal_direction?: "CALL" | "PUT";
  entry_quote: number;
  exit_quote?: number;
  exit_digit?: number;
  confidence: number;
  stake_usd: number;
  pnl_usd: number;
  status: "PENDING" | "WIN" | "LOSS";
  ticks_to_settle: number;
  ticks_elapsed: number;
  created_at: string;
  settled_at?: string;
}

export interface BotPerformanceSummary {
  bot_id: string;
  bot_name: string;
  bot_category: BotCategory;
  total_trades: number;
  wins: number;
  losses: number;
  pending: number;
  win_rate_pct: number;
  max_consecutive_losses: number;
  max_drawdown_usd: number;
  net_pnl_usd: number;
  avg_confidence: number;
  last_trade_at: string;
}

export interface RiseFallPaperStats {
  /** CALL/PUT paper trades in the loaded window. */
  totalTrades: number;
  settledTrades: number;
  wins: number;
  losses: number;
  pending: number;
  /** Actual settled win rate %, or null when nothing has settled. */
  winRatePct: number | null;
  netPnlUsd: number;
  /** Average payout per $1 stake implied by winning trades. */
  avgPayout: number;
  /** True when avgPayout is the typical 1.88 reference, not measured. */
  payoutIsAssumed: boolean;
  /** Win rate needed just to break even at avgPayout (1/payout). */
  breakevenWinRatePct: number;
  /** True below 100 settled trades: not enough data to judge. */
  sampleTooSmall: boolean;
  /** All paper trades (every contract type) in the loaded window. */
  windowTrades: number;
}

import type { CrashPumpPrediction } from "./CrashPumpPredictor";
import type { OverUnderMarketSignal } from "./OverUnderAnalyzer";
import type { RiseFallMarketSignal } from "./RiseFallAnalyzer";

export interface StreamPayload {
  type: "snapshot";
  timestamp: number;
  derivConnected: boolean;
  marketsWarmedUp: number;
  totalMarkets: number;
  recommendation: AIRecommendation;
  aiErrors?: string[];
  crashPumpAlerts?: CrashPumpPrediction[];
  riseFallSignals?: RiseFallMarketSignal[];
  overUnderSignals?: OverUnderMarketSignal[];
  leaderboard: ScoredBotMatch[];
  marketSummaries: Record<string, {
    symbol: string;
    lastPrice: number;
    lastDigit: number;
    tickCount: number;
    warmedUp: boolean;
    regime: PriceState["regime"];
    adx: number;
    rsi: number;
    evenPct50: number;
    coldestDigit30: number;
    coldestPct30: number;
  }>;
  paperStats: {
    storageMode: "firebase" | "local_json" | "browser_memory";
    summaries: BotPerformanceSummary[];
    recentTrades: PaperTrade[];
    riseFall?: RiseFallPaperStats;
  };
}

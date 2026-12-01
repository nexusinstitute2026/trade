import type {
  AIActionStatus,
  AIProviderId,
  AIRecommendation,
  MarketSnapshot,
  RiskMode,
  ScoredBotMatch,
} from "./types";

export function buildQuantFallbackRecommendation(
  leaderboard: readonly ScoredBotMatch[],
  riskMode: RiskMode,
  provider: AIProviderId | "quant_fallback" = "quant_fallback",
  model = "layer1-quant-engine"
): AIRecommendation {
  const eligible = leaderboard.filter((item) => !item.filteredOut);
  const top = eligible[0] ?? leaderboard[0] ?? null;
  const alternatives = eligible.slice(1, 4);

  const avoidWarnings = leaderboard
    .filter((item) => item.highDrawdownWarning || item.status === "AVOID")
    .slice(0, 4)
    .map((item) =>
      item.highDrawdownWarning
        ? item.highDrawdownWarning
        : `Avoid ${item.bot.catalog_number} ${item.bot.name} on ${item.marketName} (${item.filterReason ?? `score ${item.finalScore}%`}).`
    );

  const avoidWarningsSi = leaderboard
    .filter((item) => item.highDrawdownWarning || item.status === "AVOID")
    .slice(0, 4)
    .map((item) =>
      item.highDrawdownWarning
        ? `අධික අවදානම් අනතුරු ඇඟවීම: ${item.bot.name} (${item.bot.martingale.type}) සඳහා ශේෂය ප්‍රමාණවත් නොවේ.`
        : `${item.marketNameSi} හි ${item.bot.name} දැනට මඟහරින්න (ලකුණු ${item.finalScore}%).`
    );

  if (!top) {
    return {
      timestamp: new Date().toISOString(),
      provider_used: provider,
      model_used: model,
      user_risk_mode: riskMode,
      top_recommendation: null,
      alternatives: [],
      avoid_warnings: avoidWarnings,
      avoid_warnings_si: avoidWarningsSi,
    };
  }

  let status: AIActionStatus = "QUANT_ONLY";
  if (provider === "quant_fallback") {
    status =
      top.filteredOut || top.finalScore < 55
        ? "HOLD_NO_EDGE"
        : top.finalScore >= 75
          ? "RUN_BOT"
          : "WAIT_FOR_TRIGGER";
  }

  return {
    timestamp: new Date().toISOString(),
    provider_used: provider,
    model_used: model,
    user_risk_mode: riskMode,
    top_recommendation: {
      status,
      bot_id: top.bot.id,
      bot_name: `${top.bot.catalog_number} ${top.bot.name}`,
      bot_category: top.bot.category,
      market_symbol: top.marketSymbol,
      market_name: top.marketName,
      confidence: top.finalScore,
      risk_badge: top.bot.martingale.risk_tier,
      target_digit: top.suggestedSettings.prediction_digit,
      signal: top.suggestedSettings.signal_direction,
      suggested_settings: top.suggestedSettings,
      rationale: top.rationaleEn,
      rationale_si: top.rationaleSi,
    },
    alternatives: alternatives.map((alt) => ({
      bot_id: alt.bot.id,
      bot_name: `${alt.bot.catalog_number} ${alt.bot.name}`,
      bot_category: alt.bot.category,
      market_symbol: alt.marketSymbol,
      market_name: alt.marketName,
      confidence: alt.finalScore,
      risk_badge: alt.bot.martingale.risk_tier,
      target_digit: alt.suggestedSettings.prediction_digit,
      signal: alt.suggestedSettings.signal_direction,
      rationale: alt.rationaleEn,
      rationale_si: alt.rationaleSi,
    })),
    avoid_warnings: avoidWarnings,
    avoid_warnings_si: avoidWarningsSi,
  };
}

export function buildAIPromptPayload(
  topPairs: readonly ScoredBotMatch[],
  snapshots: Map<string, MarketSnapshot>,
  balanceUsd: number,
  riskMode: RiskMode
): { systemPrompt: string; userPrompt: string } {
  const compactPairs = topPairs.slice(0, 5).map((p) => {
    const snap = snapshots.get(p.marketSymbol);
    return {
      bot_id: p.bot.id,
      bot_name: `${p.bot.catalog_number} ${p.bot.name}`,
      bot_category: p.bot.category,
      martingale: p.bot.martingale.type,
      risk_tier: p.bot.martingale.risk_tier,
      market_symbol: p.marketSymbol,
      market_name: p.marketName,
      quant_score: p.finalScore,
      suggested_settings: p.suggestedSettings,
      high_drawdown_warning: p.highDrawdownWarning,
      triggers: p.triggers.map((t) => ({
        tag: t.tag,
        satisfied: t.satisfied,
        detail: t.detail,
      })),
      live_metrics: snap
        ? {
            regime: snap.price.regime,
            adx: Number(snap.price.adx.toFixed(1)),
            rsi: Number(snap.price.rsi.toFixed(1)),
            bb_position: snap.price.bbPosition,
            spikes_60t: snap.price.spikeCount60,
            ema_alignment: snap.price.emaAlignment,
            coldest_30t: {
              digit: snap.digits.windows.w30.coldestDigit,
              pct: Number((snap.digits.windows.w30.coldestPct * 100).toFixed(1)),
            },
            even_pct_50t: Number((snap.digits.windows.w50.evenPct * 100).toFixed(1)),
            parity_streak: snap.digits.consecutiveParityStreak,
            over2_50t: Number((snap.digits.windows.w50.overHitRate[2] * 100).toFixed(1)),
            under7_50t: Number((snap.digits.windows.w50.underHitRate[7] * 100).toFixed(1)),
            repeat_rate_pct: Number((snap.digits.repeatRate * 100).toFixed(1)),
          }
        : null,
    };
  });

  const systemPrompt = `You are a quantitative validation assistant for Deriv Synthetic Markets & ProfitHub Bots.
Analyze the Top 5 (Market, Bot) candidate pairs and check for market traps (expanding volatility for Accumulators, overbought/oversold RSI traps for Rise/Fall, or clustered repeats for Differs).
Output ONLY valid JSON (no markdown fences) matching this exact structure:
{
  "status": "RUN_BOT" | "WAIT_FOR_TRIGGER" | "HOLD_NO_EDGE",
  "selected_bot_id": string,
  "selected_market_symbol": string,
  "confidence": number (0-100),
  "rationale_en": string (2 concise sentences explaining why this bot beats the alternatives right now, mentioning Demo Account testing),
  "rationale_si": string (Natural Sinhala translation of rationale_en),
  "avoid_warnings_en": string[],
  "avoid_warnings_si": string[]
}`;

  const userPrompt = JSON.stringify({
    user_balance_usd: balanceUsd,
    user_risk_mode: riskMode,
    candidates: compactPairs,
  });

  return { systemPrompt, userPrompt };
}

export function mergeAIValidationWithQuant(
  aiJsonText: string,
  leaderboard: readonly ScoredBotMatch[],
  riskMode: RiskMode,
  provider: AIProviderId,
  model: string
): AIRecommendation {
  const fallback = buildQuantFallbackRecommendation(
    leaderboard,
    riskMode,
    provider,
    model
  );

  try {
    const cleaned = aiJsonText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```\s*$/i, "")
      .trim();
    const parsed = JSON.parse(cleaned) as {
      status?: AIActionStatus;
      selected_bot_id?: string;
      selected_market_symbol?: string;
      confidence?: number;
      rationale_en?: string;
      rationale_si?: string;
      avoid_warnings_en?: string[];
      avoid_warnings_si?: string[];
    };

    const chosen =
      leaderboard.find(
        (m) =>
          !m.filteredOut &&
          m.bot.id === parsed.selected_bot_id &&
          m.marketSymbol === parsed.selected_market_symbol
      ) ??
      leaderboard.find((m) => !m.filteredOut && m.bot.id === parsed.selected_bot_id) ??
      leaderboard.find((m) => !m.filteredOut);

    if (!chosen || !fallback.top_recommendation) {
      return fallback;
    }

    const validStatuses: AIActionStatus[] = [
      "RUN_BOT",
      "WAIT_FOR_TRIGGER",
      "HOLD_NO_EDGE",
    ];
    const resolvedStatus: AIActionStatus =
      parsed.status && validStatuses.includes(parsed.status)
        ? parsed.status
        : fallback.top_recommendation.status;

    const resolvedConfidence =
      typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
        ? Math.max(0, Math.min(100, Math.round(parsed.confidence)))
        : chosen.finalScore;

    const alternatives = leaderboard
      .filter((m) => !m.filteredOut && m.bot.id !== chosen.bot.id)
      .slice(0, 3)
      .map((alt) => ({
        bot_id: alt.bot.id,
        bot_name: `${alt.bot.catalog_number} ${alt.bot.name}`,
        bot_category: alt.bot.category,
        market_symbol: alt.marketSymbol,
        market_name: alt.marketName,
        confidence: alt.finalScore,
        risk_badge: alt.bot.martingale.risk_tier,
        target_digit: alt.suggestedSettings.prediction_digit,
        signal: alt.suggestedSettings.signal_direction,
        rationale: alt.rationaleEn,
        rationale_si: alt.rationaleSi,
      }));

    return {
      timestamp: new Date().toISOString(),
      provider_used: provider,
      model_used: model,
      user_risk_mode: riskMode,
      top_recommendation: {
        status: resolvedStatus,
        bot_id: chosen.bot.id,
        bot_name: `${chosen.bot.catalog_number} ${chosen.bot.name}`,
        bot_category: chosen.bot.category,
        market_symbol: chosen.marketSymbol,
        market_name: chosen.marketName,
        confidence: resolvedConfidence,
        risk_badge: chosen.bot.martingale.risk_tier,
        target_digit: chosen.suggestedSettings.prediction_digit,
        signal: chosen.suggestedSettings.signal_direction,
        suggested_settings: chosen.suggestedSettings,
        rationale: parsed.rationale_en?.trim() || chosen.rationaleEn,
        rationale_si: parsed.rationale_si?.trim() || chosen.rationaleSi,
      },
      alternatives,
      avoid_warnings:
        Array.isArray(parsed.avoid_warnings_en) && parsed.avoid_warnings_en.length > 0
          ? parsed.avoid_warnings_en
          : fallback.avoid_warnings,
      avoid_warnings_si:
        Array.isArray(parsed.avoid_warnings_si) && parsed.avoid_warnings_si.length > 0
          ? parsed.avoid_warnings_si
          : fallback.avoid_warnings_si,
    };
  } catch {
    return fallback;
  }
}

import type { BotDefinition, RiskMode } from "./types";

export interface RiskEvaluation {
  allowed: boolean;
  filterReason?: string;
  highDrawdownWarning: string | null;
  safePriorityBonus: number;
  maxConsecutiveLossesSurvivable: number;
}

const SAFE_PRIORITY_IDS = new Set([
  "profithub_28", // Sniper (NONE)
  "profithub_24_2", // Killer V2.2 (NONE)
  "profithub_21", // Ultimate (HALF_STAKE_RECOVERY)
  "profithub_35", // Phoenix (THREE_STEP_RECOVERY)
]);

const MARTINGALE_MULTIPLIERS: Record<string, number> = {
  NONE: 1.0,
  TWO_STEP_STAKE: 1.5,
  HALF_STAKE_RECOVERY: 1.5,
  LOW_STEP_RECOVERY: 1.4,
  CONSERVATIVE_1_75X: 1.75,
  THREE_STEP_RECOVERY: 2.0,
  DELAYED_MARTINGALE: 1.8,
  DELAYED_CONFIGURABLE: 1.9,
  CONFIGURABLE: 2.0,
  BARRIER_SHIFT_RECOVERY: 1.85,
  CROSS_CONTRACT_RECOVERY: 1.9,
  ADAPTIVE_RECOVERY: 2.0,
  STANDARD_2X: 2.1,
  STANDARD_RECOVERY: 2.4,
  AGGRESSIVE_RECOVERY: 3.0,
  AGGRESSIVE_4X: 4.0,
  AGGRESSIVE_5X: 5.0,
  EXTREME_11X: 11.0,
  EXTREME_12X: 12.0,
};

/**
 * Estimates total capital needed to survive 5 consecutive losses with minimum
 * Deriv base stake ($0.35 for digits/rise-fall, $1 for Accu) or 1% of balance.
 */
function estimateFiveLossExposure(bot: BotDefinition, balanceUsd: number): number {
  const baseStake = Math.max(0.35, Math.min(balanceUsd * 0.01, 2));
  const mult = MARTINGALE_MULTIPLIERS[bot.martingale.type] ?? 2.1;

  if (mult <= 1.0) {
    return baseStake * 5;
  }

  // Delayed martingale holds flat stake for first 2 losses
  if (
    bot.martingale.type === "DELAYED_MARTINGALE" ||
    bot.martingale.type === "DELAYED_CONFIGURABLE"
  ) {
    return baseStake * (1 + 1 + mult + mult ** 2 + mult ** 3);
  }

  let total = 0;
  for (let i = 0; i < 5; i++) {
    total += baseStake * mult ** i;
  }
  return total;
}

function estimateSurvivableLosses(bot: BotDefinition, balanceUsd: number): number {
  const baseStake = Math.max(0.35, Math.min(balanceUsd * 0.01, 2));
  const mult = MARTINGALE_MULTIPLIERS[bot.martingale.type] ?? 2.1;
  let remaining = balanceUsd;
  let losses = 0;
  while (losses < 20) {
    const nextStake = baseStake * mult ** losses;
    if (remaining < nextStake) break;
    remaining -= nextStake;
    losses++;
  }
  return losses;
}

export function evaluateRiskGuardrail(
  bot: BotDefinition,
  balanceUsd: number,
  riskMode: RiskMode
): RiskEvaluation {
  const safeBonus =
    riskMode === "SAFE" && SAFE_PRIORITY_IDS.has(bot.id) ? 8 : 0;

  const mult = MARTINGALE_MULTIPLIERS[bot.martingale.type] ?? 2.1;
  const fiveLossCost = estimateFiveLossExposure(bot, balanceUsd);
  const survivable = estimateSurvivableLosses(bot, balanceUsd);

  let highDrawdownWarning: string | null = null;
  if (
    mult >= 4.0 ||
    bot.martingale.risk_tier === "HIGH" ||
    bot.martingale.risk_tier === "EXTREME"
  ) {
    if (balanceUsd < bot.martingale.min_recommended_balance_usd || balanceUsd < fiveLossCost) {
      highDrawdownWarning = `HIGH DRAWDOWN WARNING: ${bot.name} (${bot.martingale.type}) needs ~$${Math.ceil(
        Math.max(bot.martingale.min_recommended_balance_usd, fiveLossCost)
      )} to survive 5+ consecutive losses (current balance survives ~${survivable} losses).`;
    }
  } else if (balanceUsd < fiveLossCost) {
    highDrawdownWarning = `HIGH DRAWDOWN WARNING: Balance ($${balanceUsd.toFixed(
      0
    )}) can only sustain ~${survivable} consecutive recovery steps on ${bot.martingale.type}.`;
  }

  // Safe mode hard exclusions per PRD 3.3
  if (riskMode === "SAFE") {
    if (
      mult > 2.0 ||
      bot.martingale.type === "STANDARD_2X" ||
      bot.martingale.type === "AGGRESSIVE_4X" ||
      bot.martingale.type === "AGGRESSIVE_5X" ||
      bot.martingale.type === "EXTREME_11X" ||
      bot.martingale.type === "EXTREME_12X" ||
      bot.martingale.type === "AGGRESSIVE_RECOVERY"
    ) {
      return {
        allowed: false,
        filterReason: "Excluded in Safe Mode (martingale > 2x or un-capped recovery)",
        highDrawdownWarning,
        safePriorityBonus: 0,
        maxConsecutiveLossesSurvivable: survivable,
      };
    }

    if (!bot.compatible_risk_modes.includes("SAFE")) {
      return {
        allowed: false,
        filterReason: "Bot risk tier exceeds Safe Mode guardrail",
        highDrawdownWarning,
        safePriorityBonus: 0,
        maxConsecutiveLossesSurvivable: survivable,
      };
    }
  }

  if (riskMode === "BALANCED") {
    if (
      bot.martingale.type === "AGGRESSIVE_4X" ||
      bot.martingale.type === "AGGRESSIVE_5X" ||
      bot.martingale.type === "EXTREME_11X" ||
      bot.martingale.type === "EXTREME_12X" ||
      !bot.compatible_risk_modes.includes("BALANCED")
    ) {
      return {
        allowed: false,
        filterReason: "Excluded in Balanced Mode (Aggressive/Extreme martingale)",
        highDrawdownWarning,
        safePriorityBonus: 0,
        maxConsecutiveLossesSurvivable: survivable,
      };
    }
  }

  if (balanceUsd < bot.martingale.min_recommended_balance_usd && riskMode !== "AGGRESSIVE") {
    return {
      allowed: false,
      filterReason: `Minimum recommended balance is $${bot.martingale.min_recommended_balance_usd}`,
      highDrawdownWarning,
      safePriorityBonus: safeBonus,
      maxConsecutiveLossesSurvivable: survivable,
    };
  }

  return {
    allowed: true,
    highDrawdownWarning,
    safePriorityBonus: safeBonus,
    maxConsecutiveLossesSurvivable: survivable,
  };
}

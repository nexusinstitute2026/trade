import type { CrashPumpPrediction } from "./CrashPumpPredictor";
import type { RiseFallAIConfirmation } from "./MultiAIClient";
import type { RiseFallMarketSignal } from "./RiseFallAnalyzer";
import type { AIRecommendation } from "./types";

export interface TelegramAlertConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
  minConfidence: number;
}

export interface TelegramSendResult {
  ok: boolean;
  error?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Format a high-confidence AI/Quant recommendation into an HTML Telegram message.
 */
export function formatTelegramSignalMessage(rec: AIRecommendation): string | null {
  const top = rec.top_recommendation;
  if (!top) return null;

  const targetDigit =
    top.suggested_settings.prediction_digit ?? top.target_digit;
  const signalDir =
    top.suggested_settings.signal_direction ?? top.signal;
  const contractType = top.suggested_settings.contract_type;
  const growthRate = top.suggested_settings.growth_rate;

  const lines: string[] = [
    `🚨 <b>ProfitHub AI Signal Alert</b>`,
    ``,
    `🤖 <b>Bot:</b> ${escapeHtml(top.bot_name)} (${escapeHtml(top.bot_category)})`,
    `📊 <b>Market:</b> ${escapeHtml(top.market_name)} (<code>${escapeHtml(top.market_symbol)}</code>)`,
    `🎯 <b>Confidence:</b> <b>${top.confidence.toFixed(1)}%</b> · Risk: <b>${escapeHtml(top.risk_badge)}</b>`,
  ];

  if (contractType) {
    lines.push(`📝 <b>Contract:</b> <code>${escapeHtml(contractType)}</code>`);
  }
  if (typeof targetDigit === "number") {
    lines.push(`🔢 <b>Target Digit:</b> <b>${targetDigit}</b>`);
  }
  if (signalDir) {
    lines.push(`📈 <b>Direction:</b> <b>${escapeHtml(signalDir)}</b>`);
  }
  if (growthRate) {
    lines.push(`⚡ <b>Growth Rate:</b> <b>${escapeHtml(growthRate)}</b>`);
  }

  lines.push(
    `💵 <b>Suggested Stake:</b> $${top.suggested_settings.suggested_stake_usd.toFixed(2)} (${escapeHtml(top.suggested_settings.stake_percent_of_balance)})`,
    `🛑 <b>Stop Loss:</b> ${escapeHtml(top.suggested_settings.stop_loss_rule)}`,
    ``,
    `💡 <i>${escapeHtml(top.rationale)}</i>`,
    ``,
    `⚠️ <i>Test on Demo first. Live synthetic ticks are PRNG-based.</i>`
  );

  return lines.join("\n");
}

/**
 * Format a Crash / Dump or Pump / Breakout warning into an HTML Telegram alert.
 */
export function formatCrashPumpTelegramMessage(
  alert: CrashPumpPrediction,
  marketName: string
): string | null {
  if (
    alert.warningLevel !== "CRITICAL_DUMP_RISK" &&
    alert.warningLevel !== "HIGH_PUMP_CHANCE"
  ) {
    return null;
  }

  const isDump = alert.warningLevel === "CRITICAL_DUMP_RISK";
  const header = isDump
    ? `🚨 <b>CRITICAL DUMP / CRASH RISK</b>`
    : `🚀 <b>HIGH PUMP / BREAKOUT ALERT</b>`;
  const prob = isDump ? alert.probabilityDrop : alert.probabilityPump;

  const lines: string[] = [
    header,
    ``,
    `📊 <b>Market:</b> ${escapeHtml(marketName)} (<code>${escapeHtml(alert.symbol)}</code>)`,
    `📈 <b>Regime:</b> ${escapeHtml(alert.regime)}`,
    isDump
      ? `📉 <b>Drop Probability:</b> <b>${prob}%</b>`
      : `📈 <b>Pump Probability:</b> <b>${prob}%</b>`,
  ];

  if (alert.reasonsEn.length > 0) {
    lines.push(``);
    lines.push(`<b>Signals:</b>`);
    for (const r of alert.reasonsEn.slice(0, 3)) {
      lines.push(`• ${escapeHtml(r)}`);
    }
  }

  return lines.join("\n");
}

/**
 * Format a Groq-approved Rise & Fall signal for 24/7 Telegram alerts.
 */
export function formatRiseFallTelegramMessage(
  sig: RiseFallMarketSignal,
  ai: RiseFallAIConfirmation | null
): string {
  const arrow = sig.direction === "RISE" ? "📈" : "📉";
  const lines = [
    `${arrow} <b>ProfitHub 24/7 Rise &amp; Fall Signal</b>`,
    ``,
    `📊 <b>Market:</b> ${escapeHtml(sig.marketName)} (<code>${escapeHtml(sig.symbol)}</code>)`,
    `🎯 <b>Direction:</b> <b>${sig.direction} (${sig.contractType})</b>`,
    `⏱ <b>Duration:</b> ${sig.durationValue}${sig.durationUnit}`,
    `💪 <b>Strength:</b> <b>${sig.signalStrength10}/10</b> (~${sig.confidence}% est. confidence, not a win rate)`,
    `📉 <b>RSI:</b> ${sig.rsi.toFixed(1)} | <b>ADX:</b> ${sig.adx.toFixed(1)} | <b>EMA:</b> ${escapeHtml(sig.emaAlignment)}`,
  ];
  if (sig.htfSummary) {
    lines.push(`🧭 <b>MTF:</b> ${escapeHtml(sig.htfSummary)} (${sig.mtfConfirmed ? "Aligned" : "Conflict"})`);
  }
  if (ai) {
    lines.push(
      `🤖 <b>Groq AI Risk Officer:</b> <b>${ai.decision}</b> — <i>${escapeHtml(ai.reasonSi)}</i>`
    );
  }
  return lines.join("\n");
}

/**
 * Send a message via the Telegram Bot API.
 */
export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  htmlText: string
): Promise<TelegramSendResult> {
  const token = botToken.trim();
  const chat = chatId.trim();
  if (!token || !chat) {
    return { ok: false, error: "Bot Token and Chat ID are required." };
  }

  try {
    const res = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chat,
          text: htmlText,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
      }
    );

    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; description?: string }
      | null;

    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.description || `Telegram API HTTP ${res.status}`,
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error sending Telegram alert",
    };
  }
}

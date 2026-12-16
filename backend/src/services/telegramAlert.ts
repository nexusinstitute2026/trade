import {
  formatCrashPumpTelegramMessage,
  formatRiseFallTelegramMessage,
  formatTelegramSignalMessage,
  sendTelegramMessage,
  type AIRecommendation,
  type CrashPumpPrediction,
  type RiseFallAIConfirmation,
  type RiseFallMarketSignal,
  type TelegramAlertConfig,
  type TelegramSendResult,
} from "@profithub/shared";

const DEFAULT_COOLDOWN_MS = 15 * 60 * 1000;
const CRASH_PUMP_COOLDOWN_MS = 15 * 60 * 1000;
const RISE_FALL_COOLDOWN_MS = 15 * 60 * 1000;
const MIN_TELEGRAM_CONFIDENCE = 90;

export class TelegramAlertService {
  private config: TelegramAlertConfig;
  private lastAlertMap = new Map<string, number>();
  private lastCrashPumpMap = new Map<string, number>();
  private lastRiseFallMap = new Map<string, number>();

  constructor() {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
    const chatId = process.env.TELEGRAM_CHAT_ID?.trim() || "";
    const minConfRaw = Number(process.env.TELEGRAM_MIN_CONFIDENCE || MIN_TELEGRAM_CONFIDENCE);
    const minConfidence =
      Number.isFinite(minConfRaw) && minConfRaw >= MIN_TELEGRAM_CONFIDENCE && minConfRaw <= 99
        ? minConfRaw
        : MIN_TELEGRAM_CONFIDENCE;

    this.config = {
      enabled: Boolean(token && chatId),
      botToken: token,
      chatId,
      minConfidence,
    };
  }

  public getMinConfidence(): number {
    return Math.max(MIN_TELEGRAM_CONFIDENCE, this.config.minConfidence);
  }

  public getPublicConfig() {
    const token = this.config.botToken;
    const maskedToken =
      token.length > 10
        ? `${token.slice(0, 5)}...${token.slice(-4)}`
        : token
          ? "****"
          : "";
    return {
      enabled: this.config.enabled,
      hasToken: token.length > 0,
      maskedToken,
      chatId: this.config.chatId,
      minConfidence: this.config.minConfidence,
    };
  }

  public updateConfig(patch: Partial<TelegramAlertConfig>) {
    const nextToken =
      patch.botToken !== undefined && !patch.botToken.includes("...")
        ? patch.botToken.trim()
        : this.config.botToken;
    const nextChatId =
      patch.chatId !== undefined ? patch.chatId.trim() : this.config.chatId;
    const nextMinConf =
      typeof patch.minConfidence === "number" &&
      Number.isFinite(patch.minConfidence)
        ? Math.min(99, Math.max(MIN_TELEGRAM_CONFIDENCE, patch.minConfidence))
        : Math.max(MIN_TELEGRAM_CONFIDENCE, this.config.minConfidence);

    this.config = {
      enabled:
        patch.enabled !== undefined
          ? Boolean(patch.enabled && nextToken && nextChatId)
          : Boolean(this.config.enabled && nextToken && nextChatId),
      botToken: nextToken,
      chatId: nextChatId,
      minConfidence: nextMinConf,
    };

    return this.getPublicConfig();
  }

  public async sendTestAlert(
    override?: Partial<TelegramAlertConfig>
  ): Promise<TelegramSendResult> {
    const token =
      override?.botToken && !override.botToken.includes("...")
        ? override.botToken.trim()
        : this.config.botToken;
    const chatId = override?.chatId?.trim() || this.config.chatId;

    const msg = [
      `✅ <b>ProfitHub AI Scanner — Test Alert</b>`,
      ``,
      `Telegram live alerts are connected and ready!`,
      `Minimum confidence threshold: <b>${override?.minConfidence ?? this.config.minConfidence}%</b>`,
    ].join("\n");

    return sendTelegramMessage(token, chatId, msg);
  }

  public async maybeSendSignalAlert(
    recommendation: AIRecommendation
  ): Promise<boolean> {
    if (!this.config.enabled || !this.config.botToken || !this.config.chatId) {
      return false;
    }

    const top = recommendation.top_recommendation;
    const minConf = this.getMinConfidence();
    if (
      !top ||
      top.status === "HOLD_NO_EDGE" ||
      top.confidence < minConf
    ) {
      return false;
    }

    const key = `${top.bot_id}:${top.market_symbol}`;
    const now = Date.now();
    const prev = this.lastAlertMap.get(key) ?? 0;
    if (now - prev < DEFAULT_COOLDOWN_MS) {
      return false;
    }

    const text = formatTelegramSignalMessage(recommendation);
    if (!text) return false;

    this.lastAlertMap.set(key, now);
    const result = await sendTelegramMessage(
      this.config.botToken,
      this.config.chatId,
      text
    );
    if (!result.ok) {
      console.warn("[TelegramAlert] Failed to send:", result.error);
      return false;
    }
    return true;
  }

  public async maybeSendCrashPumpAlert(
    alert: CrashPumpPrediction,
    marketName: string
  ): Promise<boolean> {
    if (!this.config.enabled || !this.config.botToken || !this.config.chatId) {
      return false;
    }
    if (
      alert.warningLevel !== "CRITICAL_DUMP_RISK" &&
      alert.warningLevel !== "HIGH_PUMP_CHANCE"
    ) {
      return false;
    }
    const peakProb = Math.max(alert.probabilityDrop, alert.probabilityPump);
    if (peakProb < this.getMinConfidence()) {
      return false;
    }

    const key = `${alert.symbol}:${alert.warningLevel}`;
    const now = Date.now();
    const prev = this.lastCrashPumpMap.get(key) ?? 0;
    if (now - prev < CRASH_PUMP_COOLDOWN_MS) {
      return false;
    }

    const text = formatCrashPumpTelegramMessage(alert, marketName);
    if (!text) return false;

    this.lastCrashPumpMap.set(key, now);
    const result = await sendTelegramMessage(
      this.config.botToken,
      this.config.chatId,
      text
    );
    if (!result.ok) {
      console.warn("[TelegramAlert] Crash/Pump alert failed:", result.error);
      return false;
    }
    return true;
  }

  public async maybeSendRiseFallAlert(
    sig: RiseFallMarketSignal,
    ai: RiseFallAIConfirmation | null
  ): Promise<boolean> {
    if (!this.config.enabled || !this.config.botToken || !this.config.chatId) {
      return false;
    }
    if (
      sig.direction === "NEUTRAL" ||
      sig.volatilitySkipped ||
      sig.rsiTrapWarning ||
      sig.nearSR ||
      (sig.indicatorScore ?? sig.confidence) < this.getMinConfidence() ||
      ai?.decision !== "APPROVE"
    ) {
      return false;
    }

    const key = `${sig.symbol}:${sig.direction}`;
    const now = Date.now();
    const prev = this.lastRiseFallMap.get(key) ?? 0;
    if (now - prev < RISE_FALL_COOLDOWN_MS) {
      return false;
    }

    const text = formatRiseFallTelegramMessage(sig, ai);
    this.lastRiseFallMap.set(key, now);
    const result = await sendTelegramMessage(
      this.config.botToken,
      this.config.chatId,
      text
    );
    if (!result.ok) {
      console.warn("[TelegramAlert] Rise/Fall alert failed:", result.error);
      return false;
    }
    return true;
  }
}

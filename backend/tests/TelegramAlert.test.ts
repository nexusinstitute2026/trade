import {
  analyzeRiseFallMarketsFromSnapshots,
  confidenceFromIndicatorScore,
  MarketStore,
  type AIRecommendation,
  type CrashPumpPrediction,
  type RiseFallAIConfirmation,
} from "@profithub/shared";
import { TelegramAlertService } from "../src/services/telegramAlert";

function buildMockRecommendation(confidence: number): AIRecommendation {
  return {
    timestamp: new Date().toISOString(),
    provider_used: "groq",
    model_used: "qwen/qwen3.8-27b",
    user_risk_mode: "BALANCED",
    top_recommendation: {
      status: "RUN_BOT",
      bot_id: "bot_1",
      bot_name: "Test Bot",
      bot_category: "EVEN_ODD",
      market_symbol: "R_100",
      market_name: "Volatility 100 Index",
      confidence,
      risk_badge: "LOW",
      suggested_settings: {
        stake_percent_of_balance: "1%",
        suggested_stake_usd: 1,
        stop_loss_rule: "2 consecutive losses",
        contract_type: "DIGITEVEN",
      },
      rationale: "High edge",
      rationale_si: "හොඳ අවස්ථාවක්",
    },
    alternatives: [],
    avoid_warnings: [],
    avoid_warnings_si: [],
  };
}

function buildRiseFallSignal(indicatorScore: number) {
  const store = new MarketStore(300, 30);
  const prices: number[] = [];
  const times: number[] = [];
  for (let i = 0; i < 80; i++) {
    const wave = i % 3 === 0 ? -0.18 : 0.14;
    const prev = prices[i - 1] ?? 100;
    prices.push(Number((prev + wave).toFixed(2)));
    times.push(1700000000 + i * 2);
  }
  const snap = store.ingestHistory("R_100", prices, times, 2)!;
  const sig = analyzeRiseFallMarketsFromSnapshots([snap])[0];
  return {
    ...sig,
    indicatorScore,
    confidence: confidenceFromIndicatorScore(indicatorScore),
    rsiTrapWarning: false,
    nearSR: false,
    volatilitySkipped: false,
  };
}

const APPROVED_AI: RiseFallAIConfirmation = {
  decision: "APPROVE",
  verdict: "CONFIRM_RISE",
  confidence: 90,
  providerUsed: "groq",
  modelUsed: "qwen/qwen3.8-27b",
  reasonEn: "APPROVE: Strong trend",
  reasonSi: "ප්‍රබල uptrend තහවුරුයි",
  riskWarning: null,
};

describe("TelegramAlertService 90%+ Strict Filtering", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    delete process.env.TELEGRAM_MIN_CONFIDENCE;
    global.fetch = jest.fn(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    ) as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test("defaults minConfidence to 90 and enforces 90 minimum even if lower value is patched", () => {
    const svc = new TelegramAlertService();
    expect(svc.getMinConfidence()).toBe(90);

    svc.updateConfig({
      enabled: true,
      botToken: "12345:token",
      chatId: "999",
      minConfidence: 75,
    });
    expect(svc.getMinConfidence()).toBe(90);
  });

  test("maybeSendSignalAlert blocks signals < 90% and sends only >= 90%", async () => {
    const svc = new TelegramAlertService();
    svc.updateConfig({ enabled: true, botToken: "12345:token", chatId: "999" });

    expect(await svc.maybeSendSignalAlert(buildMockRecommendation(85))).toBe(false);
    expect(await svc.maybeSendSignalAlert(buildMockRecommendation(89))).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();

    expect(await svc.maybeSendSignalAlert(buildMockRecommendation(90))).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test("maybeSendCrashPumpAlert blocks 70-89% warnings and sends only >= 90%", async () => {
    const svc = new TelegramAlertService();
    svc.updateConfig({ enabled: true, botToken: "12345:token", chatId: "999" });

    const alert82: CrashPumpPrediction = {
      symbol: "R_100",
      timestamp: Date.now(),
      regime: "STRONG_BEARISH",
      probabilityDrop: 82,
      probabilityPump: 15,
      warningLevel: "CRITICAL_DUMP_RISK",
      reasonsEn: ["Bearish"],
      reasonsSi: ["පහළට"],
    };
    expect(await svc.maybeSendCrashPumpAlert(alert82, "Volatility 100")).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();

    const alert92: CrashPumpPrediction = {
      ...alert82,
      probabilityDrop: 92,
    };
    expect(await svc.maybeSendCrashPumpAlert(alert92, "Volatility 100")).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test("maybeSendRiseFallAlert requires both indicator score >= 90 AND Groq APPROVE", async () => {
    const svc = new TelegramAlertService();
    svc.updateConfig({ enabled: true, botToken: "12345:token", chatId: "999" });

    expect(
      await svc.maybeSendRiseFallAlert(buildRiseFallSignal(86), APPROVED_AI)
    ).toBe(false);
    expect(
      await svc.maybeSendRiseFallAlert(buildRiseFallSignal(90), {
        ...APPROVED_AI,
        decision: "REJECT",
        verdict: "AVOID",
      })
    ).toBe(false);
    expect(
      await svc.maybeSendRiseFallAlert(buildRiseFallSignal(90), null)
    ).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();

    expect(
      await svc.maybeSendRiseFallAlert(buildRiseFallSignal(90), APPROVED_AI)
    ).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

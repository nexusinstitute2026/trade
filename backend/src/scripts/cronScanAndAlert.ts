import "dotenv/config";
import {
  analyzeRiseFallMarketsFromSnapshots,
  confirmRiseFallWithAI,
  DEFAULT_AI_MODELS,
  MARKETS,
  MarketStore,
  predictCrashOrPump,
  type AIProviderEntry,
  type MarketSnapshot,
} from "@profithub/shared";
import { fetchDerivTicksHistory } from "../deriv/historyClient";
import { TelegramAlertService } from "../services/telegramAlert";

const DERIV_APP_ID = process.env.DERIV_APP_ID || "1089";
const DERIV_WS_URL = process.env.DERIV_WS_URL;

async function fetchAllMarketSnapshots(
  store: MarketStore
): Promise<MarketSnapshot[]> {
  const batchSize = 4;
  for (let i = 0; i < MARKETS.length; i += batchSize) {
    const batch = MARKETS.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (m) => {
        try {
          const hist = await fetchDerivTicksHistory(
            m.symbol,
            150,
            DERIV_APP_ID,
            DERIV_WS_URL
          );
          store.ingestHistory(m.symbol, hist.prices, hist.times, hist.pipSize);
        } catch (err) {
          console.warn(
            `[CronScan] ${m.symbol} fetch skipped:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      })
    );
  }
  return store.getAllSnapshots().filter((s) => s.warmedUp);
}

async function main() {
  const marketStore = new MarketStore(300, 50);
  const telegramAlert = new TelegramAlertService();
  const minConf = telegramAlert.getMinConfidence();

  const groqKey = process.env.GROQ_API_KEY?.trim() || "";
  const rawModel = process.env.GROQ_MODEL?.trim() || DEFAULT_AI_MODELS.groq;
  const groqModel =
    rawModel === "llama-3.3-70b-versatile" ? DEFAULT_AI_MODELS.groq : rawModel;

  const aiProviders: AIProviderEntry[] = [
    {
      provider: "groq",
      enabled: groqKey.length > 0,
      apiKey: groqKey,
      model: groqModel,
    },
  ];

  console.log(
    `[CronScan] Fetching live Deriv ticks across ${MARKETS.length} markets (minConf=${minConf}%)...`
  );
  const snapshots = await fetchAllMarketSnapshots(marketStore);
  console.log(
    `[CronScan] Warmed up ${snapshots.length}/${MARKETS.length} markets.`
  );

  if (snapshots.length === 0) {
    console.warn("[CronScan] No warmed-up markets available.");
    return;
  }

  let alertsSent = 0;

  // 1. Check Rise & Fall signals with indicator score 90+ (displayed confidence is capped at 60) -> confirm via Groq -> send Telegram
  const rfSignals = analyzeRiseFallMarketsFromSnapshots(snapshots);
  const strongRfCandidates = rfSignals.filter(
    (sig) =>
      sig.direction !== "NEUTRAL" &&
      !sig.volatilitySkipped &&
      !sig.rsiTrapWarning &&
      !sig.nearSR &&
      sig.signalStrength10 >= 9 &&
      sig.indicatorScore >= minConf
  );

  console.log(
    `[CronScan] Top Rise/Fall candidates with indicator score >= ${minConf}: ${strongRfCandidates.length}`
  );

  if (groqKey.length === 0 && strongRfCandidates.length > 0) {
    console.warn(
      "[CronScan] GROQ_API_KEY missing; skipping Groq Risk Officer confirmation."
    );
  } else {
    for (const sig of strongRfCandidates.slice(0, 2)) {
      const { confirmation, errors } = await confirmRiseFallWithAI(
        aiProviders,
        sig,
        null
      );
      if (errors.length > 0) {
        console.warn(`[CronScan] Groq warning (${sig.symbol}):`, errors.join(" | "));
      }
      console.log(
        `[CronScan] ${sig.symbol} ${sig.direction} (score ${sig.indicatorScore}, est. confidence ${sig.confidence}%) -> Groq: ${confirmation?.decision ?? "NONE"}`
      );
      if (confirmation?.decision === "APPROVE") {
        const sent = await telegramAlert.maybeSendRiseFallAlert(
          sig,
          confirmation
        );
        if (sent) alertsSent++;
      }
    }
  }

  // 2. Check extreme Crash/Pump warnings >= 90%
  for (const s of snapshots) {
    const alert = predictCrashOrPump(s);
    const peakProb = Math.max(alert.probabilityDrop, alert.probabilityPump);
    if (
      peakProb >= minConf &&
      (alert.warningLevel === "CRITICAL_DUMP_RISK" ||
        alert.warningLevel === "HIGH_PUMP_CHANCE")
    ) {
      const sent = await telegramAlert.maybeSendCrashPumpAlert(alert, s.name);
      if (sent) alertsSent++;
    }
  }

  console.log(`[CronScan] Done. Telegram alerts sent: ${alertsSent}`);
}

main().catch((err) => {
  console.error("[CronScan] Fatal error:", err);
  process.exit(1);
});

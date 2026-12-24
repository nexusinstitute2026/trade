import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import {
  analyzeOverUnderMarketsFromSnapshots,
  analyzeRiseFallMarketsFromSnapshots,
  buildBotLeaderboard,
  buildQuantFallbackRecommendation,
  clearAICache,
  confirmRiseFallWithAI,
  DEFAULT_AI_MODELS,
  MARKETS,
  MarketStore,
  predictCrashOrPump,
  testAIProviderConnection,
  validateWithMultiAI,
  type AIProviderEntry,
  type AIProviderId,
  type AIRecommendation,
  type BotCategory,
  type BotDefinition,
  type CrashPumpPrediction,
  type HistoricalPatternStats,
  type RiseFallMarketSignal,
  type RiskMode,
  type StreamPayload,
} from "@profithub/shared";
import { DerivClient } from "./deriv/DerivClient";
import { BotsRegistry } from "./catalog/BotsRegistry";
import { FirebaseStore } from "./paper/FirebaseStore";
import { PaperTrader } from "./paper/PaperTrader";
import { TelegramAlertService } from "./services/telegramAlert";
import { registerBacktestRoutes } from "./routes/backtest";
import {
  executeDerivTrade,
  fetchDerivAccountHistory,
} from "./services/derivTrader";

const PORT = Number(process.env.PORT || 3001);
const DERIV_APP_ID = process.env.DERIV_APP_ID || "1089";
const DERIV_WS_URL = process.env.DERIV_WS_URL;

function loadAIProvidersFromEnv(): AIProviderEntry[] {
  const orderRaw = process.env.AI_PROVIDER_ORDER || "groq";
  const order = orderRaw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is AIProviderId => s === "groq");
  const resolvedOrder: AIProviderId[] = order.length > 0 ? order : ["groq"];

  const envMap: Record<AIProviderId, { key?: string; model?: string }> = {
    gemini: {
      key: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL || DEFAULT_AI_MODELS.gemini,
    },
    openai: {
      key: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL || DEFAULT_AI_MODELS.openai,
    },
    openrouter: {
      key: process.env.OPENROUTER_API_KEY,
      model: process.env.OPENROUTER_MODEL || DEFAULT_AI_MODELS.openrouter,
    },
    groq: {
      key: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || DEFAULT_AI_MODELS.groq,
    },
    anthropic: {
      key: process.env.ANTHROPIC_API_KEY,
      model: process.env.ANTHROPIC_MODEL || DEFAULT_AI_MODELS.anthropic,
    },
  };

  return resolvedOrder.map((provider) => {
    const cfg = envMap[provider];
    const apiKey = cfg.key?.trim() || "";
    const rawModel = cfg.model || DEFAULT_AI_MODELS[provider];
    const model =
      provider === "groq" && rawModel === "llama-3.3-70b-versatile"
        ? DEFAULT_AI_MODELS.groq
        : rawModel;
    return {
      provider,
      enabled: apiKey.length > 0,
      apiKey,
      model,
    };
  });
}

async function bootstrap() {
  const app = Fastify({ logger: false });
  await app.register(cors, {
    origin: process.env.CORS_ORIGIN || "*",
  });

  const marketStore = new MarketStore(300, 50);
  const botsRegistry = new BotsRegistry();
  const firebaseStore = new FirebaseStore();
  const paperTrader = new PaperTrader(firebaseStore);
  await paperTrader.init();
  const telegramAlert = new TelegramAlertService();

  const derivClient = new DerivClient(marketStore, DERIV_APP_ID, DERIV_WS_URL);

  // Runtime state
  let userBalanceUsd = 100;
  let userRiskMode: RiskMode = "BALANCED";
  let categoryFilter: "ALL" | BotCategory = "ALL";
  let aiProviders = loadAIProvidersFromEnv();
  let lastAIRecommendation: AIRecommendation | null = null;
  let lastAIErrors: string[] = [];
  let aiValidationInProgress = false;
  const lastRiseFallAICheckMap = new Map<string, number>();
  const RISE_FALL_AI_CHECK_COOLDOWN_MS = 5 * 60 * 1000;

  derivClient.onTick((symbol, tick) => {
    const snap = marketStore.getSnapshot(symbol);
    paperTrader.onTick(symbol, tick, snap);
  });
  derivClient.start();

  function computeSnapshotPayload(): StreamPayload {
    const snapshots = marketStore.getAllSnapshots();
    const leaderboard = buildBotLeaderboard(
      botsRegistry.getEnabledBots(),
      snapshots,
      userBalanceUsd,
      userRiskMode,
      categoryFilter
    );

    const recommendation =
      lastAIRecommendation &&
      lastAIRecommendation.user_risk_mode === userRiskMode
        ? lastAIRecommendation
        : buildQuantFallbackRecommendation(leaderboard, userRiskMode);

    const marketSummaries: StreamPayload["marketSummaries"] = {};
    for (const s of snapshots) {
      marketSummaries[s.symbol] = {
        symbol: s.symbol,
        lastPrice: s.price.lastPrice,
        lastDigit: s.digits.lastDigit,
        tickCount: s.tickCount,
        warmedUp: s.warmedUp,
        regime: s.price.regime,
        adx: Number(s.price.adx.toFixed(1)),
        rsi: Number(s.price.rsi.toFixed(1)),
        evenPct50: Number((s.digits.windows.w50.evenPct * 100).toFixed(1)),
        coldestDigit30: s.digits.windows.w30.coldestDigit,
        coldestPct30: Number((s.digits.windows.w30.coldestPct * 100).toFixed(1)),
      };
    }

    const crashPumpAlerts: CrashPumpPrediction[] = snapshots
      .filter((s) => s.warmedUp)
      .map((s) => predictCrashOrPump(s))
      .sort(
        (a, b) =>
          Math.max(b.probabilityDrop, b.probabilityPump) -
          Math.max(a.probabilityDrop, a.probabilityPump)
      );

    const warmedSnapshots = snapshots.filter((s) => s.warmedUp);
    const riseFallSignals = analyzeRiseFallMarketsFromSnapshots(warmedSnapshots);
    const overUnderSignals = analyzeOverUnderMarketsFromSnapshots(warmedSnapshots);

    return {
      type: "snapshot",
      timestamp: Date.now(),
      derivConnected: derivClient.isConnected(),
      marketsWarmedUp: marketStore.getWarmedUpCount(),
      totalMarkets: MARKETS.length,
      recommendation,
      aiErrors: lastAIErrors,
      crashPumpAlerts,
      riseFallSignals,
      overUnderSignals,
      leaderboard,
      marketSummaries,
      paperStats: paperTrader.getStats(),
    };
  }

  async function runAICycle() {
    if (aiValidationInProgress) return;
    const snapshots = marketStore.getAllSnapshots();
    if (snapshots.length === 0) return;

    aiValidationInProgress = true;
    try {
      const leaderboard = buildBotLeaderboard(
        botsRegistry.getEnabledBots(),
        snapshots,
        userBalanceUsd,
        userRiskMode,
        categoryFilter
      );
      const snapMap = new Map(snapshots.map((s) => [s.symbol, s]));
      const { recommendation, errors } = await validateWithMultiAI(
        aiProviders,
        leaderboard,
        snapMap,
        userBalanceUsd,
        userRiskMode
      );

      if (errors.length > 0) {
        console.warn("[MultiAI] Provider warnings:", errors.join(" | "));
      }
      lastAIErrors = errors;

      lastAIRecommendation = recommendation;
      void telegramAlert.maybeSendSignalAlert(recommendation);

      for (const s of snapshots) {
        if (!s.warmedUp) continue;
        const alert = predictCrashOrPump(s);
        const peakProb = Math.max(alert.probabilityDrop, alert.probabilityPump);
        if (
          peakProb >= telegramAlert.getMinConfidence() &&
          (alert.warningLevel === "CRITICAL_DUMP_RISK" ||
            alert.warningLevel === "HIGH_PUMP_CHANCE")
        ) {
          void telegramAlert.maybeSendCrashPumpAlert(alert, s.name);
        }
      }

      if (recommendation.top_recommendation) {
        paperTrader.maybeOpenFromRecommendation(
          recommendation,
          snapMap.get(recommendation.top_recommendation.market_symbol)
        );
      }

      // 24/7 autonomous Rise & Fall signal verification via Groq + Telegram alert (indicator score 90+ only; displayed confidence is capped at 60)
      const hasActiveGroq = aiProviders.some(
        (p) => p.provider === "groq" && p.enabled && p.apiKey.trim().length > 0
      );
      const minTgConf = telegramAlert.getMinConfidence();
      if (hasActiveGroq) {
        const rfSignals = analyzeRiseFallMarketsFromSnapshots(
          snapshots.filter((s) => s.warmedUp)
        );
        const topRf = rfSignals.find(
          (sig) =>
            sig.direction !== "NEUTRAL" &&
            !sig.volatilitySkipped &&
            !sig.rsiTrapWarning &&
            !sig.nearSR &&
            sig.signalStrength10 >= 9 &&
            sig.indicatorScore >= minTgConf
        );
        if (topRf) {
          const rfKey = `${topRf.symbol}:${topRf.direction}`;
          const prevCheck = lastRiseFallAICheckMap.get(rfKey) ?? 0;
          if (Date.now() - prevCheck >= RISE_FALL_AI_CHECK_COOLDOWN_MS) {
            lastRiseFallAICheckMap.set(rfKey, Date.now());
            const rfRes = await confirmRiseFallWithAI(aiProviders, topRf, null);
            if (rfRes.errors.length > 0) {
              console.warn("[Groq Rise/Fall]", rfRes.errors.join(" | "));
            }
            if (rfRes.confirmation?.decision === "APPROVE") {
              await telegramAlert.maybeSendRiseFallAlert(topRf, rfRes.confirmation);
            }
          }
        }
      }
    } finally {
      aiValidationInProgress = false;
    }
  }

  // Layer 2 AI Validation every 20 seconds
  setInterval(() => {
    void runAICycle();
  }, 20_000);

  // Trigger an initial AI/paper cycle 5s after startup warm-up
  setTimeout(() => {
    void runAICycle();
  }, 5_000);

  // SSE Clients (skip redundant scoring/JSON serialization when nothing changed)
  const sseClients = new Set<NodeJS.WritableStream>();
  let lastBroadcastSig = "";
  setInterval(() => {
    if (sseClients.size === 0) return;
    const sig = `${marketStore.getVersion()}:${userBalanceUsd}:${userRiskMode}:${categoryFilter}:${derivClient.isConnected()}:${lastAIRecommendation?.timestamp ?? ""}:${lastAIErrors.join(",")}`;
    if (sig === lastBroadcastSig) return;
    lastBroadcastSig = sig;
    const payload = `data: ${JSON.stringify(computeSnapshotPayload())}\n\n`;
    for (const res of sseClients) {
      res.write(payload);
    }
  }, 500);

  app.get("/", async () => ({
    ok: true,
    service: "profithub-scanner-backend",
    derivConnected: derivClient.isConnected(),
    marketsWarmedUp: marketStore.getWarmedUpCount(),
    totalMarkets: MARKETS.length,
    groqActive: aiProviders.some(
      (p) => p.provider === "groq" && p.enabled && p.apiKey.trim().length > 0
    ),
  }));

  app.get("/api/health", async () => ({
    ok: true,
    derivConnected: derivClient.isConnected(),
    marketsWarmedUp: marketStore.getWarmedUpCount(),
    totalMarkets: MARKETS.length,
    storageMode: firebaseStore.getStorageMode(),
    activeAIProviders: aiProviders
      .filter((p) => p.enabled && p.apiKey)
      .map((p) => ({ provider: p.provider, model: p.model })),
  }));

  app.get("/api/stream", (request, reply) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    reply.raw.write(`data: ${JSON.stringify(computeSnapshotPayload())}\n\n`);
    sseClients.add(reply.raw);

    request.raw.on("close", () => {
      sseClients.delete(reply.raw);
    });
  });

  app.get("/api/leaderboard", async () => {
    const payload = computeSnapshotPayload();
    return {
      timestamp: payload.timestamp,
      recommendation: payload.recommendation,
      leaderboard: payload.leaderboard,
    };
  });

  app.get<{ Params: { symbol: string } }>(
    "/api/market/:symbol",
    async (req, reply) => {
      const snap = marketStore.getSnapshot(req.params.symbol);
      if (!snap) {
        return reply.code(404).send({ error: "Market symbol not found or warming up" });
      }
      return snap;
    }
  );

  app.post<{
    Body: {
      balanceUsd?: number;
      riskMode?: RiskMode;
      categoryFilter?: "ALL" | BotCategory;
    };
  }>("/api/config", async (req) => {
    if (typeof req.body?.balanceUsd === "number" && req.body.balanceUsd > 0) {
      userBalanceUsd = req.body.balanceUsd;
    }
    if (req.body?.riskMode) {
      userRiskMode = req.body.riskMode;
      lastAIRecommendation = null;
      clearAICache();
    }
    if (req.body?.categoryFilter) {
      categoryFilter = req.body.categoryFilter;
      lastAIRecommendation = null;
      clearAICache();
    }
    return {
      balanceUsd: userBalanceUsd,
      riskMode: userRiskMode,
      categoryFilter,
    };
  });

  app.get("/api/ai/settings", async () => {
    return {
      providers: aiProviders.map((p) => ({
        provider: p.provider,
        enabled: p.enabled,
        model: p.model,
        hasKey: p.apiKey.length > 0,
        maskedKey:
          p.apiKey.length > 8
            ? `${p.apiKey.slice(0, 4)}...${p.apiKey.slice(-4)}`
            : p.apiKey
              ? "****"
              : "",
      })),
    };
  });

  app.post<{ Body: { providers: AIProviderEntry[] } }>(
    "/api/ai/settings",
    async (req) => {
      if (Array.isArray(req.body?.providers)) {
        aiProviders = req.body.providers
          .filter((incoming) => incoming.provider === "groq")
          .map((incoming) => {
            const existing = aiProviders.find(
              (e) => e.provider === incoming.provider
            );
            const apiKey =
              incoming.apiKey && !incoming.apiKey.includes("...")
                ? incoming.apiKey.trim()
                : existing?.apiKey ?? "";
            const rawModel = incoming.model || DEFAULT_AI_MODELS.groq;
            return {
              provider: "groq" as const,
              enabled: Boolean(incoming.enabled && apiKey),
              apiKey,
              model:
                rawModel === "llama-3.3-70b-versatile"
                  ? DEFAULT_AI_MODELS.groq
                  : rawModel,
            };
          });
        void runAICycle();
      }
      return { ok: true };
    }
  );

  app.post<{ Body: { provider: AIProviderEntry } }>(
    "/api/ai/test",
    async (req) => {
      if (!req.body?.provider) {
        return { ok: false, message: "Missing provider config" };
      }
      return testAIProviderConnection(req.body.provider);
    }
  );

  app.get("/api/catalog", async () => botsRegistry.getCatalog());

  app.post<{
    Body: { id: string; enabled?: boolean; favorite?: boolean };
  }>("/api/catalog/toggle", async (req, reply) => {
    const updated = botsRegistry.toggleBot(req.body.id, {
      enabled: req.body.enabled,
      favorite: req.body.favorite,
    });
    if (!updated) return reply.code(404).send({ error: "Bot not found" });
    return updated;
  });

  app.post<{ Body: Omit<BotDefinition, "id" | "custom"> }>(
    "/api/catalog/add",
    async (req) => {
      return botsRegistry.addCustomBot(req.body);
    }
  );

  app.get("/api/paper-trades", async () => paperTrader.getStats());

  app.get("/api/alerts/telegram/settings", async () =>
    telegramAlert.getPublicConfig()
  );

  app.post<{ Body: Partial<{ enabled: boolean; botToken: string; chatId: string; minConfidence: number }> }>(
    "/api/alerts/telegram/settings",
    async (req) => {
      return telegramAlert.updateConfig(req.body ?? {});
    }
  );

  app.post<{ Body: Partial<{ botToken: string; chatId: string; minConfidence: number }> }>(
    "/api/alerts/telegram/test",
    async (req) => {
      return telegramAlert.sendTestAlert(req.body ?? {});
    }
  );

  registerBacktestRoutes(app, botsRegistry, DERIV_APP_ID, DERIV_WS_URL);

  app.post<{
    Body: {
      token: string;
      symbol: string;
      contractType: string;
      stakeUsd: number;
      maxStakeUsd: number;
      demoOnly: boolean;
      predictionDigit?: number;
      growthRate?: string;
      durationTicks?: number;
      durationUnit?: "t" | "m" | "h";
    };
  }>("/api/trade/execute", async (req, reply) => {
    const result = await executeDerivTrade(
      req.body,
      DERIV_APP_ID,
      DERIV_WS_URL
    );
    if (!result.ok) {
      return reply.code(400).send(result);
    }
    return result;
  });

  app.post<{
    Body: {
      token: string;
      limit?: number;
    };
  }>("/api/trade/history", async (req, reply) => {
    const result = await fetchDerivAccountHistory(
      req.body?.token ?? "",
      req.body?.limit ?? 50,
      DERIV_APP_ID,
      DERIV_WS_URL
    );
    if (!result.ok) {
      return reply.code(400).send(result);
    }
    return result;
  });

  app.post<{
    Body: {
      signal: RiseFallMarketSignal;
      historicalStats: HistoricalPatternStats | null;
      providers?: AIProviderEntry[];
    };
  }>("/api/rise-fall/confirm-ai", async (req) => {
    const provs =
      req.body?.providers && req.body.providers.length > 0
        ? req.body.providers
        : aiProviders;
    return confirmRiseFallWithAI(
      provs,
      req.body.signal,
      req.body.historicalStats ?? null
    );
  });

  await app.listen({ port: PORT, host: "0.0.0.0" });
  console.log(`[Server] ProfitHub Scanner API running on http://localhost:${PORT}`);
}

bootstrap().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});

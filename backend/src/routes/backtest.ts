import type { FastifyInstance } from "fastify";
import { runBacktestSimulation, type RiskMode } from "@profithub/shared";
import type { BotsRegistry } from "../catalog/BotsRegistry";
import { fetchDerivTicksHistory } from "../deriv/historyClient";

export function registerBacktestRoutes(
  app: FastifyInstance,
  botsRegistry: BotsRegistry,
  derivAppId: string,
  derivWsUrl?: string
) {
  app.post<{
    Body: {
      botId: string;
      symbol: string;
      tickCount?: number;
      initialStake?: number;
      martingaleMultiplier?: number;
      minConfidence?: number;
      balanceUsd?: number;
      riskMode?: RiskMode;
    };
  }>("/api/backtest", async (req, reply) => {
    const {
      botId,
      symbol,
      tickCount = 1000,
      initialStake = 1,
      martingaleMultiplier = 1,
      minConfidence = 75,
      balanceUsd = 100,
      riskMode = "BALANCED",
    } = req.body ?? {};

    const bot = botsRegistry.getCatalog().bots.find((b) => b.id === botId);
    if (!bot) {
      return reply.code(404).send({ error: "Bot not found in catalog" });
    }
    if (!symbol) {
      return reply.code(400).send({ error: "Market symbol is required" });
    }

    try {
      const history = await fetchDerivTicksHistory(
        symbol,
        tickCount,
        derivAppId,
        derivWsUrl
      );
      const result = runBacktestSimulation({
        bot,
        symbol,
        prices: history.prices,
        times: history.times,
        pipSize: history.pipSize,
        initialStake,
        martingaleMultiplier,
        minConfidence,
        balanceUsd,
        riskMode,
      });
      return result;
    } catch (err) {
      return reply.code(502).send({
        error:
          err instanceof Error
            ? err.message
            : "Failed to run historical backtest",
      });
    }
  });
}

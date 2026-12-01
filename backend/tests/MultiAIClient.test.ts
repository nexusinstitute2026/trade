import path from "node:path";
import dotenv from "dotenv";
import {
  analyzeRiseFallMarketsFromSnapshots,
  cleanJsonText,
  confirmRiseFallWithAI,
  DEFAULT_AI_MODELS,
  GROQ_FALLBACK_MODELS,
  MarketStore,
  type AIProviderEntry,
  type HistoricalPatternStats,
} from "@profithub/shared";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

function buildSampleSignal() {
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
  return analyzeRiseFallMarketsFromSnapshots([snap])[0];
}

const SAMPLE_HIST: HistoricalPatternStats = {
  symbol: "R_100",
  direction: "RISE",
  durationLabel: "10 Ticks",
  samplesAnalyzed: 80,
  matchedOccurrences: 18,
  wins: 13,
  losses: 5,
  winRatePct: 72.2,
  avgMovePct: 0.125,
  recentMatches: [],
};

describe("Groq-Only MultiAIClient", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test("DEFAULT_AI_MODELS.groq uses qwen/qwen3.8-27b and GROQ_FALLBACK_MODELS excludes decommissioned llama-3.3", () => {
    expect(DEFAULT_AI_MODELS.groq).toBe("qwen/qwen3.8-27b");
    expect(GROQ_FALLBACK_MODELS).toContain("qwen/qwen3.8-27b");
    expect(GROQ_FALLBACK_MODELS).toContain("openai/gpt-oss-120b");
    expect(GROQ_FALLBACK_MODELS).toContain("openai/gpt-oss-20b");
    expect(GROQ_FALLBACK_MODELS).not.toContain("llama-3.3-70b-versatile");
  });

  test("cleanJsonText strips <think> blocks and markdown code fences", () => {
    const raw = `<think>\nreasoning about RSI and ADX...\n</think>\n\`\`\`json\n{"decision":"APPROVE","reason":"MTF සමමුහුර්තයි"}\n\`\`\``;
    const cleaned = cleanJsonText(raw);
    expect(JSON.parse(cleaned)).toEqual({
      decision: "APPROVE",
      reason: "MTF සමමුහුර්තයි",
    });
  });

  test("confirmRiseFallWithAI ignores non-Groq providers (e.g. Gemini) and returns error when no Groq key is active", async () => {
    const signal = buildSampleSignal();
    const providers: AIProviderEntry[] = [
      {
        provider: "gemini",
        enabled: true,
        apiKey: "fake-gemini-key",
        model: "gemini-2.5-flash",
      },
      {
        provider: "groq",
        enabled: true,
        apiKey: "",
        model: DEFAULT_AI_MODELS.groq,
      },
    ];

    const res = await confirmRiseFallWithAI(providers, signal, SAMPLE_HIST);
    expect(res.confirmation).toBeNull();
    expect(res.errors[0]).toContain("No active Groq API key configured");
  });

  test("confirmRiseFallWithAI parses Groq APPROVE JSON wrapped in <think> + markdown fences", async () => {
    const signal = buildSampleSignal();
    global.fetch = jest.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: `<think>Evaluating trend</think>\n\`\`\`json\n{"decision":"APPROVE","reason":"ශක්තිමත් uptrend සහ හොඳ win rate"}\n\`\`\``,
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    ) as typeof fetch;

    const providers: AIProviderEntry[] = [
      {
        provider: "groq",
        enabled: true,
        apiKey: "gsk_test_key",
        model: DEFAULT_AI_MODELS.groq,
      },
    ];

    const res = await confirmRiseFallWithAI(providers, signal, SAMPLE_HIST);
    expect(res.errors).toEqual([]);
    expect(res.confirmation).not.toBeNull();
    expect(res.confirmation?.decision).toBe("APPROVE");
    expect(res.confirmation?.verdict).toBe("CONFIRM_RISE");
    expect(res.confirmation?.providerUsed).toBe("groq");
    expect(res.confirmation?.reasonSi).toContain("uptrend");
  });

  test("confirmRiseFallWithAI parses Groq REJECT JSON properly", async () => {
    const signal = buildSampleSignal();
    global.fetch = jest.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  decision: "REJECT",
                  reason: "RSI අගය ඉහළ මට්ටමක ඇත.",
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    ) as typeof fetch;

    const providers: AIProviderEntry[] = [
      {
        provider: "groq",
        enabled: true,
        apiKey: "gsk_test_key",
        model: DEFAULT_AI_MODELS.groq,
      },
    ];

    const res = await confirmRiseFallWithAI(providers, signal, SAMPLE_HIST);
    expect(res.confirmation?.decision).toBe("REJECT");
    expect(res.confirmation?.verdict).toBe("AVOID");
    expect(res.confirmation?.riskWarning).toBe("RSI අගය ඉහළ මට්ටමක ඇත.");
  });

  test("confirmRiseFallWithAI auto-fails over from HTTP 404 model_not_found to fallback Groq model", async () => {
    const signal = buildSampleSignal();
    const requestedModels: string[] = [];

    global.fetch = jest.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body || "{}")) as { model: string };
      requestedModels.push(body.model);

      if (body.model === "legacy-missing-model") {
        return new Response(
          JSON.stringify({
            error: {
              message: "The model does not exist",
              code: "model_not_found",
            },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '{"decision":"APPROVE","reason":"Fallback model succeeded"}',
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const providers: AIProviderEntry[] = [
      {
        provider: "groq",
        enabled: true,
        apiKey: "gsk_test_key",
        model: "legacy-missing-model",
      },
    ];

    const res = await confirmRiseFallWithAI(providers, signal, SAMPLE_HIST);
    expect(requestedModels[0]).toBe("legacy-missing-model");
    expect(requestedModels[1]).toBe(GROQ_FALLBACK_MODELS[0]);
    expect(res.confirmation?.decision).toBe("APPROVE");
    expect(res.errors).toEqual([]);
  });

  test("confirmRiseFallWithAI returns descriptive error when all Groq models fail with 429", async () => {
    const signal = buildSampleSignal();
    global.fetch = jest.fn(async () =>
      new Response(
        JSON.stringify({ error: { message: "Rate limit exceeded" } }),
        { status: 429, headers: { "Content-Type": "application/json" } }
      )
    ) as typeof fetch;

    const providers: AIProviderEntry[] = [
      {
        provider: "groq",
        enabled: true,
        apiKey: "gsk_test_key",
        model: DEFAULT_AI_MODELS.groq,
      },
    ];

    const res = await confirmRiseFallWithAI(providers, signal, SAMPLE_HIST);
    expect(res.confirmation).toBeNull();
    expect(res.errors.length).toBeGreaterThan(0);
    expect(res.errors[0]).toContain("groq");
    expect(res.errors[0]).toContain("429");
  });

  const liveGroqKey = process.env.GROQ_API_KEY?.trim();
  const liveTestFn = liveGroqKey ? test : test.skip;

  liveTestFn(
    "LIVE Groq API verification returns valid Risk Officer JSON decision",
    async () => {
      const signal = buildSampleSignal();
      const providers: AIProviderEntry[] = [
        {
          provider: "groq",
          enabled: true,
          apiKey: liveGroqKey!,
          model: process.env.GROQ_MODEL || DEFAULT_AI_MODELS.groq,
        },
      ];

      const res = await confirmRiseFallWithAI(providers, signal, SAMPLE_HIST);
      expect(res.errors).toEqual([]);
      expect(res.confirmation).not.toBeNull();
      expect(["APPROVE", "REJECT"]).toContain(res.confirmation?.decision);
      expect(res.confirmation?.providerUsed).toBe("groq");
      expect(res.confirmation?.reasonSi.length).toBeGreaterThan(3);
    },
    20_000
  );
});

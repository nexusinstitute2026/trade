import {
  buildAIPromptPayload,
  buildQuantFallbackRecommendation,
  mergeAIValidationWithQuant,
} from "./RecommendationBuilder";
import type {
  HistoricalPatternStats,
  RiseFallMarketSignal,
} from "./RiseFallAnalyzer";
import type {
  AIProviderEntry,
  AIProviderId,
  AIRecommendation,
  MarketSnapshot,
  RiskMode,
  ScoredBotMatch,
} from "./types";

export const DEFAULT_AI_MODELS: Record<AIProviderId, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
  openrouter: "google/gemini-2.0-flash-001",
  groq: "qwen/qwen3.8-27b",
  anthropic: "claude-3-5-haiku-latest",
};

export const GROQ_FALLBACK_MODELS = [
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
] as const;

export function cleanJsonText(raw: string): string {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  return withoutThink
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

async function readHttpErrorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status}`;
    const parsed = JSON.parse(text) as {
      error?: { message?: string } | string;
      message?: string;
    };
    const msg =
      typeof parsed.error === "string"
        ? parsed.error
        : parsed.error?.message || parsed.message || text.slice(0, 140);
    return `HTTP ${res.status}: ${msg}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callSingleProvider(
  entry: AIProviderEntry,
  systemPrompt: string,
  userPrompt: string
): Promise<string> {
  const model = entry.model || DEFAULT_AI_MODELS[entry.provider];

  if (entry.provider === "gemini") {
    const cleanKey = entry.apiKey.trim();
    const isAiStudioKey = cleanKey.startsWith("AIza");

    const callGemini = async (targetModel: string, useVertexExpress: boolean) => {
      const url = useVertexExpress
        ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(
            targetModel
          )}:generateContent?key=${encodeURIComponent(cleanKey)}`
        : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            targetModel
          )}:generateContent?key=${encodeURIComponent(cleanKey)}`;

      return fetchWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
      });
    };

    let useVertex = !isAiStudioKey;
    let res = await callGemini(model, useVertex);
    if (res.status === 404 && model !== "gemini-2.5-flash") {
      res = await callGemini("gemini-2.5-flash", useVertex);
    }
    if (res.status === 404 || res.status === 400 || res.status === 401 || res.status === 403) {
      // If one Google endpoint rejected the key format, try the alternate endpoint once
      const altRes = await callGemini("gemini-2.5-flash", !useVertex);
      if (altRes.ok) {
        res = altRes;
      }
    }
    if (!res.ok) {
      const detail = await readHttpErrorDetail(res);
      const keyHint = !isAiStudioKey
        ? " (Using Vertex Express endpoint for non-AIza key; or create a free AIza key at aistudio.google.com/apikey)"
        : "";
      throw new Error(`Gemini ${detail}${keyHint}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Empty Gemini response");
    return text;
  }

  if (entry.provider === "anthropic") {
    const res = await fetchWithTimeout("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": entry.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model,
        max_tokens: 600,
        temperature: 0.2,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Anthropic ${await readHttpErrorDetail(res)}`);
    }
    const data = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
    };
    const text = data.content?.find((c) => c.type === "text")?.text;
    if (!text) throw new Error("Empty Anthropic response");
    return text;
  }

  // OpenAI, OpenRouter, and Groq share the OpenAI Chat Completions format
  const endpointMap: Record<"openai" | "openrouter" | "groq", string> = {
    openai: "https://api.openai.com/v1/chat/completions",
    openrouter: "https://openrouter.ai/api/v1/chat/completions",
    groq: "https://api.groq.com/openai/v1/chat/completions",
  };

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${entry.apiKey}`,
  };
  if (entry.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://profithub-scanner.local";
    headers["X-Title"] = "ProfitHub Multi-Market Scanner";
  }

  const endpoint = endpointMap[entry.provider];

  const sendChatCompletion = async (targetModel: string) => {
    const body: Record<string, unknown> = {
      model: targetModel,
      temperature: 0.2,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    };
    if (entry.provider === "openai" || entry.provider === "groq") {
      body.response_format = { type: "json_object" };
    }

    return fetchWithTimeout(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  };

  let res = await sendChatCompletion(model);
  if (entry.provider === "groq" && (res.status === 404 || res.status === 429)) {
    for (const fallbackModel of GROQ_FALLBACK_MODELS) {
      if (fallbackModel === model) continue;
      const retryRes = await sendChatCompletion(fallbackModel);
      res = retryRes;
      if (retryRes.ok) break;
    }
  }

  if (!res.ok) {
    throw new Error(`${entry.provider} ${await readHttpErrorDetail(res)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error(`Empty ${entry.provider} response`);
  return cleanJsonText(text);
}

const AI_CACHE_TTL_MS = 120_000;
const GROQ_RATE_LIMIT_COOLDOWN_MS = 120_000;
let groqCooldownUntil = 0;
let cachedAIResult: {
  fingerprint: string;
  timestamp: number;
  recommendation: AIRecommendation;
} | null = null;

function computeCandidateFingerprint(
  eligible: readonly ScoredBotMatch[],
  snapshots: Map<string, MarketSnapshot>,
  riskMode: RiskMode,
  activeProviders: readonly AIProviderEntry[]
): string {
  const top3 = eligible
    .slice(0, 3)
    .map((m) => {
      const snap = snapshots.get(m.marketSymbol);
      return `${m.bot.id}@${m.marketSymbol}:${Math.round(m.finalScore / 5) * 5}:${snap?.price.regime ?? "UNK"}`;
    })
    .join("|");
  const provKey = activeProviders
    .map((p) => `${p.provider}:${p.model}`)
    .join(",");
  return `${riskMode}::${provKey}::${top3}`;
}

export function clearAICache(): void {
  cachedAIResult = null;
  groqCooldownUntil = 0;
}

export async function validateWithMultiAI(
  providers: readonly AIProviderEntry[],
  leaderboard: readonly ScoredBotMatch[],
  snapshots: Map<string, MarketSnapshot>,
  balanceUsd: number,
  riskMode: RiskMode
): Promise<{ recommendation: AIRecommendation; errors: string[] }> {
  const activeProviders = providers.filter(
    (p) => p.provider === "groq" && p.enabled && p.apiKey.trim().length > 0
  );
  const eligible = leaderboard.filter((m) => !m.filteredOut);

  if (
    activeProviders.length === 0 ||
    eligible.length === 0 ||
    Date.now() < groqCooldownUntil
  ) {
    return {
      recommendation: buildQuantFallbackRecommendation(leaderboard, riskMode),
      errors: [],
    };
  }

  const fingerprint = computeCandidateFingerprint(
    eligible,
    snapshots,
    riskMode,
    activeProviders
  );
  if (
    cachedAIResult &&
    cachedAIResult.fingerprint === fingerprint &&
    Date.now() - cachedAIResult.timestamp < AI_CACHE_TTL_MS
  ) {
    return { recommendation: cachedAIResult.recommendation, errors: [] };
  }

  const { systemPrompt, userPrompt } = buildAIPromptPayload(
    eligible.slice(0, 5),
    snapshots,
    balanceUsd,
    riskMode
  );

  const errors: string[] = [];
  for (const provider of activeProviders) {
    try {
      const text = await callSingleProvider(provider, systemPrompt, userPrompt);
      const modelUsed = provider.model || DEFAULT_AI_MODELS[provider.provider];
      const recommendation = mergeAIValidationWithQuant(
        text,
        leaderboard,
        riskMode,
        provider.provider,
        modelUsed
      );
      cachedAIResult = {
        fingerprint,
        timestamp: Date.now(),
        recommendation,
      };
      return { recommendation, errors };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("429")) {
        groqCooldownUntil = Date.now() + GROQ_RATE_LIMIT_COOLDOWN_MS;
      }
      errors.push(`${provider.provider}: ${msg}`);
    }
  }

  return {
    recommendation: buildQuantFallbackRecommendation(leaderboard, riskMode),
    errors,
  };
}

/**
 * Lightweight connectivity test for an AI provider key & model.
 */
export async function testAIProviderConnection(
  entry: AIProviderEntry
): Promise<{ ok: boolean; message: string }> {
  if (!entry.apiKey.trim()) {
    return { ok: false, message: "API Key is empty." };
  }
  try {
    await callSingleProvider(
      entry,
      'Reply strictly with JSON: {"ok": true}',
      'Ping test. Output {"ok": true}'
    );
    return {
      ok: true,
      message: `${entry.provider.toUpperCase()} (${entry.model || DEFAULT_AI_MODELS[entry.provider]}) connected!`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface RiseFallAIConfirmation {
  decision: "APPROVE" | "REJECT";
  verdict: "CONFIRM_RISE" | "CONFIRM_FALL" | "AVOID";
  confidence: number;
  providerUsed: AIProviderId;
  modelUsed: string;
  reasonEn: string;
  reasonSi: string;
  riskWarning: string | null;
}

/**
 * Token-efficient Strict Risk Officer prompt + Groq Primary -> Gemini Backup failover.
 * Rejects signals when Backtest Win Rate < 55%, RSI is overbought (>65 on RISE) / oversold (<35 on FALL),
 * or price is directly inside a Support/Resistance trap zone.
 */
export async function confirmRiseFallWithAI(
  providers: readonly AIProviderEntry[],
  signal: RiseFallMarketSignal,
  historicalStats: HistoricalPatternStats | null
): Promise<{ confirmation: RiseFallAIConfirmation | null; errors: string[] }> {
  const activeProviders = providers
    .filter((p) => p.enabled && p.apiKey.trim().length > 0 && p.provider === "groq");

  if (activeProviders.length === 0) {
    return {
      confirmation: null,
      errors: [
        "No active Groq API key configured. Add your Groq API key in Settings.",
      ],
    };
  }

  // Never present the indicator score/confidence as a backtest win rate:
  // without historical stats the win rate is simply unknown.
  const winRateText = historicalStats
    ? `${historicalStats.winRatePct}% (Past ${historicalStats.matchedOccurrences})`
    : "unknown (no historical sample)";
  const mtfTrend = signal.htfSummary
    ? `${signal.htfSummary} (${signal.mtfConfirmed === true ? "Aligned" : signal.mtfConfirmed === false ? "Conflict" : "Neutral"})`
    : "N/A";

  const systemPrompt =
    "You are a strict Deriv Synthetic Indices risk officer. Respond ONLY in valid JSON matching the requested schema.";

  const userPrompt = `Find red flags to REJECT bad trades.
Signal Data:
- Market: ${signal.symbol} (${signal.direction})
- RSI: ${signal.rsi.toFixed(1)} | ADX: ${signal.adx.toFixed(1)}
- Indicator Score: ${signal.indicatorScore ?? signal.confidence}/90 (uncalibrated, not a win probability)
- Backtest Win Rate: ${winRateText}
- MTF Trend: ${mtfTrend}
- Near S/R Zone: ${signal.nearSR ? "YES" : "NO"}

Rules: Reject if Backtest Win Rate is unknown or below 55%, RSI is overbought (>65 on RISE) or oversold (<35 on FALL), or Near S/R Zone is YES.
Respond ONLY in valid JSON:
{"decision": "APPROVE" or "REJECT", "reason": "Short reason in Sinhala (max 15 words)"}`;

  const errors: string[] = [];
  for (const provider of activeProviders) {
    try {
      const raw = await callSingleProvider(provider, systemPrompt, userPrompt);
      const cleaned = cleanJsonText(raw);
      const parsed = JSON.parse(cleaned) as {
        decision?: string;
        reason?: string;
        verdict?: "CONFIRM_RISE" | "CONFIRM_FALL" | "AVOID";
      };

      const isApproved =
        parsed.decision?.toUpperCase() === "APPROVE" ||
        parsed.verdict === "CONFIRM_RISE" ||
        parsed.verdict === "CONFIRM_FALL";

      const decision: "APPROVE" | "REJECT" = isApproved ? "APPROVE" : "REJECT";
      const verdict: RiseFallAIConfirmation["verdict"] = !isApproved
        ? "AVOID"
        : signal.direction === "FALL"
          ? "CONFIRM_FALL"
          : "CONFIRM_RISE";

      const reasonSi =
        parsed.reason ||
        (isApproved
          ? "සජීවී දර්ශක සහ අතීත දත්ත අනුව trade එක සුදුසුයි."
          : "අවදානම් සාධක හේතුවෙන් මෙම trade එක ප්‍රතික්ෂේප කරන ලදී.");

      return {
        confirmation: {
          decision,
          verdict,
          confidence: isApproved ? signal.confidence : Math.min(45, signal.confidence),
          providerUsed: provider.provider,
          modelUsed: provider.model || DEFAULT_AI_MODELS[provider.provider],
          reasonEn: `${decision}: ${reasonSi}`,
          reasonSi,
          riskWarning: !isApproved ? reasonSi : null,
        },
        errors,
      };
    } catch (err) {
      errors.push(
        `${provider.provider}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  return { confirmation: null, errors };
}

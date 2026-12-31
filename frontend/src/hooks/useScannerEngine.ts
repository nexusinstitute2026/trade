"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  analyzeOverUnderMarketsFromSnapshots,
  analyzeRiseFallMarketsFromSnapshots,
  buildBotLeaderboard,
  buildQuantFallbackRecommendation,
  clearAICache,
  computeRiseFallPaperStats,
  DEFAULT_AI_MODELS,
  formatCrashPumpTelegramMessage,
  formatTelegramSignalMessage,
  MARKETS,
  MarketStore,
  predictCrashOrPump,
  sendTelegramMessage,
  validateWithMultiAI,
  type AIProviderEntry,
  type AIProviderId,
  type AIRecommendation,
  type BotCategory,
  type BotDefinition,
  type BotPerformanceSummary,
  type BotsCatalogFile,
  type CrashPumpPrediction,
  type MarketSnapshot,
  type PaperTrade,
  type RiskMode,
  type SessionStatus,
  type StreamPayload,
  type TelegramAlertConfig,
  type UserConfig,
} from "@profithub/shared";
import catalogJson from "@/data/bots_catalog.json";
import {
  getEnvFirebaseConfig,
  initBrowserFirestore,
  loadTradesFromBrowserFirestore,
  saveTradeToBrowserFirestore,
  type FirebaseWebConfig,
} from "@/lib/firebaseClient";
import { playSignalChime } from "@/lib/sound";

export interface AppSettings {
  backendUrl: string;
  preferBrowserMode: boolean;
  derivAppId: string;
  aiProviders: AIProviderEntry[];
  firebaseConfig: FirebaseWebConfig | null;
  telegram: TelegramAlertConfig;
}

const DEFAULT_TELEGRAM_CONFIG: TelegramAlertConfig = {
  enabled: false,
  botToken: "",
  chatId: "",
  minConfidence: 90,
};

const DEFAULT_PROVIDERS: AIProviderEntry[] = [
  {
    provider: "groq",
    enabled: false,
    apiKey: "",
    model: DEFAULT_AI_MODELS.groq,
  },
];

export interface AutoTradeSettings {
  derivToken: string; // sessionStorage ONLY — never stored in Firebase or localStorage
  demoOnly: boolean;
  maxStakeUsd: number;
}

const DEFAULT_AUTO_TRADE: AutoTradeSettings = {
  derivToken: "",
  demoOnly: true,
  maxStakeUsd: 5,
};

const STORAGE_SETTINGS_KEY = "profithub_scanner_settings_v2";
const STORAGE_CONFIG_KEY = "profithub_user_config_v2";
const STORAGE_BOTS_KEY = "profithub_custom_bots_v2";
const STORAGE_SESSION_START_KEY = "profithub_session_start_v1";
const STORAGE_AUTO_TRADE_PREFS_KEY = "profithub_autotrade_prefs_v1";
const SESSION_DERIV_TOKEN_KEY = "profithub_deriv_token_session_v1";

function getStartOfTodayIso(): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
}

function detectDefaultBackendUrl(): string {
  const envUrl = process.env.NEXT_PUBLIC_API_URL?.trim() || "";
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    const isLocalHost = host === "localhost" || host === "127.0.0.1";
    if (!isLocalHost) {
      return envUrl && !envUrl.includes("localhost") && !envUrl.includes("127.0.0.1")
        ? envUrl
        : "";
    }
    return envUrl || "http://localhost:3001";
  }
  return envUrl && !envUrl.includes("localhost") && !envUrl.includes("127.0.0.1")
    ? envUrl
    : "";
}

function summarizePaperTrades(
  trades: PaperTrade[],
  storageMode: "firebase" | "local_json" | "browser_memory"
) {
  const map = new Map<string, PaperTrade[]>();
  for (const t of trades) {
    const arr = map.get(t.bot_id) ?? [];
    arr.push(t);
    map.set(t.bot_id, arr);
  }
  const summaries: BotPerformanceSummary[] = [];
  for (const [botId, list] of map.entries()) {
    let wins = 0;
    let losses = 0;
    let pending = 0;
    let curLoss = 0;
    let maxLoss = 0;
    let equity = 0;
    let peak = 0;
    let maxDd = 0;
    let confSum = 0;
    for (const t of list) {
      confSum += t.confidence;
      if (t.status === "PENDING") {
        pending++;
        continue;
      }
      if (t.status === "WIN") {
        wins++;
        curLoss = 0;
      } else {
        losses++;
        curLoss++;
        if (curLoss > maxLoss) maxLoss = curLoss;
      }
      equity += t.pnl_usd;
      if (equity > peak) peak = equity;
      const dd = peak - equity;
      if (dd > maxDd) maxDd = dd;
    }
    const settled = wins + losses;
    const latest = list[list.length - 1];
    summaries.push({
      bot_id: botId,
      bot_name: latest.bot_name,
      bot_category: latest.bot_category,
      total_trades: list.length,
      wins,
      losses,
      pending,
      win_rate_pct: settled > 0 ? Number(((wins / settled) * 100).toFixed(1)) : 0,
      max_consecutive_losses: maxLoss,
      max_drawdown_usd: Number(maxDd.toFixed(2)),
      net_pnl_usd: Number(equity.toFixed(2)),
      avg_confidence: Number((confSum / list.length).toFixed(1)),
      last_trade_at: latest.created_at,
    });
  }
  summaries.sort((a, b) => b.total_trades - a.total_trades);
  return {
    storageMode,
    summaries,
    recentTrades: trades.slice(-40).reverse(),
    // Stats use the full loaded set (up to 250 from Firestore / 400 in
    // browser memory), not just the recent-40 display window.
    riseFall: computeRiseFallPaperStats(trades),
  };
}

export function useScannerEngine() {
  const [config, setConfig] = useState<UserConfig>({
    balanceUsd: 100,
    riskMode: "BALANCED",
    categoryFilter: "ALL",
    language: "en",
    soundAlerts: true,
    dailyProfitTargetUsd: 10,
    dailyLossLimitUsd: 10,
  });
  const [sessionStartIso, setSessionStartIso] = useState<string>("");
  const [autoTrade, setAutoTrade] = useState<AutoTradeSettings>(DEFAULT_AUTO_TRADE);

  const [settings, setSettings] = useState<AppSettings>(() => {
    const envFb = getEnvFirebaseConfig();
    const rawEnvUrl = process.env.NEXT_PUBLIC_API_URL?.trim() || "";
    const ssrBackend =
      rawEnvUrl && !rawEnvUrl.includes("localhost") && !rawEnvUrl.includes("127.0.0.1")
        ? rawEnvUrl
        : "";
    return {
      backendUrl: ssrBackend,
      preferBrowserMode: !ssrBackend,
      derivAppId: process.env.NEXT_PUBLIC_DERIV_APP_ID || "1089",
      aiProviders: DEFAULT_PROVIDERS,
      firebaseConfig: envFb,
      telegram: DEFAULT_TELEGRAM_CONFIG,
    };
  });

  const [bots, setBots] = useState<BotDefinition[]>(() =>
    (catalogJson as BotsCatalogFile).bots.map((b) => ({
      ...b,
      enabled: b.enabled !== false,
      favorite: Boolean(b.favorite),
    }))
  );

  const [runtimeMode, setRuntimeMode] = useState<"backend" | "browser">("browser");
  const [hydrated, setHydrated] = useState(false);
  const [payload, setPayload] = useState<StreamPayload | null>(null);

  // Hydrate client-only localStorage & localhost backend detection after mount
  // so SSR and initial client render match cleanly with zero hydration mismatch.
  useEffect(() => {
    try {
      const savedConfig = localStorage.getItem(STORAGE_CONFIG_KEY);
      if (savedConfig) {
        const parsed = JSON.parse(savedConfig) as UserConfig;
        setConfig({
          dailyProfitTargetUsd: 10,
          dailyLossLimitUsd: 10,
          ...parsed,
        });
      }
    } catch {
      // ignore
    }

    const todayStart = getStartOfTodayIso();
    try {
      const savedSessionStart = localStorage.getItem(STORAGE_SESSION_START_KEY);
      if (
        savedSessionStart &&
        new Date(savedSessionStart).toDateString() === new Date().toDateString()
      ) {
        setSessionStartIso(savedSessionStart);
      } else {
        localStorage.setItem(STORAGE_SESSION_START_KEY, todayStart);
        setSessionStartIso(todayStart);
      }
    } catch {
      setSessionStartIso(todayStart);
    }

    try {
      const token = sessionStorage.getItem(SESSION_DERIV_TOKEN_KEY) || "";
      const prefsRaw = localStorage.getItem(STORAGE_AUTO_TRADE_PREFS_KEY);
      const prefs = prefsRaw
        ? (JSON.parse(prefsRaw) as Partial<AutoTradeSettings>)
        : {};
      setAutoTrade({
        derivToken: token,
        demoOnly: prefs.demoOnly !== false,
        maxStakeUsd:
          typeof prefs.maxStakeUsd === "number" && prefs.maxStakeUsd > 0
            ? prefs.maxStakeUsd
            : 5,
      });
    } catch {
      // ignore
    }

    const detectedBackend = detectDefaultBackendUrl();
    const envFb = getEnvFirebaseConfig();
    let nextSettings: AppSettings = {
      backendUrl: detectedBackend,
      preferBrowserMode: !detectedBackend,
      derivAppId: process.env.NEXT_PUBLIC_DERIV_APP_ID || "1089",
      aiProviders: DEFAULT_PROVIDERS,
      firebaseConfig: envFb,
      telegram: DEFAULT_TELEGRAM_CONFIG,
    };
    try {
      const savedSettings = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (savedSettings) {
        const parsed = JSON.parse(savedSettings) as Partial<AppSettings>;
        const isHostedRemote =
          typeof window !== "undefined" &&
          window.location.hostname !== "localhost" &&
          window.location.hostname !== "127.0.0.1";
        const savedBackend = parsed.backendUrl ?? detectedBackend;
        const safeBackend =
          isHostedRemote &&
          (savedBackend.includes("localhost") || savedBackend.includes("127.0.0.1"))
            ? ""
            : savedBackend;
        let resolvedFb = parsed.firebaseConfig ?? envFb;
        let migratedFb = false;
        if (
          envFb &&
          (!resolvedFb ||
            resolvedFb.projectId === "gksmartlms" ||
            !resolvedFb.projectId ||
            !resolvedFb.apiKey ||
            !resolvedFb.appId)
        ) {
          resolvedFb = envFb;
          migratedFb = true;
        } else if (resolvedFb && !resolvedFb.databaseURL?.trim()) {
          resolvedFb = {
            ...resolvedFb,
            databaseURL:
              envFb?.databaseURL ||
              `https://${resolvedFb.projectId}-default-rtdb.firebaseio.com`,
          };
          migratedFb = true;
        }
        nextSettings = {
          backendUrl: safeBackend,
          preferBrowserMode: safeBackend ? (parsed.preferBrowserMode ?? false) : true,
          derivAppId:
            parsed.derivAppId ||
            process.env.NEXT_PUBLIC_DERIV_APP_ID ||
            "1089",
          aiProviders: parsed.aiProviders?.length
            ? parsed.aiProviders
                .filter((p) => p.provider === "groq")
                .map((p) =>
                  p.model === "llama-3.3-70b-versatile"
                    ? { ...p, model: DEFAULT_AI_MODELS.groq }
                    : p
                )
            : DEFAULT_PROVIDERS,
          firebaseConfig: resolvedFb,
          telegram: parsed.telegram
            ? {
                ...DEFAULT_TELEGRAM_CONFIG,
                ...parsed.telegram,
                minConfidence: Math.max(90, parsed.telegram.minConfidence ?? 90),
              }
            : DEFAULT_TELEGRAM_CONFIG,
        };
        if (migratedFb) {
          try {
            localStorage.setItem(
              STORAGE_SETTINGS_KEY,
              JSON.stringify(nextSettings)
            );
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
    setSettings(nextSettings);
    setRuntimeMode(
      nextSettings.preferBrowserMode || !nextSettings.backendUrl
        ? "browser"
        : "backend"
    );

    try {
      const savedBots = localStorage.getItem(STORAGE_BOTS_KEY);
      if (savedBots) {
        const parsed = JSON.parse(savedBots) as BotDefinition[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const savedMap = new Map(parsed.map((b) => [b.id, b]));
          const mergedCatalog = (catalogJson as BotsCatalogFile).bots.map(
            (b) => {
              const prev = savedMap.get(b.id);
              return {
                ...b,
                enabled: prev ? prev.enabled !== false : b.enabled !== false,
                favorite: prev ? Boolean(prev.favorite) : Boolean(b.favorite),
              };
            }
          );
          const customBots = parsed.filter((b) => b.custom);
          setBots([...mergedCatalog, ...customBots]);
        }
      }
    } catch {
      // ignore
    }
    setHydrated(true);
  }, []);

  const configRef = useRef(config);
  configRef.current = config;
  const botsRef = useRef(bots);
  botsRef.current = bots;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const lastAlertKeyRef = useRef<string>("");

  const storeRef = useRef<MarketStore | null>(null);
  const paperTradesRef = useRef<PaperTrade[]>([]);
  const lastPaperOpenRef = useRef<Map<string, number>>(new Map());
  const lastTelegramAlertRef = useRef<Map<string, number>>(new Map());
  const lastCrashPumpAlertRef = useRef<Map<string, number>>(new Map());
  const lastAIRecRef = useRef<AIRecommendation | null>(null);
  const lastAIErrorsRef = useRef<string[]>([]);
  const aiCycleTriggerRef = useRef<(() => void) | null>(null);
  const sessionStatusRef = useRef<SessionStatus>("ACTIVE");

  // Session P&L counts settled paper trades since the session start
  // (start of today, or the last manual reset). Auto-opened paper trades
  // are included, so this can move without the user placing a trade.
  // Before hydration sets the session start, report 0 rather than
  // counting the entire trade history.
  const sessionPnL = !sessionStartIso
    ? 0
    : Number(
        (payload?.paperStats.recentTrades ?? [])
          .filter(
            (t) => t.status !== "PENDING" && t.created_at >= sessionStartIso
          )
          .reduce((acc, t) => acc + t.pnl_usd, 0)
          .toFixed(2)
      );

  const profitTarget = config.dailyProfitTargetUsd ?? 10;
  const lossLimit = config.dailyLossLimitUsd ?? 10;
  const sessionStatus: SessionStatus =
    profitTarget > 0 && sessionPnL >= profitTarget
      ? "PROFIT_TARGET_HIT"
      : lossLimit > 0 && sessionPnL <= -lossLimit
        ? "LOSS_LIMIT_HIT"
        : "ACTIVE";
  sessionStatusRef.current = sessionStatus;

  const resetSession = useCallback(() => {
    const nowIso = new Date().toISOString();
    setSessionStartIso(nowIso);
    try {
      localStorage.setItem(STORAGE_SESSION_START_KEY, nowIso);
    } catch {
      // ignore
    }
    setHydrated(true);
  }, []);

  const saveAutoTrade = useCallback((next: AutoTradeSettings) => {
    setAutoTrade(next);
    try {
      if (next.derivToken.trim()) {
        sessionStorage.setItem(SESSION_DERIV_TOKEN_KEY, next.derivToken.trim());
      } else {
        sessionStorage.removeItem(SESSION_DERIV_TOKEN_KEY);
      }
      localStorage.setItem(
        STORAGE_AUTO_TRADE_PREFS_KEY,
        JSON.stringify({
          demoOnly: next.demoOnly,
          maxStakeUsd: next.maxStakeUsd,
        })
      );
    } catch {
      // ignore
    }
    setHydrated(true);
  }, []);

  // Audio chime on new RUN_BOT >= 80% signal
  useEffect(() => {
    const top = payload?.recommendation?.top_recommendation;
    if (!top || !config.soundAlerts) return;
    if (top.status === "RUN_BOT" && top.confidence >= 80) {
      const key = `${top.bot_id}:${top.market_symbol}:${top.status}`;
      if (lastAlertKeyRef.current !== key) {
        lastAlertKeyRef.current = key;
        playSignalChime();
      }
    }
  }, [payload?.recommendation?.top_recommendation, config.soundAlerts]);

  // Persist config & bots locally
  const updateConfig = useCallback(
    (patch: Partial<UserConfig>) => {
      setConfig((prev) => {
        const next = { ...prev, ...patch };
        try {
          localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        if (patch.riskMode || patch.categoryFilter) {
          lastAIRecRef.current = null;
          clearAICache();
          setTimeout(() => aiCycleTriggerRef.current?.(), 50);
        }
        if (runtimeMode === "backend" && settingsRef.current.backendUrl) {
          void fetch(`${settingsRef.current.backendUrl}/api/config`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              balanceUsd: next.balanceUsd,
              riskMode: next.riskMode,
              categoryFilter: next.categoryFilter,
            }),
          }).catch(() => {});
        }
        return next;
      });
    },
    [runtimeMode]
  );

  const saveSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    const useBrowser = next.preferBrowserMode || !next.backendUrl.trim();
    setRuntimeMode(useBrowser ? "browser" : "backend");
    lastAIRecRef.current = null;
    lastAIErrorsRef.current = [];
    clearAICache();
    if (useBrowser) {
      setTimeout(() => aiCycleTriggerRef.current?.(), 50);
    }

    if (!useBrowser && next.backendUrl.trim()) {
      void fetch(`${next.backendUrl}/api/ai/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providers: next.aiProviders }),
      }).catch(() => {});
      void fetch(`${next.backendUrl}/api/alerts/telegram/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next.telegram),
      }).catch(() => {});
    }
  }, []);

  const toggleBot = useCallback(
    (id: string, updates: { enabled?: boolean; favorite?: boolean }) => {
      setBots((prev) => {
        const next = prev.map((b) => (b.id === id ? { ...b, ...updates } : b));
        try {
          localStorage.setItem(STORAGE_BOTS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      if (runtimeMode === "backend" && settingsRef.current.backendUrl) {
        void fetch(`${settingsRef.current.backendUrl}/api/catalog/toggle`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ...updates }),
        }).catch(() => {});
      }
    },
    [runtimeMode]
  );

  const addCustomBot = useCallback(
    (bot: Omit<BotDefinition, "id" | "custom">) => {
      const created: BotDefinition = {
        ...bot,
        id: `custom_${Date.now()}`,
        enabled: true,
        favorite: false,
        custom: true,
      };
      setBots((prev) => {
        const next = [...prev, created];
        try {
          localStorage.setItem(STORAGE_BOTS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      if (runtimeMode === "backend" && settingsRef.current.backendUrl) {
        void fetch(`${settingsRef.current.backendUrl}/api/catalog/add`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bot),
        }).catch(() => {});
      }
    },
    [runtimeMode]
  );

  const fetchMarketSnapshot = useCallback(
    async (symbol: string): Promise<MarketSnapshot | null> => {
      if (runtimeMode === "browser" && storeRef.current) {
        return storeRef.current.getSnapshot(symbol) ?? null;
      }
      if (settingsRef.current.backendUrl) {
        try {
          const res = await fetch(
            `${settingsRef.current.backendUrl}/api/market/${encodeURIComponent(symbol)}`
          );
          if (res.ok) return (await res.json()) as MarketSnapshot;
        } catch {
          // fallback below
        }
      }
      return storeRef.current?.getSnapshot(symbol) ?? null;
    },
    [runtimeMode]
  );

  // Mode 1: Fastify Backend SSE (auto-falls back to Browser WS if unreachable)
  useEffect(() => {
    if (!hydrated || runtimeMode !== "backend" || !settings.backendUrl.trim()) return;

    let cancelled = false;
    let es: EventSource | null = null;
    let failCount = 0;

    // Push initial user config & sync catalog
    void fetch(`${settings.backendUrl}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        balanceUsd: configRef.current.balanceUsd,
        riskMode: configRef.current.riskMode,
        categoryFilter: configRef.current.categoryFilter,
      }),
    }).catch(() => {});

    es = new EventSource(`${settings.backendUrl}/api/stream`);
    es.onmessage = (ev) => {
      if (cancelled) return;
      failCount = 0;
      try {
        const data = JSON.parse(ev.data) as StreamPayload;
        setPayload(data);
      } catch {
        // ignore parse error
      }
    };
    es.onerror = () => {
      failCount++;
      if (failCount >= 2 && !cancelled) {
        es?.close();
        setRuntimeMode("browser");
      }
    };

    return () => {
      cancelled = true;
      es?.close();
    };
  }, [hydrated, runtimeMode, settings.backendUrl]);

  // Mode 2: GitHub Pages / Direct Browser Deriv WS + Quant + Multi-AI + Firebase Firestore
  useEffect(() => {
    if (!hydrated || runtimeMode !== "browser") return;

    const store = new MarketStore(300, 50);
    storeRef.current = store;

    const db = initBrowserFirestore(settings.firebaseConfig);
    if (db) {
      void loadTradesFromBrowserFirestore(db).then((loaded) => {
        if (loaded.length > 0) {
          paperTradesRef.current = loaded;
        }
      });
    }

    let ws: WebSocket | null = null;
    let stopped = false;
    let connected = false;
    let reconnectAttempt = 0;
    let endpointIndex = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const settleTickInBrowser = (symbol: string, quote: number, digit: number) => {
      const snap = store.getSnapshot(symbol);
      for (const t of paperTradesRef.current) {
        if (t.status !== "PENDING" || t.market_symbol !== symbol) continue;
        t.ticks_elapsed += 1;
        if (t.ticks_elapsed >= t.ticks_to_settle) {
          const pred = t.prediction_digit ?? 2;
          let won = false;
          switch (t.contract_type) {
            case "DIGITDIFF":
              won = digit !== pred;
              break;
            case "DIGITMATCH":
              won = digit === pred;
              break;
            case "DIGITOVER":
              won = digit > pred;
              break;
            case "DIGITUNDER":
              won = digit < pred;
              break;
            case "DIGITEVEN":
              won = digit % 2 === 0;
              break;
            case "DIGITODD":
              won = digit % 2 !== 0;
              break;
            case "PUT":
              won = quote < t.entry_quote;
              break;
            case "ACCU":
              won =
                !snap ||
                snap.price.returnStdDev === 0 ||
                Math.abs(quote - t.entry_quote) / (t.entry_quote || 1) <=
                  snap.price.returnStdDev * 3.5;
              break;
            default:
              won = quote > t.entry_quote;
          }
          t.status = won ? "WIN" : "LOSS";
          t.exit_quote = quote;
          t.exit_digit = digit;
          const mult =
            t.contract_type === "DIGITDIFF"
              ? 0.095
              : t.contract_type === "DIGITMATCH"
                ? 8.0
                : t.contract_type === "ACCU"
                  ? 0.05
                  : t.contract_type === "DIGITOVER" || t.contract_type === "DIGITUNDER"
                    ? 0.4
                    : 0.95;
          t.pnl_usd = won ? Number((t.stake_usd * mult).toFixed(2)) : -t.stake_usd;
          t.settled_at = new Date().toISOString();
          if (db) void saveTradeToBrowserFirestore(db, t);
        }
      }
    };

    const appId = (settingsRef.current.derivAppId || "1089").trim();
    const isNumericLegacyId = /^\d+$/.test(appId);
    const customUrl = process.env.NEXT_PUBLIC_DERIV_WS_URL?.trim();
    const endpoints = [
      ...(customUrl ? [customUrl] : []),
      "wss://api.derivws.com/trading/v1/options/ws/public",
      ...(isNumericLegacyId
        ? [
            `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId)}`,
            `wss://ws.binaryws.com/websockets/v3?app_id=${encodeURIComponent(appId)}`,
          ]
        : []),
    ];

    const connect = () => {
      if (stopped) return;
      const url = endpoints[endpointIndex % endpoints.length];
      let opened = false;
      ws = new WebSocket(url);

      ws.onopen = () => {
        opened = true;
        connected = true;
        reconnectAttempt = 0;
        MARKETS.forEach((m, idx) => {
          setTimeout(() => {
            if (ws?.readyState !== WebSocket.OPEN) return;
            ws.send(
              JSON.stringify({
                ticks_history: m.symbol,
                adjust_start_time: 1,
                count: 250,
                end: "latest",
                style: "ticks",
                subscribe: 1,
              })
            );
          }, idx * 125);
        });

        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ ping: 1 }));
          }
        }, 25000);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            msg_type?: string;
            echo_req?: { ticks_history?: string };
            pip_size?: number;
            history?: { prices?: number[]; times?: number[] };
            tick?: {
              symbol?: string;
              quote?: number;
              epoch?: number;
              pip_size?: number;
            };
          };

          if (msg.msg_type === "history" && msg.history && msg.echo_req?.ticks_history) {
            store.ingestHistory(
              msg.echo_req.ticks_history,
              msg.history.prices ?? [],
              msg.history.times ?? [],
              msg.pip_size
            );
          } else if (
            msg.msg_type === "tick" &&
            msg.tick?.symbol &&
            typeof msg.tick.quote === "number"
          ) {
            const tick = store.ingestTickFast(
              msg.tick.symbol,
              msg.tick.quote,
              msg.tick.epoch ?? Math.floor(Date.now() / 1000),
              msg.tick.pip_size
            );
            if (tick) {
              settleTickInBrowser(
                tick.symbol,
                tick.quote,
                tick.lastDigit
              );
            }
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        connected = false;
        if (pingTimer) clearInterval(pingTimer);
        if (!opened) {
          endpointIndex = (endpointIndex + 1) % endpoints.length;
        }
        if (!stopped) {
          const delay = Math.min(30000, 1000 * 2 ** reconnectAttempt);
          reconnectAttempt++;
          reconnectTimer = setTimeout(connect, delay);
        }
      };
    };

    connect();

    // Update UI every 600ms (skip recomputation if neither market version nor config changed)
    let lastUiSig = "";
    const uiTimer = setInterval(() => {
      const sig = `${store.getVersion()}:${connected}:${configRef.current.balanceUsd}:${configRef.current.riskMode}:${configRef.current.categoryFilter}:${botsRef.current.length}:${paperTradesRef.current.length}:${lastAIRecRef.current?.timestamp ?? ""}:${lastAIErrorsRef.current.join(",")}`;
      if (sig === lastUiSig) return;
      lastUiSig = sig;
      const snapshots = store.getAllSnapshots();
      const leaderboard = buildBotLeaderboard(
        botsRef.current.filter((b) => b.enabled !== false),
        snapshots,
        configRef.current.balanceUsd,
        configRef.current.riskMode,
        configRef.current.categoryFilter
      );
      const recommendation =
        lastAIRecRef.current &&
        lastAIRecRef.current.user_risk_mode === configRef.current.riskMode
          ? lastAIRecRef.current
          : buildQuantFallbackRecommendation(leaderboard, configRef.current.riskMode);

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

      setPayload({
        type: "snapshot",
        timestamp: Date.now(),
        derivConnected: connected,
        marketsWarmedUp: store.getWarmedUpCount(),
        totalMarkets: MARKETS.length,
        recommendation,
        aiErrors: lastAIErrorsRef.current,
        crashPumpAlerts,
        riseFallSignals,
        overUnderSignals,
        leaderboard,
        marketSummaries,
        paperStats: summarizePaperTrades(
          paperTradesRef.current,
          db ? "firebase" : "browser_memory"
        ),
      });
    }, 600);

    // Multi-AI + Paper Trade Cycle every 20s
    const aiCycle = async () => {
      const snapshots = store.getAllSnapshots();
      if (snapshots.length === 0) return;
      const leaderboard = buildBotLeaderboard(
        botsRef.current.filter((b) => b.enabled !== false),
        snapshots,
        configRef.current.balanceUsd,
        configRef.current.riskMode,
        configRef.current.categoryFilter
      );
      const snapMap = new Map(snapshots.map((s) => [s.symbol, s]));
      const onOverUnderPage =
        typeof window !== "undefined" &&
        window.location.pathname.includes("/over-under");
      const { recommendation, errors } = onOverUnderPage
        ? {
            recommendation: buildQuantFallbackRecommendation(
              leaderboard,
              configRef.current.riskMode
            ),
            errors: [] as string[],
          }
        : await validateWithMultiAI(
            settingsRef.current.aiProviders,
            leaderboard,
            snapMap,
            configRef.current.balanceUsd,
            configRef.current.riskMode
          );
      lastAIRecRef.current = recommendation;
      lastAIErrorsRef.current = errors;

      const top = recommendation.top_recommendation;
      if (sessionStatusRef.current !== "ACTIVE") {
        return;
      }

      const tg = settingsRef.current.telegram;
      const minTgConf = Math.max(90, tg?.minConfidence || 90);
      if (tg?.enabled && tg.botToken.trim() && tg.chatId.trim()) {
        for (const s of snapshots) {
          if (!s.warmedUp) continue;
          const alert = predictCrashOrPump(s);
          const peakProb = Math.max(alert.probabilityDrop, alert.probabilityPump);
          if (
            peakProb >= minTgConf &&
            (alert.warningLevel === "CRITICAL_DUMP_RISK" ||
              alert.warningLevel === "HIGH_PUMP_CHANCE")
          ) {
            const cpKey = `${alert.symbol}:${alert.warningLevel}`;
            const nowCp = Date.now();
            const prevCp = lastCrashPumpAlertRef.current.get(cpKey) ?? 0;
            if (nowCp - prevCp >= 15 * 60 * 1000) {
              const cpMsg = formatCrashPumpTelegramMessage(alert, s.name);
              if (cpMsg) {
                lastCrashPumpAlertRef.current.set(cpKey, nowCp);
                void sendTelegramMessage(tg.botToken, tg.chatId, cpMsg);
              }
            }
          }
        }
      }
      if (
        tg?.enabled &&
        tg.botToken.trim() &&
        tg.chatId.trim() &&
        top &&
        top.status !== "HOLD_NO_EDGE" &&
        top.confidence >= minTgConf
      ) {
        const tgKey = `${top.bot_id}:${top.market_symbol}`;
        const now = Date.now();
        const prevTg = lastTelegramAlertRef.current.get(tgKey) ?? 0;
        if (now - prevTg >= 15 * 60 * 1000) {
          const msg = formatTelegramSignalMessage(recommendation);
          if (msg) {
            lastTelegramAlertRef.current.set(tgKey, now);
            void sendTelegramMessage(tg.botToken, tg.chatId, msg);
          }
        }
      }

      if (top && top.confidence >= 85 && top.status !== "HOLD_NO_EDGE") {
        const key = `${top.bot_id}:${top.market_symbol}`;
        const now = Date.now();
        const prev = lastPaperOpenRef.current.get(key) ?? 0;
        const snap = snapMap.get(top.market_symbol);
        if (now - prev >= 30_000 && snap) {
          lastPaperOpenRef.current.set(key, now);
          const contractType = top.suggested_settings.contract_type ?? "CALL";
          const isDigit = contractType.startsWith("DIGIT");
          const trade: PaperTrade = {
            id: `pt_${now}_${Math.random().toString(36).slice(2, 7)}`,
            bot_id: top.bot_id,
            bot_name: top.bot_name,
            bot_category: top.bot_category,
            market_symbol: top.market_symbol,
            market_name: top.market_name,
            contract_type: contractType,
            prediction_digit: top.suggested_settings.prediction_digit ?? top.target_digit,
            signal_direction: top.suggested_settings.signal_direction ?? top.signal,
            entry_quote: snap.price.lastPrice,
            confidence: top.confidence,
            stake_usd: top.suggested_settings.suggested_stake_usd || 1,
            pnl_usd: 0,
            status: "PENDING",
            ticks_to_settle: isDigit ? 1 : 5,
            ticks_elapsed: 0,
            created_at: new Date().toISOString(),
          };
          paperTradesRef.current = [...paperTradesRef.current.slice(-399), trade];
          if (db) void saveTradeToBrowserFirestore(db, trade);
        }
      }
    };

    aiCycleTriggerRef.current = () => {
      void aiCycle();
    };
    const aiTimer = setInterval(() => void aiCycle(), 90_000);
    const initialAi = setTimeout(() => void aiCycle(), 8_000);

    return () => {
      stopped = true;
      aiCycleTriggerRef.current = null;
      clearInterval(uiTimer);
      clearInterval(aiTimer);
      clearTimeout(initialAi);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      ws?.close();
    };
  }, [hydrated, runtimeMode, settings.derivAppId, settings.firebaseConfig]);

  return {
    config,
    updateConfig,
    settings,
    saveSettings,
    bots,
    toggleBot,
    addCustomBot,
    runtimeMode,
    payload,
    fetchMarketSnapshot,
    sessionPnL,
    sessionStatus,
    resetSession,
    autoTrade,
    saveAutoTrade,
  };
}

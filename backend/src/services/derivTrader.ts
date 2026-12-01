import WebSocket from "ws";

export interface DerivTradeRequest {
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
}

export interface DerivTradeResult {
  ok: boolean;
  contractId?: number;
  buyPrice?: number;
  payout?: number;
  longcode?: string;
  isVirtual?: boolean;
  currency?: string;
  balanceAfter?: number;
  error?: string;
}

function resolveAuthenticatedWsUrl(appId = "1089", customWsUrl?: string): string {
  const trimmed = customWsUrl?.trim();
  if (trimmed && !trimmed.includes("/public")) {
    return trimmed;
  }
  return `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId)}`;
}

/**
 * Execute a single Deriv contract via WebSocket authorize + buy.
 */
export async function executeDerivTrade(
  req: DerivTradeRequest,
  appId = "1089",
  customWsUrl?: string
): Promise<DerivTradeResult> {
  const token = req.token.trim();
  if (!token) {
    return { ok: false, error: "Deriv API token is required." };
  }
  if (req.stakeUsd <= 0) {
    return { ok: false, error: "Stake must be greater than $0." };
  }
  if (req.stakeUsd > req.maxStakeUsd) {
    return {
      ok: false,
      error: `Stake $${req.stakeUsd.toFixed(2)} exceeds Max Stake Limit ($${req.maxStakeUsd.toFixed(2)}).`,
    };
  }

  const wsUrl = resolveAuthenticatedWsUrl(appId, customWsUrl);

  return new Promise<DerivTradeResult>((resolve) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      resolve({ ok: false, error: "Deriv trade execution timed out." });
    }, 15_000);

    let currency = "USD";
    let isVirtual = true;

    ws.on("open", () => {
      ws.send(JSON.stringify({ authorize: token }));
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          msg_type?: string;
          error?: { message?: string };
          authorize?: {
            currency?: string;
            is_virtual?: number;
            loginid?: string;
          };
          buy?: {
            contract_id?: number;
            buy_price?: number;
            payout?: number;
            longcode?: string;
            balance_after?: number;
          };
        };

        if (msg.error) {
          clearTimeout(timer);
          ws.close();
          resolve({ ok: false, error: msg.error.message || "Deriv API error" });
          return;
        }

        if (msg.msg_type === "authorize" && msg.authorize) {
          isVirtual =
            msg.authorize.is_virtual === 1 ||
            Boolean(msg.authorize.loginid?.startsWith("VRTC"));
          currency = msg.authorize.currency || "USD";

          if (req.demoOnly && !isVirtual) {
            clearTimeout(timer);
            ws.close();
            resolve({
              ok: false,
              error:
                "Demo-Only safety lock is ON — real-money Deriv tokens are blocked.",
            });
            return;
          }

          const isAccu = req.contractType === "ACCU";
          const growthPct = Number(
            (req.growthRate || "1%").replace("%", "").trim()
          );
          const growthRateDecimal = Number.isFinite(growthPct)
            ? Math.min(0.05, Math.max(0.01, growthPct / 100))
            : 0.01;

          const parameters: Record<string, unknown> = {
            amount: Number(req.stakeUsd.toFixed(2)),
            basis: "stake",
            contract_type: req.contractType,
            currency,
            symbol: req.symbol,
          };

          if (isAccu) {
            parameters.growth_rate = growthRateDecimal;
          } else {
            parameters.duration = req.durationTicks ?? (req.contractType.startsWith("DIGIT") ? 1 : 5);
            parameters.duration_unit = req.durationUnit ?? "t";
            if (
              typeof req.predictionDigit === "number" &&
              ["DIGITDIFF", "DIGITMATCH", "DIGITOVER", "DIGITUNDER"].includes(
                req.contractType
              )
            ) {
              parameters.barrier = String(req.predictionDigit);
            }
          }

          ws.send(
            JSON.stringify({
              buy: 1,
              price: Number(req.stakeUsd.toFixed(2)),
              parameters,
            })
          );
          return;
        }

        if (msg.msg_type === "buy" && msg.buy) {
          clearTimeout(timer);
          ws.close();
          resolve({
            ok: true,
            contractId: msg.buy.contract_id,
            buyPrice: msg.buy.buy_price,
            payout: msg.buy.payout,
            longcode: msg.buy.longcode,
            isVirtual,
            currency,
            balanceAfter: msg.buy.balance_after,
          });
        }
      } catch (err) {
        clearTimeout(timer);
        ws.close();
        resolve({
          ok: false,
          error: err instanceof Error ? err.message : "Invalid Deriv response",
        });
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        error: err instanceof Error ? err.message : "WebSocket error",
      });
    });
  });
}

export interface DerivAccountTransaction {
  contractId: number;
  transactionId: number;
  shortcode: string;
  longcode: string;
  buyPrice: number;
  sellPrice: number;
  payout: number;
  profitUsd: number;
  purchaseTime: number;
  sellTime: number;
  won: boolean;
}

export interface DerivAccountHistoryResult {
  ok: boolean;
  loginid?: string;
  currency?: string;
  balance?: number;
  isVirtual?: boolean;
  transactions: DerivAccountTransaction[];
  summary?: {
    totalTrades: number;
    wins: number;
    losses: number;
    winRatePct: number;
    netProfitUsd: number;
  };
  error?: string;
}

/**
 * Fetch Deriv account balance + recent closed contracts via `profit_table`.
 */
export async function fetchDerivAccountHistory(
  token: string,
  limit = 50,
  appId = "1089",
  customWsUrl?: string
): Promise<DerivAccountHistoryResult> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return {
      ok: false,
      transactions: [],
      error: "Deriv API token is required.",
    };
  }

  const safeLimit = Math.min(100, Math.max(1, limit));
  const wsUrl = resolveAuthenticatedWsUrl(appId, customWsUrl);

  return new Promise<DerivAccountHistoryResult>((resolve) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      resolve({
        ok: false,
        transactions: [],
        error: "Deriv history request timed out.",
      });
    }, 15_000);

    let accountMeta: {
      loginid?: string;
      currency?: string;
      balance?: number;
      isVirtual?: boolean;
    } = {};

    ws.on("open", () => {
      ws.send(JSON.stringify({ authorize: cleanToken }));
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          msg_type?: string;
          error?: { message?: string };
          authorize?: {
            loginid?: string;
            currency?: string;
            balance?: number;
            is_virtual?: number;
          };
          profit_table?: {
            transactions?: Array<{
              contract_id?: number;
              transaction_id?: number;
              shortcode?: string;
              longcode?: string;
              buy_price?: number;
              sell_price?: number;
              payout?: number;
              purchase_time?: number;
              sell_time?: number;
            }>;
          };
        };

        if (msg.error) {
          clearTimeout(timer);
          ws.close();
          resolve({
            ok: false,
            transactions: [],
            error: msg.error.message || "Deriv API error",
          });
          return;
        }

        if (msg.msg_type === "authorize" && msg.authorize) {
          accountMeta = {
            loginid: msg.authorize.loginid,
            currency: msg.authorize.currency || "USD",
            balance: msg.authorize.balance ?? 0,
            isVirtual:
              msg.authorize.is_virtual === 1 ||
              Boolean(msg.authorize.loginid?.startsWith("VRTC")),
          };
          ws.send(
            JSON.stringify({
              profit_table: 1,
              description: 1,
              limit: safeLimit,
              offset: 0,
              sort: "DESC",
            })
          );
          return;
        }

        if (msg.msg_type === "profit_table" && msg.profit_table) {
          clearTimeout(timer);
          ws.close();
          const list = (msg.profit_table.transactions ?? []).map((t) => {
            const buy = Number(t.buy_price ?? 0);
            const sell = Number(t.sell_price ?? 0);
            const profitUsd = Number((sell - buy).toFixed(2));
            return {
              contractId: t.contract_id ?? 0,
              transactionId: t.transaction_id ?? 0,
              shortcode: t.shortcode ?? "",
              longcode: t.longcode ?? "",
              buyPrice: buy,
              sellPrice: sell,
              payout: Number(t.payout ?? 0),
              profitUsd,
              purchaseTime: t.purchase_time ?? 0,
              sellTime: t.sell_time ?? 0,
              won: profitUsd > 0,
            };
          });

          const wins = list.filter((x) => x.won).length;
          const losses = list.length - wins;
          const netProfitUsd = Number(
            list.reduce((s, x) => s + x.profitUsd, 0).toFixed(2)
          );

          resolve({
            ok: true,
            ...accountMeta,
            transactions: list,
            summary: {
              totalTrades: list.length,
              wins,
              losses,
              winRatePct:
                list.length > 0
                  ? Number(((wins / list.length) * 100).toFixed(1))
                  : 0,
              netProfitUsd,
            },
          });
        }
      } catch (err) {
        clearTimeout(timer);
        ws.close();
        resolve({
          ok: false,
          transactions: [],
          error: err instanceof Error ? err.message : "Invalid Deriv response",
        });
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        transactions: [],
        error: err instanceof Error ? err.message : "WebSocket error",
      });
    });
  });
}

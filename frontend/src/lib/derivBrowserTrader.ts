export interface BrowserTradeRequest {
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
  appId?: string;
}

export interface BrowserTradeResult {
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

interface OtpResolvedAccount {
  wsUrl: string;
  accountId: string;
  currency: string;
  balance: number;
  isVirtual: boolean;
}

/**
 * Resolve an authenticated WebSocket URL via Deriv's modern api.derivws.com REST + OTP endpoint.
 * Returns null if the token isn't an OAuth/PAT token for api.derivws.com (so legacy v3 WS fallback runs).
 */
async function tryResolveDerivOtpWs(
  token: string,
  appId: string,
  preferDemo = true
): Promise<{ account: OtpResolvedAccount | null; errorDetail?: string }> {
  try {
    const accRes = await fetch(
      "https://api.derivws.com/trading/v1/options/accounts",
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "Deriv-App-ID": appId || "1089",
        },
      }
    );
    if (!accRes.ok) {
      const errText = await accRes.text().catch(() => "");
      return {
        account: null,
        errorDetail: `Deriv Options API HTTP ${accRes.status}: ${errText.slice(0, 120)}`,
      };
    }
    const accJson = (await accRes.json()) as {
      data?: Array<{
        account_id?: string;
        account_type?: string;
        currency?: string;
        balance?: string | number;
      }>;
    };
    const accounts = accJson.data ?? [];
    if (accounts.length === 0) {
      return { account: null, errorDetail: "No Deriv options accounts returned." };
    }

    const chosen =
      (preferDemo
        ? accounts.find(
            (a) =>
              a.account_type === "demo" || a.account_id?.startsWith("VRTC")
          )
        : undefined) ?? accounts[0];
    if (!chosen?.account_id) return { account: null };

    const otpRes = await fetch(
      `https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(
        chosen.account_id
      )}/otp`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Deriv-App-ID": appId || "1089",
        },
      }
    );
    if (!otpRes.ok) {
      const errText = await otpRes.text().catch(() => "");
      return {
        account: null,
        errorDetail: `Deriv OTP HTTP ${otpRes.status}: ${errText.slice(0, 120)}`,
      };
    }
    const otpJson = (await otpRes.json()) as { data?: { url?: string } };
    if (!otpJson.data?.url) return { account: null };

    const isVirtual =
      chosen.account_type === "demo" ||
      chosen.account_id.startsWith("VRTC");
    return {
      account: {
        wsUrl: otpJson.data.url,
        accountId: chosen.account_id,
        currency: chosen.currency || "USD",
        balance: Number(chosen.balance ?? 0),
        isVirtual,
      },
    };
  } catch (err) {
    return {
      account: null,
      errorDetail: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface TrackedContractUpdate {
  status: "BUYING" | "OPEN" | "WIN" | "LOSS" | "ERROR";
  contractId?: number;
  buyPrice?: number;
  payout?: number;
  profit?: number;
  entrySpot?: number;
  exitSpot?: number;
  currentSpot?: number;
  longcode?: string;
  balanceAfter?: number;
  isVirtual?: boolean;
  currency?: string;
  error?: string;
}

export interface ExecuteAndTrackParams {
  /** Pre-authorized OTP WebSocket URL (from OAuth PKCE createDerivOtpWsUrl) */
  otpWsUrl?: string;
  /** Legacy / PAT token (used if otpWsUrl is not provided) */
  token?: string;
  appId?: string;
  symbol: string;
  contractType: "DIGITOVER" | "DIGITUNDER" | "CALL" | "PUT";
  stakeUsd: number;
  maxStakeUsd: number;
  demoOnly: boolean;
  predictionDigit?: number;
  durationTicks: number;
  currency?: string;
  isVirtual?: boolean;
  onUpdate: (update: TrackedContractUpdate) => void;
}

/**
 * Buy a Deriv contract and subscribe to `proposal_open_contract` for live
 * `BUYING -> OPEN -> WIN / LOSS` status & profit updates in the UI.
 */
export async function executeAndTrackDerivContract(
  params: ExecuteAndTrackParams
): Promise<TrackedContractUpdate> {
  const {
    otpWsUrl,
    token,
    appId = "1089",
    symbol,
    contractType,
    stakeUsd,
    maxStakeUsd,
    demoOnly,
    predictionDigit,
    durationTicks,
    onUpdate,
  } = params;

  if (stakeUsd <= 0) {
    const err = { status: "ERROR" as const, error: "Stake must be > $0." };
    onUpdate(err);
    return err;
  }
  if (stakeUsd > maxStakeUsd) {
    const err = {
      status: "ERROR" as const,
      error: `Stake $${stakeUsd.toFixed(2)} exceeds Max Stake Limit ($${maxStakeUsd.toFixed(2)}).`,
    };
    onUpdate(err);
    return err;
  }
  if (demoOnly && params.isVirtual === false) {
    const err = {
      status: "ERROR" as const,
      error: "Demo-Only safety lock is ON — Real accounts are blocked.",
    };
    onUpdate(err);
    return err;
  }

  const wsUrl = otpWsUrl
    ? otpWsUrl
    : `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId)}`;

  onUpdate({ status: "BUYING" });

  return new Promise<TrackedContractUpdate>((resolve) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    let contractId: number | undefined;
    let buyPrice = stakeUsd;
    let payout = 0;
    let currency = params.currency || "USD";
    let isVirtual = params.isVirtual ?? true;
    let balanceAfter: number | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;

    const finish = (u: TrackedContractUpdate) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pollTimer) clearInterval(pollTimer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      onUpdate(u);
      resolve(u);
    };

    const timer = setTimeout(() => {
      finish({
        status: contractId ? "OPEN" : "ERROR",
        contractId,
        buyPrice,
        payout,
        error: contractId
          ? "Contract opened; live settlement timed out."
          : "Deriv trade execution timed out.",
      });
    }, 45_000);

    const sendBuy = () => {
      const parameters: Record<string, unknown> = {
        amount: Number(stakeUsd.toFixed(2)),
        basis: "stake",
        contract_type: contractType,
        currency,
        duration: durationTicks,
        duration_unit: "t",
        // New Deriv Options API (api.derivws.com OTP WS) requires `underlying_symbol`;
        // legacy v3 WS expects `symbol`.
        ...(otpWsUrl ? { underlying_symbol: symbol } : { symbol }),
      };
      if (
        typeof predictionDigit === "number" &&
        (contractType === "DIGITOVER" || contractType === "DIGITUNDER")
      ) {
        parameters.barrier = String(predictionDigit);
      }
      ws.send(JSON.stringify({ buy: 1, price: Number(stakeUsd.toFixed(2)), parameters }));
    };

    ws.onopen = () => {
      if (otpWsUrl) {
        sendBuy();
      } else if (token?.trim()) {
        ws.send(JSON.stringify({ authorize: token.trim() }));
      } else {
        finish({ status: "ERROR", error: "Missing Deriv OAuth / API token." });
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          msg_type?: string;
          error?: { message?: string };
          authorize?: {
            currency?: string;
            is_virtual?: number;
            loginid?: string;
            balance?: number;
          };
          buy?: {
            contract_id?: number;
            buy_price?: number;
            payout?: number;
            longcode?: string;
            balance_after?: number;
          };
          proposal_open_contract?: {
            contract_id?: number;
            is_sold?: number | boolean | string;
            is_expired?: number | boolean | string;
            status?: string;
            profit?: number | string;
            buy_price?: number | string;
            sell_price?: number | string;
            payout?: number | string;
            date_settlement?: number;
            entry_spot?: number | string;
            entry_tick?: number | string;
            entry_tick_display_value?: string;
            exit_tick?: number | string;
            exit_spot?: number | string;
            exit_tick_display_value?: string;
            current_spot?: number | string;
            longcode?: string;
          };
        };

        if (msg.error) {
          finish({
            status: "ERROR",
            contractId,
            error: msg.error.message || "Deriv API error",
          });
          return;
        }

        if (msg.msg_type === "authorize" && msg.authorize) {
          isVirtual =
            msg.authorize.is_virtual === 1 ||
            Boolean(msg.authorize.loginid?.startsWith("VRTC"));
          currency = msg.authorize.currency || currency;
          if (demoOnly && !isVirtual) {
            finish({
              status: "ERROR",
              error:
                "Demo-Only safety lock is ON — real-money Deriv accounts are blocked.",
            });
            return;
          }
          sendBuy();
          return;
        }

        if (msg.msg_type === "buy" && msg.buy?.contract_id) {
          contractId = msg.buy.contract_id;
          buyPrice = Number(msg.buy.buy_price ?? stakeUsd);
          payout = Number(msg.buy.payout ?? 0);
          balanceAfter = msg.buy.balance_after;
          onUpdate({
            status: "OPEN",
            contractId,
            buyPrice,
            payout,
            balanceAfter,
            isVirtual,
            currency,
            longcode: msg.buy.longcode,
          });
          ws.send(
            JSON.stringify({
              proposal_open_contract: 1,
              contract_id: contractId,
              subscribe: 1,
            })
          );
          if (!pollTimer) {
            pollTimer = setInterval(() => {
              if (settled || ws.readyState !== WebSocket.OPEN || !contractId) return;
              try {
                ws.send(
                  JSON.stringify({
                    proposal_open_contract: 1,
                    contract_id: contractId,
                  })
                );
              } catch {
                // ignore transient send errors
              }
            }, 4_000);
          }
          return;
        }

        if (msg.msg_type === "proposal_open_contract" && msg.proposal_open_contract) {
          const poc = msg.proposal_open_contract;
          const normStatus = String(poc.status ?? "").toLowerCase();
          const parsedBuy =
            poc.buy_price !== undefined ? Number(poc.buy_price) : buyPrice;
          const parsedSell =
            poc.sell_price !== undefined ? Number(poc.sell_price) : undefined;
          const parsedPayout =
            poc.payout !== undefined ? Number(poc.payout) : payout;
          const profit =
            poc.profit !== undefined
              ? Number(poc.profit)
              : parsedSell !== undefined && Number.isFinite(parsedSell)
                ? Number((parsedSell - parsedBuy).toFixed(2))
                : 0;

          const isClosed =
            poc.is_sold === 1 ||
            poc.is_sold === true ||
            String(poc.is_sold) === "1" ||
            poc.is_expired === 1 ||
            poc.is_expired === true ||
            String(poc.is_expired) === "1" ||
            normStatus === "won" ||
            normStatus === "lost" ||
            normStatus === "sold" ||
            (parsedSell !== undefined &&
              Number.isFinite(parsedSell) &&
              Boolean(poc.date_settlement));

          const toNum = (v: unknown): number | undefined => {
            if (typeof v === "number" && Number.isFinite(v)) return v;
            if (typeof v === "string" && v.trim() !== "") {
              const n = Number(v);
              if (Number.isFinite(n)) return n;
            }
            return undefined;
          };
          const parsedEntrySpot =
            toNum(poc.entry_spot) ??
            toNum(poc.entry_tick) ??
            toNum(poc.entry_tick_display_value);
          const parsedExitSpot =
            toNum(poc.exit_tick) ??
            toNum(poc.exit_spot) ??
            toNum(poc.exit_tick_display_value);
          const parsedCurrentSpot = toNum(poc.current_spot);

          if (isClosed) {
            const won = normStatus === "won" || profit > 0;
            finish({
              status: won ? "WIN" : "LOSS",
              contractId: poc.contract_id ?? contractId,
              buyPrice: Number.isFinite(parsedBuy) ? parsedBuy : buyPrice,
              payout: Number.isFinite(parsedPayout) ? parsedPayout : payout,
              profit: Number.isFinite(profit) ? Number(profit.toFixed(2)) : 0,
              entrySpot: parsedEntrySpot,
              exitSpot: parsedExitSpot ?? parsedCurrentSpot,
              currentSpot: parsedCurrentSpot,
              balanceAfter:
                balanceAfter !== undefined
                  ? Number(
                      (
                        balanceAfter +
                        (won
                          ? Number.isFinite(parsedPayout)
                            ? parsedPayout
                            : payout
                          : 0)
                      ).toFixed(2)
                    )
                  : undefined,
              isVirtual,
              currency,
              longcode: poc.longcode,
            });
          } else {
            onUpdate({
              status: "OPEN",
              contractId: poc.contract_id ?? contractId,
              buyPrice,
              payout,
              profit: Number.isFinite(profit) ? Number(profit.toFixed(2)) : 0,
              entrySpot: parsedEntrySpot,
              exitSpot: parsedExitSpot,
              currentSpot: parsedCurrentSpot,
              isVirtual,
              currency,
            });
          }
        }
      } catch {
        // ignore parse error on intermediate frames
      }
    };

    ws.onerror = () => {
      finish({
        status: "ERROR",
        contractId,
        error: "Deriv WebSocket connection failed.",
      });
    };
  });
}

export interface DerivSettledOutcome {
  contractId: number;
  buyPrice: number;
  sellPrice: number;
  payout: number;
  profit: number;
  won: boolean;
}

/**
 * Queries Deriv's official `profit_table` endpoint to reconcile any contracts
 * whose live `proposal_open_contract` stream timed out or dropped.
 */
export async function fetchDerivProfitTable(params: {
  otpWsUrl?: string;
  token?: string;
  appId: string;
  limit?: number;
}): Promise<DerivSettledOutcome[]> {
  const { otpWsUrl, token, appId, limit = 80 } = params;
  const wsUrl = otpWsUrl
    ? otpWsUrl
    : `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId)}`;

  return new Promise<DerivSettledOutcome[]>((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let done = false;
    const finish = (err: Error | null, rows?: DerivSettledOutcome[]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(rows ?? []);
    };

    const timer = setTimeout(() => {
      finish(new Error("Deriv profit_table request timed out."));
    }, 15_000);

    const sendReq = () => {
      ws.send(
        JSON.stringify({
          profit_table: 1,
          limit: Math.min(200, Math.max(10, limit)),
          sort: "DESC",
        })
      );
    };

    ws.onopen = () => {
      if (otpWsUrl) {
        sendReq();
      } else if (token?.trim()) {
        ws.send(JSON.stringify({ authorize: token.trim() }));
      } else {
        finish(new Error("Missing Deriv OAuth / API token."));
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          msg_type?: string;
          error?: { message?: string };
          profit_table?: {
            transactions?: Array<{
              contract_id?: number;
              buy_price?: number | string;
              sell_price?: number | string;
              payout?: number | string;
            }>;
          };
        };
        if (msg.error) {
          finish(new Error(msg.error.message || "Deriv profit_table error"));
          return;
        }
        if (msg.msg_type === "authorize") {
          sendReq();
          return;
        }
        if (msg.msg_type === "profit_table") {
          const txs = msg.profit_table?.transactions ?? [];
          const out: DerivSettledOutcome[] = [];
          for (const t of txs) {
            if (!t.contract_id) continue;
            const buyPrice = Number(t.buy_price ?? 0);
            const sellPrice = Number(t.sell_price ?? 0);
            const payout = Number(t.payout ?? 0);
            const profit = Number((sellPrice - buyPrice).toFixed(2));
            out.push({
              contractId: Number(t.contract_id),
              buyPrice,
              sellPrice,
              payout,
              profit,
              won: profit > 0 || sellPrice > buyPrice,
            });
          }
          finish(null, out);
        }
      } catch {
        // ignore parse errors on intermediate frames
      }
    };

    ws.onerror = () => {
      finish(new Error("Deriv WebSocket connection failed."));
    };
  });
}

export async function executeBrowserDerivTrade(
  req: BrowserTradeRequest
): Promise<BrowserTradeResult> {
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

  const safeAppId = encodeURIComponent(req.appId || "1089");
  const endpoints = [
    `wss://ws.derivws.com/websockets/v3?app_id=${safeAppId}`,
    `wss://ws.binaryws.com/websockets/v3?app_id=${safeAppId}`,
    `wss://green.derivws.com/websockets/v3?app_id=${safeAppId}`,
  ];
  const wsUrl = endpoints[0];

  return new Promise<BrowserTradeResult>((resolve) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      resolve({ ok: false, error: "Deriv trade execution timed out." });
    }, 15_000);

    let currency = "USD";
    let isVirtual = true;

    ws.onopen = () => {
      ws.send(JSON.stringify({ authorize: token }));
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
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
            parameters.duration =
              req.durationTicks ??
              (req.contractType.startsWith("DIGIT") ? 1 : 5);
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
    };

    ws.onerror = () => {
      clearTimeout(timer);
      resolve({ ok: false, error: "WebSocket connection failed" });
    };
  });
}

export interface BrowserAccountTransaction {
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

export interface BrowserAccountHistoryResult {
  ok: boolean;
  loginid?: string;
  currency?: string;
  balance?: number;
  isVirtual?: boolean;
  transactions: BrowserAccountTransaction[];
  summary?: {
    totalTrades: number;
    wins: number;
    losses: number;
    winRatePct: number;
    netProfitUsd: number;
  };
  error?: string;
}

export async function fetchBrowserDerivHistory(
  token: string,
  limit = 50,
  appId = "1089"
): Promise<BrowserAccountHistoryResult> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return {
      ok: false,
      transactions: [],
      error: "Deriv API token is required.",
    };
  }

  const safeLimit = Math.min(100, Math.max(1, limit));
  const safeAppId = encodeURIComponent(appId || "1089");

  const otpResolution = await tryResolveDerivOtpWs(cleanToken, appId, true);
  const otpAcc = otpResolution.account;
  if (otpAcc) {
    const otpAttempt = await new Promise<BrowserAccountHistoryResult>(
      (resolve) => {
        const ws = new WebSocket(otpAcc.wsUrl);
        const timer = setTimeout(() => {
          ws.close();
          resolve({
            ok: false,
            transactions: [],
            error: "Deriv OTP history request timed out.",
          });
        }, 12_000);

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              profit_table: 1,
              description: 1,
              limit: safeLimit,
              offset: 0,
              sort: "DESC",
            })
          );
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as {
              msg_type?: string;
              error?: { message?: string };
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
                loginid: otpAcc.accountId,
                currency: otpAcc.currency,
                balance: otpAcc.balance,
                isVirtual: otpAcc.isVirtual,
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
              error:
                err instanceof Error ? err.message : "Invalid Deriv response",
            });
          }
        };

        ws.onerror = () => {
          clearTimeout(timer);
          resolve({
            ok: false,
            transactions: [],
            error: "Deriv OTP WebSocket failed",
          });
        };
      }
    );
    if (otpAttempt.ok) return otpAttempt;
  }

  const endpoints = [
    `wss://ws.derivws.com/websockets/v3?app_id=${safeAppId}`,
    `wss://ws.binaryws.com/websockets/v3?app_id=${safeAppId}`,
    `wss://green.derivws.com/websockets/v3?app_id=${safeAppId}`,
  ];

  let lastResult: BrowserAccountHistoryResult = {
    ok: false,
    transactions: [],
    error: "WebSocket connection failed",
  };

  for (const wsUrl of endpoints) {
    const attempt = await new Promise<{
      retryNext: boolean;
      result: BrowserAccountHistoryResult;
    }>((resolve) => {
      const ws = new WebSocket(wsUrl);
      let opened = false;
      const timer = setTimeout(() => {
        ws.close();
        resolve({
          retryNext: !opened,
          result: {
            ok: false,
            transactions: [],
            error: "Deriv history request timed out.",
          },
        });
      }, 10_000);

      let accountMeta: {
        loginid?: string;
        currency?: string;
        balance?: number;
        isVirtual?: boolean;
      } = {};

      ws.onopen = () => {
        opened = true;
        ws.send(JSON.stringify({ authorize: cleanToken }));
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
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
              retryNext: false,
              result: {
                ok: false,
                transactions: [],
                error: msg.error.message || "Deriv API error",
              },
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
              retryNext: false,
              result: {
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
              },
            });
          }
        } catch (err) {
          clearTimeout(timer);
          ws.close();
          resolve({
            retryNext: false,
            result: {
              ok: false,
              transactions: [],
              error:
                err instanceof Error ? err.message : "Invalid Deriv response",
            },
          });
        }
      };

      ws.onerror = () => {
        clearTimeout(timer);
        resolve({
          retryNext: !opened,
          result: {
            ok: false,
            transactions: [],
            error: "WebSocket connection failed (try custom Deriv App ID in Settings)",
          },
        });
      };
    });

    lastResult = attempt.result;
    if (attempt.result.ok || !attempt.retryNext) {
      return attempt.result;
    }
  }

  if (otpResolution.errorDetail && !lastResult.ok) {
    return {
      ...lastResult,
      error: `${otpResolution.errorDetail} | Legacy WS also unavailable (${lastResult.error}). Note: api.derivws.com requires a Personal Access Token (PAT) + your own Deriv App ID from developers.deriv.com.`,
    };
  }
  return lastResult;
}

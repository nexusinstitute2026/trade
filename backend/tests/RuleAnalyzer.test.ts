import {
  ALL_OVER_UNDER_CONTRACT_NAMES,
  analyzeRuleDeterministic,
  analyzeRuleWithOptionalAI,
  buildDeterministicRuleId,
  buildSavedTradingRule,
  CSV_RULE_PRESET_RAW,
  DEFAULT_AI_MODELS,
  evaluateOverUnderOutcome,
  evaluateRuleOnTicks,
  getContractBaselineWinPct,
  getPresetParsedRules,
  getPresetSavedRules,
  normalizeEpochToMs,
  OVER_UNDER_MARKETS,
  parseCsvRules,
  parseOverUnderContract,
  parseTradingRule,
  type AIProviderEntry,
} from "@profithub/shared";

function makeTicks(len: number, fillDigit = 5, baseEpochSec = 1_700_000_000) {
  const digits = Array.from({ length: len }, () => fillDigit);
  const epochs = Array.from({ length: len }, (_, i) => baseEpochSec + i);
  return { digits, epochs };
}

describe("RuleAnalyzer & CSV Preset Suite", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  describe("Preset CSV parsing (152 rules across 19 markets & 8 contracts)", () => {
    test("parses all 152 preset rows (>= 104 minimum) with 0 errors and deterministic unique IDs", () => {
      const rulesFirst = getPresetParsedRules();
      const rulesSecond = getPresetParsedRules();

      expect(rulesFirst.length).toBeGreaterThanOrEqual(104);
      expect(rulesFirst).toHaveLength(152);
      expect(rulesFirst.every((r) => r.valid && r.parseErrors.length === 0)).toBe(true);

      // Every market from OVER_UNDER_MARKETS (19) and all 8 contracts must be covered
      const expectedMarkets = OVER_UNDER_MARKETS.map((m) => m.symbol).sort();
      const actualMarkets = Array.from(new Set(rulesFirst.map((r) => r.market))).sort();
      expect(actualMarkets).toEqual(expectedMarkets);
      expect(actualMarkets).toHaveLength(19);

      const expectedContracts = [...ALL_OVER_UNDER_CONTRACT_NAMES].sort();
      const actualContracts = Array.from(new Set(rulesFirst.map((r) => r.contract))).sort();
      expect(actualContracts).toEqual(expectedContracts);
      expect(actualContracts).toHaveLength(8);

      // Each market has all 8 contracts (19 * 8 = 152)
      for (const market of expectedMarkets) {
        const marketContracts = rulesFirst
          .filter((r) => r.market === market)
          .map((r) => r.contract)
          .sort();
        expect(marketContracts).toEqual(expectedContracts);
      }

      // Deterministic and unique IDs safe for Firebase RTDB keys
      const ids = rulesFirst.map((r) => r.id);
      expect(new Set(ids).size).toBe(152);
      expect(ids).toEqual(rulesSecond.map((r) => r.id));
      for (const id of ids) {
        expect(id).toMatch(/^[A-Z0-9_-]+_(Over|Under)\d_[0-9a-f]{16}$/);
      }

      // Preset saved rules carry deterministic analysis & csv_preset metadata
      const saved = getPresetSavedRules("2026-12-30T00:00:00.000Z");
      expect(saved).toHaveLength(152);
      expect(saved.every((s) => !s.active && s.source === "csv_preset")).toBe(true);
      expect(
        saved.every((s) => s.analysis.providerUsed === "deterministic_inbuilt")
      ).toBe(true);
    });
  });

  describe("Deterministic clause parsing & evaluation (positive & negative boundaries)", () => {
    test("d0==d[-k] matches exact equality at offset -k and rejects mismatch", () => {
      const rule = parseTradingRule({
        market: "1HZ100V",
        contract: "Over0",
        ruleText: "d0==d[-3]",
      });
      expect(rule.valid).toBe(true);
      expect(rule.requiredTicks).toBe(4);

      const pass = evaluateRuleOnTicks(rule, [7, 1, 2, 7], [100, 101, 102, 103]);
      expect(pass.warmedUp).toBe(true);
      expect(pass.matched).toBe(true);

      const fail = evaluateRuleOnTicks(rule, [6, 1, 2, 7], [100, 101, 102, 103]);
      expect(fail.warmedUp).toBe(true);
      expect(fail.matched).toBe(false);
    });

    test.each([
      { clause: "d[-5]=7", digitsPass: [7, 0, 1, 2, 3, 4], digitsFail: [8, 0, 1, 2, 3, 4], req: 6 },
      { clause: "d[-0]=8", digitsPass: [1, 8], digitsFail: [8, 1], req: 1 },
      { clause: "d0=3", digitsPass: [9, 3], digitsFail: [3, 9], req: 1 },
    ])("d[-k]=x evaluates $clause accurately", ({ clause, digitsPass, digitsFail, req }) => {
      const rule = parseTradingRule({
        market: "1HZ10V",
        contract: "Under7",
        ruleText: clause,
      });
      expect(rule.valid).toBe(true);
      expect(rule.requiredTicks).toBe(req);

      const epochs = digitsPass.map((_, i) => 1_700_000_000 + i);
      expect(evaluateRuleOnTicks(rule, digitsPass, epochs).matched).toBe(true);
      expect(evaluateRuleOnTicks(rule, digitsFail, epochs).matched).toBe(false);
    });

    test.each([
      { clause: "d[-4] even", pass: [0, 1, 3, 5, 7], fail: [9, 2, 4, 6, 8], req: 5 },
      { clause: "d[-1] odd", pass: [7, 2], fail: [8, 1], req: 2 },
      { clause: "d0 even", pass: [3, 4], fail: [4, 3], req: 1 },
      { clause: "d0 odd", pass: [2, 9], fail: [9, 2], req: 1 },
    ])("d[-k] parity evaluates $clause accurately", ({ clause, pass, fail, req }) => {
      const rule = parseTradingRule({
        market: "JD75",
        contract: "Over0",
        ruleText: clause,
      });
      expect(rule.valid).toBe(true);
      expect(rule.requiredTicks).toBe(req);

      const epochs = pass.map((_, i) => 1_700_000_000 + i);
      expect(evaluateRuleOnTicks(rule, pass, epochs).matched).toBe(true);
      expect(evaluateRuleOnTicks(rule, fail, epochs).matched).toBe(false);
    });

    test.each([
      { clause: "(d0+d1)%10=2", pass: [5, 7], fail: [5, 8] },
      { clause: "(d0+d[-1])%10=0", pass: [6, 4], fail: [6, 5] },
    ])("sum mod 10 evaluates $clause accurately", ({ clause, pass, fail }) => {
      const rule = parseTradingRule({
        market: "1HZ100V",
        contract: "Over1",
        ruleText: clause,
      });
      expect(rule.valid).toBe(true);
      expect(rule.requiredTicks).toBe(2);

      const epochs = [1_700_000_000, 1_700_000_001];
      expect(evaluateRuleOnTicks(rule, pass, epochs).matched).toBe(true);
      expect(evaluateRuleOnTicks(rule, fail, epochs).matched).toBe(false);
    });

    test.each([
      { clause: "0s in 30t zero", target: 0, window: 30, passCount: 0, failCount: 1 },
      { clause: "4s in 30t low", target: 4, window: 30, passCount: 1, failCount: 2 },
      { clause: "4s in 30t high", target: 4, window: 30, passCount: 6, failCount: 5 },
      { clause: "6s in 100t low", target: 6, window: 100, passCount: 6, failCount: 7 },
      { clause: "9s in 100t high", target: 9, window: 100, passCount: 14, failCount: 13 },
      { clause: "0s in 1000t zero", target: 0, window: 1000, passCount: 0, failCount: 1 },
      { clause: "2s in 1000t low", target: 2, window: 1000, passCount: 86, failCount: 87 },
      { clause: "3s in 1000t high", target: 3, window: 1000, passCount: 114, failCount: 113 },
    ])(
      "window digit regime $clause checks exact threshold ($passCount pass vs $failCount fail)",
      ({ clause, target, window, passCount, failCount }) => {
        const rule = parseTradingRule({
          market: "R_100",
          contract: "Over2",
          ruleText: clause,
        });
        expect(rule.valid).toBe(true);
        expect(rule.requiredTicks).toBe(window);

        const filler = (target + 1) % 10;
        const { digits: baseDigits, epochs } = makeTicks(window + 20, filler);

        // Put extra target digits BEFORE the last `window` ticks to confirm only slice(-window) is inspected
        for (let i = 0; i < 15; i++) {
          baseDigits[i] = target;
        }

        const passDigits = [...baseDigits];
        for (let i = 0; i < passCount; i++) {
          passDigits[passDigits.length - 1 - i] = target;
        }
        const failDigits = [...baseDigits];
        for (let i = 0; i < failCount; i++) {
          failDigits[failDigits.length - 1 - i] = target;
        }

        expect(evaluateRuleOnTicks(rule, passDigits, epochs).matched).toBe(true);
        expect(evaluateRuleOnTicks(rule, failDigits, epochs).matched).toBe(false);
      }
    );

    test("hourUTC=H evaluates UTC hour boundaries (0, 8, 23) accurately", () => {
      const rule8 = parseTradingRule({
        market: "1HZ100V",
        contract: "Over0",
        ruleText: "hourUTC=8",
      });
      const rule0 = parseTradingRule({
        market: "1HZ100V",
        contract: "Over0",
        ruleText: "hourUTC=0",
      });
      const rule23 = parseTradingRule({
        market: "1HZ100V",
        contract: "Over0",
        ruleText: "hourUTC=23",
      });

      const ts08 = Math.floor(Date.UTC(2026, 5, 15, 8, 30, 0) / 1000);
      const ts07 = Math.floor(Date.UTC(2026, 5, 15, 7, 59, 59) / 1000);
      const ts09 = Math.floor(Date.UTC(2026, 5, 15, 9, 0, 0) / 1000);
      const ts00 = Math.floor(Date.UTC(2026, 5, 15, 0, 0, 0) / 1000);
      const ts23 = Math.floor(Date.UTC(2026, 5, 15, 23, 59, 59) / 1000);

      expect(evaluateRuleOnTicks(rule8, [1], [ts08]).matched).toBe(true);
      expect(evaluateRuleOnTicks(rule8, [1], [ts07]).matched).toBe(false);
      expect(evaluateRuleOnTicks(rule8, [1], [ts09]).matched).toBe(false);
      expect(evaluateRuleOnTicks(rule0, [1], [ts00]).matched).toBe(true);
      expect(evaluateRuleOnTicks(rule23, [1], [ts23]).matched).toBe(true);
    });

    test("second A-B evaluates inclusive UTC second bounds", () => {
      const rule = parseTradingRule({
        market: "JD10",
        contract: "Under6",
        ruleText: "second 30-39",
      });
      expect(rule.valid).toBe(true);

      const mkEpochSec = (sec: number) =>
        Math.floor(Date.UTC(2026, 5, 15, 12, 0, sec) / 1000);

      expect(evaluateRuleOnTicks(rule, [1], [mkEpochSec(29)]).matched).toBe(false);
      expect(evaluateRuleOnTicks(rule, [1], [mkEpochSec(30)]).matched).toBe(true);
      expect(evaluateRuleOnTicks(rule, [1], [mkEpochSec(35)]).matched).toBe(true);
      expect(evaluateRuleOnTicks(rule, [1], [mkEpochSec(39)]).matched).toBe(true);
      expect(evaluateRuleOnTicks(rule, [1], [mkEpochSec(40)]).matched).toBe(false);
    });

    test("multi-clause & conjunction evaluates all clauses and reports per-clause detail", () => {
      const rule = parseTradingRule({
        market: "1HZ100V",
        contract: "Over0",
        ruleText: "d0==d[-3] & 0s in 30t zero & hourUTC=8",
      });
      expect(rule.valid).toBe(true);
      expect(rule.requiredTicks).toBe(30);

      const { digits, epochs } = makeTicks(
        30,
        5,
        Math.floor(Date.UTC(2026, 5, 15, 8, 15, 0) / 1000) - 29
      );
      digits[26] = 4; // d[-3]
      digits[29] = 4; // d0

      const matched = evaluateRuleOnTicks(rule, digits, epochs);
      expect(matched.warmedUp).toBe(true);
      expect(matched.matched).toBe(true);
      expect(matched.clauseResults).toHaveLength(3);
      expect(matched.clauseResults.every((c) => c.satisfied)).toBe(true);

      // Break only the 0s in 30t zero clause
      const digitsWithZero = [...digits];
      digitsWithZero[10] = 0;
      const failed = evaluateRuleOnTicks(rule, digitsWithZero, epochs);
      expect(failed.warmedUp).toBe(true);
      expect(failed.matched).toBe(false);
      expect(failed.clauseResults[0].satisfied).toBe(true);
      expect(failed.clauseResults[1].satisfied).toBe(false);
      expect(failed.clauseResults[2].satisfied).toBe(true);
    });
  });

  describe("Invalid bounds, warmup invariant & timestamp normalization", () => {
    test.each([
      { desc: "W <= 0", market: "1HZ100V", contract: "Over0", ruleText: "0s in 0t zero" },
      { desc: "W > 1000", market: "1HZ100V", contract: "Over0", ruleText: "0s in 1001t high" },
      { desc: "hourUTC > 23", market: "1HZ100V", contract: "Over0", ruleText: "hourUTC=24" },
      { desc: "second A > B", market: "JD10", contract: "Under6", ruleText: "second 40-30" },
      { desc: "second B > 59", market: "JD10", contract: "Under6", ruleText: "second 30-60" },
      { desc: "unknown clause", market: "1HZ100V", contract: "Over0", ruleText: "rsi > 70" },
      { desc: "empty rule", market: "1HZ100V", contract: "Over0", ruleText: "   " },
      { desc: "unsupported market", market: "BOOM500", contract: "Over0", ruleText: "d0=1" },
      { desc: "unsupported contract", market: "1HZ100V", contract: "Over4", ruleText: "d0=1" },
    ])("marks $desc as valid=false and evaluateRuleOnTicks returns matched=false", ({ market, contract, ruleText }) => {
      const parsed = parseTradingRule({ market, contract, ruleText });
      expect(parsed.valid).toBe(false);
      expect(parsed.parseErrors.length).toBeGreaterThan(0);

      const { digits, epochs } = makeTicks(1000, 1);
      const res = evaluateRuleOnTicks(parsed, digits, epochs);
      expect(res.matched).toBe(false);
      expect(res.warmedUp).toBe(false);
    });

    test("warmup invariant returns warmedUp=false and matched=false when bufferedTicks < requiredTicks", () => {
      const rule1000 = parseTradingRule({
        market: "1HZ100V",
        contract: "Over3",
        ruleText: "3s in 1000t high",
      });
      expect(rule1000.requiredTicks).toBe(1000);

      const { digits: d999, epochs: e999 } = makeTicks(999, 3);
      const notWarmed = evaluateRuleOnTicks(rule1000, d999, e999);
      expect(notWarmed.warmedUp).toBe(false);
      expect(notWarmed.matched).toBe(false);
      expect(notWarmed.bufferedTicks).toBe(999);
      expect(notWarmed.requiredTicks).toBe(1000);

      const { digits: d1000, epochs: e1000 } = makeTicks(1000, 3);
      const warmed = evaluateRuleOnTicks(rule1000, d1000, e1000);
      expect(warmed.warmedUp).toBe(true);
      expect(warmed.matched).toBe(true);

      // Offset warmup check: d[-5]=7 needs 6 ticks
      const ruleOffset = parseTradingRule({
        market: "1HZ100V",
        contract: "Over1",
        ruleText: "d[-5]=7",
      });
      expect(evaluateRuleOnTicks(ruleOffset, [7, 1, 2, 3, 4], [1, 2, 3, 4, 5]).warmedUp).toBe(false);
      expect(evaluateRuleOnTicks(ruleOffset, [7, 1, 2, 3, 4], [1, 2, 3, 4, 5]).matched).toBe(false);
      expect(evaluateRuleOnTicks(ruleOffset, [7, 1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6]).matched).toBe(true);
    });

    test("normalizes Unix seconds (~1.7e9) and Unix milliseconds (~1.7e12) identically for time clauses", () => {
      const targetMs = Date.UTC(2026, 11, 30, 14, 22, 35); // 2026-12-30T14:22:35Z (~1.798e12)
      const targetSec = Math.floor(targetMs / 1000); // ~1.798e9

      expect(normalizeEpochToMs(targetSec)).toBe(targetSec * 1000);
      expect(normalizeEpochToMs(targetMs)).toBe(targetMs);

      const rule = parseTradingRule({
        market: "JD50",
        contract: "Over1",
        ruleText: "hourUTC=14 & second 30-39",
      });

      const resSec = evaluateRuleOnTicks(rule, [5], [targetSec]);
      const resMs = evaluateRuleOnTicks(rule, [5], [targetMs]);

      expect(resSec.matched).toBe(true);
      expect(resMs.matched).toBe(true);
      expect(resSec.evaluatedAtEpochMs).toBe(targetMs);
      expect(resMs.evaluatedAtEpochMs).toBe(targetMs);
    });
  });

  describe("CSV parser robustness", () => {
    test("supports headered and headerless CSV, CRLF vs LF, blank lines, and negative P&L", () => {
      const rows = [
        "1HZ100V,Over0,d0==d[-3] & 0s in 30t zero & hourUTC=8,1077,93.41,531,90.77,-5.62",
        "1HZ10V,Over3,d[-5]=3 & 2s in 100t low & hourUTC=20,2765,64.48,1226,62.56,24.21",
        "R_50,Under6,0s in 30t zero & 2s in 100t low & 7s in 100t high,1959,65.34,976,57.07,-68.09",
      ];

      const headeredLf = [
        "market,contract,rule,days1-60 trades,days1-60 win%,days61-90 trades,days61-90 win%,days61-90 P&L ($1)",
        "",
        rows[0],
        "   ",
        rows[1],
        rows[2],
      ].join("\n");

      const headerlessCrlf = `\r\n${rows.join("\r\n\r\n")}\r\n`;

      const parsedLf = parseCsvRules(headeredLf);
      const parsedCrlf = parseCsvRules(headerlessCrlf);

      expect(parsedLf).toHaveLength(3);
      expect(parsedCrlf).toHaveLength(3);
      expect(parsedLf.map((r) => r.id)).toEqual(parsedCrlf.map((r) => r.id));

      expect(parsedCrlf[0].valid).toBe(true);
      expect(parsedCrlf[0].metrics.days1to60Trades).toBe(1077);
      expect(parsedCrlf[0].metrics.days1to60WinPct).toBe(93.41);
      expect(parsedCrlf[0].metrics.days61to90Trades).toBe(531);
      expect(parsedCrlf[0].metrics.days61to90WinPct).toBe(90.77);
      expect(parsedCrlf[0].metrics.days61to90PnlUsd).toBe(-5.62);

      expect(parsedCrlf[1].metrics.days61to90PnlUsd).toBe(24.21);
      expect(parsedCrlf[2].metrics.days61to90PnlUsd).toBe(-68.09);
    });
  });

  describe("Inbuilt AI analysis & optional Groq fallback", () => {
    test.each([
      { contract: "Over0", expectedBase: 90 },
      { contract: "Over1", expectedBase: 80 },
      { contract: "Over2", expectedBase: 70 },
      { contract: "Over3", expectedBase: 60 },
      { contract: "Under6", expectedBase: 60 },
      { contract: "Under7", expectedBase: 70 },
      { contract: "Under8", expectedBase: 80 },
      { contract: "Under9", expectedBase: 90 },
    ])("computes exact baseline win% ($expectedBase%) for $contract", ({ contract, expectedBase }) => {
      const spec = parseOverUnderContract(contract);
      expect(spec).not.toBeNull();
      expect(getContractBaselineWinPct(spec!.contractType, spec!.barrier)).toBe(expectedBase);

      const parsed = parseTradingRule({
        market: "1HZ10V",
        contract,
        ruleText: "d[-5]=3 & 2s in 100t low & hourUTC=20",
        metrics: {
          days1to60Trades: 2000,
          days1to60WinPct: expectedBase + 4,
          days61to90Trades: 1000,
          days61to90WinPct: expectedBase + 2.5,
          days61to90PnlUsd: 24.21,
        },
      });
      const ai = analyzeRuleDeterministic(parsed);
      expect(ai.baselineWinPct).toBe(expectedBase);
      expect(ai.edgeDays1to60Pct).toBe(4);
      expect(ai.edgeDays61to90Pct).toBe(2.5);
      expect(ai.winRateDecayPct).toBe(-1.5);
      expect(ai.score).toBeGreaterThanOrEqual(0);
      expect(ai.score).toBeLessThanOrEqual(100);
      expect(["STRONG", "MODERATE", "CAUTION", "AVOID"]).toContain(ai.verdict);
      expect(ai.summaryEn.length).toBeGreaterThan(10);
      expect(ai.summarySi.length).toBeGreaterThan(10);
      expect(ai.clauseExplanationsEn).toHaveLength(3);
      expect(ai.providerUsed).toBe("deterministic_inbuilt");
    });

    test("scores strong positive rules higher than losing high-decay rules, and invalid rules score 0 / AVOID", () => {
      const strongRule = parseTradingRule({
        market: "JD10",
        contract: "Over3",
        ruleText: "0s in 1000t low & 6s in 100t low & 7s in 30t zero",
        metrics: {
          days1to60Trades: 2158,
          days1to60WinPct: 65.8,
          days61to90Trades: 890,
          days61to90WinPct: 63.71,
          days61to90PnlUsd: 34.21,
        },
      });
      const weakRule = parseTradingRule({
        market: "1HZ30V",
        contract: "Under7",
        ruleText: "5s in 1000t high & (d0+d1)%10=3 & hourUTC=3",
        metrics: {
          days1to60Trades: 1719,
          days1to60WinPct: 74.58,
          days61to90Trades: 1270,
          days61to90WinPct: 67.48,
          days61to90PnlUsd: -70.2,
        },
      });
      const invalidRule = parseTradingRule({
        market: "1HZ100V",
        contract: "Over0",
        ruleText: "invalid_clause",
      });

      const strongAi = analyzeRuleDeterministic(strongRule);
      const weakAi = analyzeRuleDeterministic(weakRule);
      const invalidAi = analyzeRuleDeterministic(invalidRule);

      expect(strongAi.verdict).toBe("STRONG");
      expect(strongAi.score).toBeGreaterThan(weakAi.score);
      expect(["CAUTION", "AVOID"]).toContain(weakAi.verdict);
      expect(invalidAi.score).toBe(0);
      expect(invalidAi.verdict).toBe("AVOID");
    });

    test("analyzeRuleWithOptionalAI falls back gracefully to deterministic_inbuilt when Groq is missing or fails", async () => {
      const parsed = parseTradingRule({
        market: "1HZ10V",
        contract: "Over3",
        ruleText: "d[-5]=3 & 2s in 100t low & hourUTC=20",
        metrics: {
          days1to60Trades: 2765,
          days1to60WinPct: 64.48,
          days61to90Trades: 1226,
          days61to90WinPct: 62.56,
          days61to90PnlUsd: 24.21,
        },
      });

      // Case 1: no providers
      const noKeyRes = await analyzeRuleWithOptionalAI(parsed, []);
      expect(noKeyRes.providerUsed).toBe("deterministic_inbuilt");

      // Case 2: Groq returns HTTP 500
      global.fetch = jest.fn(async () => new Response("Server Error", { status: 500 })) as typeof fetch;
      const providers: AIProviderEntry[] = [
        {
          provider: "groq",
          enabled: true,
          apiKey: "gsk_fake_test_key",
          model: DEFAULT_AI_MODELS.groq,
        },
      ];
      const errRes = await analyzeRuleWithOptionalAI(parsed, providers);
      expect(errRes.providerUsed).toBe("deterministic_inbuilt");
      expect(errRes.score).toBe(noKeyRes.score);
      expect(errRes.summaryEn).toBe(noKeyRes.summaryEn);

      // Case 3: Groq succeeds with JSON
      global.fetch = jest.fn(async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summaryEn: "Strong Over3 positive edge rule with low 2s density.",
                    summarySi: "2s අඩු ඝනත්වය සමඟ හොඳ Over3 වාසියක් ඇති rule එකකි.",
                    extraWarning: "Monitor hourUTC=20 liquidity.",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      ) as typeof fetch;
      const okRes = await analyzeRuleWithOptionalAI(parsed, providers);
      expect(okRes.providerUsed).toBe("groq");
      expect(okRes.summaryEn).toContain("Strong Over3");
      expect(okRes.summarySi).toContain("Over3");
      expect(okRes.riskWarningsEn[0]).toBe("Monitor hourUTC=20 liquidity.");
    });

    test("buildDeterministicRuleId normalizes whitespace and buildSavedTradingRule attaches timestamps", () => {
      const idA = buildDeterministicRuleId("1hz100v", "Over0", "d0==d[-3]   &   hourUTC=8");
      const idB = buildDeterministicRuleId("1HZ100V", "Over0", "d0==d[-3] & hourUTC=8");
      expect(idA).toBe(idB);

      const parsed = parseTradingRule({
        market: "1HZ100V",
        contract: "Over0",
        ruleText: "d0==d[-3] & hourUTC=8",
      });
      const saved = buildSavedTradingRule({
        parsed,
        active: true,
        source: "ai_analyzer",
        nowIso: "2026-12-30T12:00:00.000Z",
      });
      expect(saved.active).toBe(true);
      expect(saved.source).toBe("ai_analyzer");
      expect(saved.createdAt).toBe("2026-12-30T12:00:00.000Z");
      expect(saved.updatedAt).toBe("2026-12-30T12:00:00.000Z");
    });
  });

  describe("Contract outcome evaluation (evaluateOverUnderOutcome)", () => {
    test("evaluates Over0-Over3 (DIGITOVER: exitDigit > barrier) for digits 0..9", () => {
      for (const barrier of [0, 1, 2, 3]) {
        for (let d = 0; d <= 9; d++) {
          expect(evaluateOverUnderOutcome("DIGITOVER", barrier, d)).toBe(d > barrier);
        }
      }
    });

    test("evaluates Under6-Under9 (DIGITUNDER: exitDigit < barrier) for digits 0..9", () => {
      for (const barrier of [6, 7, 8, 9]) {
        for (let d = 0; d <= 9; d++) {
          expect(evaluateOverUnderOutcome("DIGITUNDER", barrier, d)).toBe(d < barrier);
        }
      }
    });

    test("returns false for out-of-range or non-integer exit digits", () => {
      expect(evaluateOverUnderOutcome("DIGITOVER", 0, -1)).toBe(false);
      expect(evaluateOverUnderOutcome("DIGITUNDER", 9, 10)).toBe(false);
      expect(evaluateOverUnderOutcome("DIGITOVER", 0, 2.5)).toBe(false);
    });
  });
});

import { evaluateRiskGuardrail } from "./RiskFilter";
import type {
  BotCategory,
  BotDefinition,
  MarketSnapshot,
  RiskMode,
  ScoredBotMatch,
  SuggestedSettings,
  TriggerEvaluation,
} from "./types";

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

interface TriggerMeta {
  labelEn: string;
  labelSi: string;
  evaluate: (m: MarketSnapshot) => { score: number; detail: string };
}

const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;

const TRIGGER_EVALUATORS: Record<string, TriggerMeta> = {
  // === ACCUMULATOR / VOLATILITY STABILITY ===
  PRICE_INSIDE_BOLLINGER_CHANNEL: {
    labelEn: "Price inside Bollinger Channel",
    labelSi: "මිල Bollinger නාලිකාව තුළ පවතී",
    evaluate: (m) => ({
      score: m.price.bbPosition === "INSIDE" ? 1 : m.price.bbPosition === "OUTSIDE" ? 0.1 : 0.45,
      detail: `BB position: ${m.price.bbPosition}`,
    }),
  },
  LOW_TICK_VARIANCE: {
    labelEn: "Low tick return variance",
    labelSi: "අඩු ටික් විචල්‍යතාවය",
    evaluate: (m) => {
      const score = clamp01(1 - m.price.returnStdDev / 0.0025);
      return { score, detail: `Return SD: ${(m.price.returnStdDev * 100).toFixed(4)}%` };
    },
  },
  ZERO_SPIKES_LAST_60_TICKS: {
    labelEn: "Zero spikes in last 60 ticks",
    labelSi: "අවසන් ටික් 60 තුළ හදිසි පැනීම් 0",
    evaluate: (m) => ({
      score: m.price.spikeCount60 === 0 ? 1 : clamp01(1 - m.price.spikeCount60 * 0.35),
      detail: `Spikes (60): ${m.price.spikeCount60}`,
    }),
  },
  ZERO_RECENT_SPIKES: {
    labelEn: "Zero recent volatility spikes",
    labelSi: "මෑතකදී හදිසි පැනීම් නැත",
    evaluate: (m) => ({
      score: m.price.spikeCount60 === 0 ? 1 : clamp01(1 - m.price.spikeCount60 * 0.35),
      detail: `Spikes (60): ${m.price.spikeCount60}`,
    }),
  },
  LOW_VOLATILITY_BAND: {
    labelEn: "Low volatility Bollinger band",
    labelSi: "අඩු අස්ථාවරත්ව Bollinger කලාපය",
    evaluate: (m) => ({
      score: m.price.bbPosition === "INSIDE" && m.price.adx < 24 ? 0.95 : 0.45,
      detail: `BB=${m.price.bbPosition}, ADX=${m.price.adx.toFixed(1)}`,
    }),
  },
  FLAT_EMA_SLOPE: {
    labelEn: "Flat EMA slope (range-bound)",
    labelSi: "සමතලා EMA බෑවුම (රේන්ජ් වෙළඳපොල)",
    evaluate: (m) => ({
      score: clamp01(1 - Math.abs(m.price.lrAngle) / 10),
      detail: `Slope angle: ${m.price.lrAngle.toFixed(1)}°`,
    }),
  },
  NARROW_BOLLINGER_WIDTH: {
    labelEn: "Narrow Bollinger Band width",
    labelSi: "පටු Bollinger කලාප පළල",
    evaluate: (m) => ({
      score: clamp01(1 - m.price.bbWidth / 0.008),
      detail: `BB width: ${(m.price.bbWidth * 100).toFixed(3)}%`,
    }),
  },
  CONTROLLED_CHANNEL: {
    labelEn: "Controlled price channel",
    labelSi: "පාලිත මිල නාලිකාව",
    evaluate: (m) => ({
      score: m.price.regime === "STABLE_RANGE" ? 1 : m.price.spikeCount60 === 0 ? 0.7 : 0.25,
      detail: `Regime: ${m.price.regime}`,
    }),
  },
  STABLE_ACCU_WINDOW: {
    labelEn: "Stable Accumulator window",
    labelSi: "ස්ථාවර Accumulator කාලසීමාව",
    evaluate: (m) => ({
      score: m.price.spikeCount60 === 0 && m.price.bbPosition === "INSIDE" ? 0.95 : 0.3,
      detail: `Regime=${m.price.regime}, Spikes=${m.price.spikeCount60}`,
    }),
  },

  // === RISE / FALL & HIGHER / LOWER ===
  UPTREND_PRICE_ACTION: {
    labelEn: "Clean bullish price action",
    labelSi: "පැහැදිලි ඉහළ යන මිල චලනය",
    evaluate: (m) => ({
      score: m.price.emaAlignment === "BULLISH" ? clamp01(0.6 + m.price.lrAngle / 20) : 0.25,
      detail: `EMA=${m.price.emaAlignment}, Angle=${m.price.lrAngle.toFixed(1)}°`,
    }),
  },
  EMA_BULLISH_ALIGNMENT: {
    labelEn: "EMA 9 > EMA 21 > EMA 50 alignment",
    labelSi: "EMA 9 > 21 > 50 ඉහළ පෙළගැස්ම",
    evaluate: (m) => ({
      score: m.price.emaAlignment === "BULLISH" ? 1 : m.price.ema9 > m.price.ema21 ? 0.6 : 0.2,
      detail: `EMA9=${m.price.ema9.toFixed(2)} / EMA21=${m.price.ema21.toFixed(2)}`,
    }),
  },
  POSITIVE_TICK_MOMENTUM: {
    labelEn: "Positive tick momentum",
    labelSi: "ධනාත්මක ටික් ගම්‍යතාව",
    evaluate: (m) => ({
      score: m.price.macdSlope === "UP" && m.price.rsi >= 50 && m.price.rsi <= 72 ? 0.95 : 0.4,
      detail: `MACD=${m.price.macdSlope}, RSI=${m.price.rsi.toFixed(1)}`,
    }),
  },
  MULTI_EMA_ALIGNED: {
    labelEn: "Multi-EMA directional alignment",
    labelSi: "බහු-EMA දිශානුගත පෙළගැස්ම",
    evaluate: (m) => ({
      score: m.price.emaAlignment !== "MIXED" ? 1 : 0.25,
      detail: `EMA Alignment: ${m.price.emaAlignment}`,
    }),
  },
  RSI_MOMENTUM_40_65_OR_35_60: {
    labelEn: "RSI momentum room (35–65)",
    labelSi: "RSI ගම්‍යතා කලාපය (35–65)",
    evaluate: (m) => {
      const r = m.price.rsi;
      const inBull = m.price.emaAlignment === "BULLISH" && r >= 45 && r <= 66;
      const inBear = m.price.emaAlignment === "BEARISH" && r >= 34 && r <= 55;
      const neutral = r >= 38 && r <= 65;
      return {
        score: inBull || inBear ? 1 : neutral ? 0.65 : 0.2,
        detail: `RSI(14): ${r.toFixed(1)}`,
      };
    },
  },
  ADX_GT_25: {
    labelEn: "ADX trend strength > 25",
    labelSi: "ADX ප්‍රවණතා ශක්තිය > 25",
    evaluate: (m) => ({
      score: m.price.adx >= 25 ? clamp01(0.75 + (m.price.adx - 25) / 40) : clamp01(m.price.adx / 30),
      detail: `ADX(14): ${m.price.adx.toFixed(1)}`,
    }),
  },
  STRONG_ADX: {
    labelEn: "Strong ADX trend",
    labelSi: "ශක්තිමත් ADX ප්‍රවණතාව",
    evaluate: (m) => ({
      score: clamp01(m.price.adx / 30),
      detail: `ADX(14): ${m.price.adx.toFixed(1)}`,
    }),
  },
  CLEAN_CANDLE_OPEN_MOMENTUM: {
    labelEn: "Clean candle open momentum",
    labelSi: "පැහැදිලි කැන්ඩල් ආරම්භක ගම්‍යතාව",
    evaluate: (m) => ({
      score: m.price.macdSlope !== "FLAT" && m.price.spikeCount60 <= 1 ? 0.9 : 0.4,
      detail: `MACD Slope: ${m.price.macdSlope}`,
    }),
  },
  DIRECTIONAL_EMA_SLOPE: {
    labelEn: "Directional EMA slope",
    labelSi: "දිශානුගත EMA බෑවුම",
    evaluate: (m) => ({
      score: clamp01(Math.abs(m.price.lrAngle) / 8),
      detail: `Angle: ${m.price.lrAngle.toFixed(1)}°`,
    }),
  },
  BOLLINGER_BAND_TOUCH_OR_BREAK: {
    labelEn: "Bollinger extreme touch/break",
    labelSi: "Bollinger සීමා ස්පර්ශය",
    evaluate: (m) => ({
      score:
        m.price.bbPosition === "UPPER_TOUCH" || m.price.bbPosition === "LOWER_TOUCH"
          ? 1
          : m.price.bbPosition === "OUTSIDE"
            ? 0.75
            : 0.35,
      detail: `BB Position: ${m.price.bbPosition}`,
    }),
  },
  MEAN_REVERSION_OR_MOMENTUM_CONFIRM: {
    labelEn: "Mean reversion / momentum confirm",
    labelSi: "මධ්‍යන්‍ය ආපසු හැරීම / ගම්‍යතා තහවුරුව",
    evaluate: (m) => {
      const extremeRsi = m.price.rsi > 68 || m.price.rsi < 32;
      return {
        score: extremeRsi || m.price.adx > 25 ? 0.9 : 0.45,
        detail: `RSI=${m.price.rsi.toFixed(1)}, ADX=${m.price.adx.toFixed(1)}`,
      };
    },
  },
  VOL100_BEARISH_OR_FLAT_BIAS: {
    labelEn: "Vol 100 bearish or flat slope",
    labelSi: "Vol 100 පහළ හෝ සමතලා නැඹුරුව",
    evaluate: (m) => ({
      score: m.price.emaAlignment === "BEARISH" ? 1 : m.price.lrAngle <= 1 ? 0.7 : 0.2,
      detail: `EMA=${m.price.emaAlignment}, Angle=${m.price.lrAngle.toFixed(1)}°`,
    }),
  },
  NO_SHARP_UPWARD_SPIKE: {
    labelEn: "No sharp upward spike",
    labelSi: "තියුණු ඉහළ පැනීම් නැත",
    evaluate: (m) => ({
      score: m.price.spikeCount60 === 0 && m.price.rsi < 68 ? 0.95 : 0.3,
      detail: `Spikes=${m.price.spikeCount60}, RSI=${m.price.rsi.toFixed(1)}`,
    }),
  },
  BEARISH_OR_FLAT_SLOPE: {
    labelEn: "Bearish or flat trend slope",
    labelSi: "පහළ හෝ සමතලා බෑවුම",
    evaluate: (m) => ({
      score: m.price.lrAngle <= 0.5 ? 0.9 : 0.25,
      detail: `Angle: ${m.price.lrAngle.toFixed(1)}°`,
    }),
  },
  VOL100_TWO_DIGIT_TRIGGER: {
    labelEn: "Vol 100 two-digit confirmation",
    labelSi: "Vol 100 ද්විත්ව අංක තහවුරුව",
    evaluate: (m) => {
      const lastTwo = m.digits.recentDigits.slice(-2);
      const lowConfirmed = lastTwo.length === 2 && lastTwo[0] <= 5 && lastTwo[1] <= 5;
      return {
        score: lowConfirmed ? 0.9 : 0.5,
        detail: `Last 2 digits: ${lastTwo.join(", ")}`,
      };
    },
  },

  // === LAST DIGIT — MATCHES / DIFFERS ===
  COLD_DIGIT_UNDER_6PCT: {
    labelEn: "Coldest digit < 6%",
    labelSi: "අඩුම අංකය < 6%",
    evaluate: (m) => {
      const p = m.digits.windows.w100.coldestPct;
      return {
        score: p <= 0.06 ? 1 : clamp01(1 - (p - 0.06) / 0.06),
        detail: `Digit ${m.digits.windows.w100.coldestDigit}: ${pct(p)} (100t)`,
      };
    },
  },
  COLDEST_DIGIT_UNDER_5PCT: {
    labelEn: "Coldest digit < 5%",
    labelSi: "අඩුම අංකය < 5%",
    evaluate: (m) => {
      const p = m.digits.windows.w100.coldestPct;
      return {
        score: p <= 0.05 ? 1 : clamp01(1 - (p - 0.05) / 0.06),
        detail: `Digit ${m.digits.windows.w100.coldestDigit}: ${pct(p)} (100t)`,
      };
    },
  },
  COLDEST_DIGIT_30_TICKS_LE_3_3PCT: {
    labelEn: "Coldest digit <= 3.3% (30 ticks)",
    labelSi: "අවසන් ටික් 30 තුළ අඩුම අංකය <= 3.3%",
    evaluate: (m) => {
      const p = m.digits.windows.w30.coldestPct;
      return {
        score: p <= 0.034 ? 1 : clamp01(1 - (p - 0.034) / 0.08),
        detail: `Digit ${m.digits.windows.w30.coldestDigit}: ${pct(p)} (30t)`,
      };
    },
  },
  ZERO_RECENT_HITS_TARGET_DIGIT: {
    labelEn: "Target digit absent in last 10 ticks",
    labelSi: "අවසන් ටික් 10 තුළ ඉලක්ක අංකය නැත",
    evaluate: (m) => {
      const cold = m.digits.windows.w30.coldestDigit;
      const last10 = m.digits.recentDigits.slice(-10);
      const hits = last10.filter((d) => d === cold).length;
      return {
        score: hits === 0 ? 1 : hits === 1 ? 0.55 : 0.15,
        detail: `Digit ${cold} hits in last 10: ${hits}`,
      };
    },
  },
  ALL_10_DIGITS_RANKED: {
    labelEn: "Clear 0–9 digit ranking spread",
    labelSi: "0–9 අංක ව්‍යාප්ති පරතරය",
    evaluate: (m) => {
      const spread =
        m.digits.windows.w100.hottestPct - m.digits.windows.w100.coldestPct;
      return {
        score: clamp01(spread / 0.12),
        detail: `Hot-Cold spread: ${pct(spread)}`,
      };
    },
  },
  STABLE_DIGIT_SPREAD: {
    labelEn: "Low digit repeat rate",
    labelSi: "අඩු අංක පුනරාවර්තන අනුපාතය",
    evaluate: (m) => ({
      score: clamp01(1 - m.digits.repeatRate / 0.2),
      detail: `Repeat rate: ${pct(m.digits.repeatRate)}`,
    }),
  },
  VOL100_COLD_DIGIT: {
    labelEn: "Vol 100 cold digit detected",
    labelSi: "Vol 100 සීතල අංකයක් හඳුනාගැනුණි",
    evaluate: (m) => ({
      score: clamp01(1 - (m.digits.windows.w50.coldestPct - 0.04) / 0.08),
      detail: `Digit ${m.digits.windows.w50.coldestDigit}: ${pct(m.digits.windows.w50.coldestPct)}`,
    }),
  },
  LOW_REPEAT_FREQUENCY: {
    labelEn: "Low consecutive repeat frequency",
    labelSi: "අඩු අනුක්‍රමික පුනරාවර්තනය",
    evaluate: (m) => ({
      score: clamp01(1 - m.digits.repeatRate / 0.18),
      detail: `Repeat rate: ${pct(m.digits.repeatRate)}`,
    }),
  },
  CONSECUTIVE_DIGIT_REPEAT_DETECTED: {
    labelEn: "Consecutive digit repeat detected",
    labelSi: "අනුක්‍රමික අංක පුනරාවර්තනය හමුවිය",
    evaluate: (m) => ({
      score: m.digits.consecutiveDigitStreak.length >= 2 ? 1 : 0.35,
      detail: `Streak: ${m.digits.consecutiveDigitStreak.length}x digit ${m.digits.consecutiveDigitStreak.digit}`,
    }),
  },
  LOW_TRIPLE_REPEAT_RATE: {
    labelEn: "Low triple-repeat rate",
    labelSi: "අඩු ත්‍රිත්ව පුනරාවර්තන අනුපාතය",
    evaluate: (m) => ({
      score: m.digits.tripleRepeatRate <= 0.015 ? 1 : clamp01(1 - m.digits.tripleRepeatRate * 20),
      detail: `Triple repeats: ${pct(m.digits.tripleRepeatRate)}`,
    }),
  },
  TRIPLE_WINDOW_COLD_DIGIT_CONFIRM: {
    labelEn: "Cold digit confirmed across 30/50/100t",
    labelSi: "30/50/100 ටික් කවුළු 3ම අඩු අංකය තහවුරු කරයි",
    evaluate: (m) => {
      const c30 = m.digits.windows.w30.coldestDigit;
      const c50 = m.digits.windows.w50.coldestDigit;
      const c100 = m.digits.windows.w100.coldestDigit;
      const matches = (c30 === c50 ? 1 : 0) + (c50 === c100 ? 1 : 0) + (c30 === c100 ? 1 : 0);
      return {
        score: matches >= 3 ? 1 : matches >= 1 ? 0.72 : 0.3,
        detail: `Coldest: 30t=${c30}, 50t=${c50}, 100t=${c100}`,
      };
    },
  },
  LOW_RECENT_HIT_RATE: {
    labelEn: "Low recent target digit hit rate",
    labelSi: "මෑතකදී අඩු හිට් අනුපාතය",
    evaluate: (m) => ({
      score: clamp01(1 - (m.digits.windows.w50.coldestPct - 0.03) / 0.09),
      detail: `Coldest 50t: ${pct(m.digits.windows.w50.coldestPct)}`,
    }),
  },
  DIGITS_5_AND_2_HOT_GT_14PCT: {
    labelEn: "Digits 5 or 2 hot (> 14%)",
    labelSi: "අංක 5 හෝ 2 උණුසුම් (> 14%)",
    evaluate: (m) => {
      const p5 = m.digits.windows.w50.freq[5] ?? 0;
      const p2 = m.digits.windows.w50.freq[2] ?? 0;
      const best = Math.max(p5, p2);
      return {
        score: best >= 0.14 ? 1 : clamp01(best / 0.14),
        detail: `D5=${pct(p5)}, D2=${pct(p2)}`,
      };
    },
  },
  SHORT_TERM_DIGIT_CLUSTERING: {
    labelEn: "Short-term digit clustering",
    labelSi: "කෙටි කාලීන අංක ඒකරාශී වීම",
    evaluate: (m) => ({
      score: clamp01((1 - m.digits.distributionEntropy) * 6),
      detail: `Entropy: ${m.digits.distributionEntropy.toFixed(3)}`,
    }),
  },

  // === EVEN / ODD ===
  PARITY_IMBALANCE_GT_58PCT: {
    labelEn: "Parity imbalance >= 58%",
    labelSi: "ඉරට්ටේ/ඔත්තේ අසමතුලිතතාව >= 58%",
    evaluate: (m) => {
      const dom = Math.max(m.digits.windows.w50.evenPct, m.digits.windows.w50.oddPct);
      return {
        score: dom >= 0.58 ? 1 : clamp01((dom - 0.5) / 0.08),
        detail: `Even ${pct(m.digits.windows.w50.evenPct)} / Odd ${pct(m.digits.windows.w50.oddPct)}`,
      };
    },
  },
  ALTERNATING_PARITY_SHIFT: {
    labelEn: "Active parity shift",
    labelSi: "සක්‍රීය ඉරට්ටේ/ඔත්තේ මාරුවීම",
    evaluate: (m) => ({
      score: m.digits.consecutiveParityStreak.length <= 2 ? 0.85 : 0.45,
      detail: `Streak: ${m.digits.consecutiveParityStreak.length}x ${m.digits.consecutiveParityStreak.parity}`,
    }),
  },
  PARITY_THRESHOLD_CROSSED_GT_60PCT: {
    labelEn: "Parity dominance >= 60%",
    labelSi: "ඉරට්ටේ/ඔත්තේ ප්‍රමුඛතාව >= 60%",
    evaluate: (m) => {
      const dom = Math.max(m.digits.windows.w50.evenPct, m.digits.windows.w50.oddPct);
      return {
        score: dom >= 0.6 ? 1 : clamp01((dom - 0.5) / 0.1),
        detail: `Max parity: ${pct(dom)}`,
      };
    },
  },
  JD10_PARITY_STREAK_4_PLUS: {
    labelEn: "Jump 10 parity streak >= 4",
    labelSi: "Jump 10 අඛණ්ඩ ඉරට්ටේ/ඔත්තේ රැල්ල >= 4",
    evaluate: (m) => ({
      score: m.digits.consecutiveParityStreak.length >= 4 ? 1 : clamp01(m.digits.consecutiveParityStreak.length / 4),
      detail: `Streak: ${m.digits.consecutiveParityStreak.length}x ${m.digits.consecutiveParityStreak.parity}`,
    }),
  },
  JD10_PARITY_IMBALANCE: {
    labelEn: "Jump 10 parity skew",
    labelSi: "Jump 10 ඉරට්ටේ/ඔත්තේ නැඹුරුව",
    evaluate: (m) => ({
      score: clamp01(m.digits.windows.w50.parityImbalance / 0.2),
      detail: `Imbalance: ${pct(m.digits.windows.w50.parityImbalance)}`,
    }),
  },
  VOL75_EVEN_BIAS_GT_56PCT: {
    labelEn: "Vol 75 Even bias >= 56%",
    labelSi: "Vol 75 ඉරට්ටේ නැඹුරුව >= 56%",
    evaluate: (m) => ({
      score: m.digits.windows.w50.evenPct >= 0.56 ? 1 : clamp01((m.digits.windows.w50.evenPct - 0.46) / 0.1),
      detail: `Even 50t: ${pct(m.digits.windows.w50.evenPct)}`,
    }),
  },
  ODD_STREAK_EXHAUSTION: {
    labelEn: "Odd streak exhaustion",
    labelSi: "ඔත්තේ රැල්ල අවසන් වීමේ ලකුණු",
    evaluate: (m) => ({
      score:
        m.digits.consecutiveParityStreak.parity === "ODD" &&
        m.digits.consecutiveParityStreak.length >= 3
          ? 0.95
          : 0.45,
      detail: `Streak: ${m.digits.consecutiveParityStreak.length}x ${m.digits.consecutiveParityStreak.parity}`,
    }),
  },
  VOL75_ODD_BIAS_GT_56PCT: {
    labelEn: "Vol 75 Odd bias >= 56%",
    labelSi: "Vol 75 ඔත්තේ නැඹුරුව >= 56%",
    evaluate: (m) => ({
      score: m.digits.windows.w50.oddPct >= 0.56 ? 1 : clamp01((m.digits.windows.w50.oddPct - 0.46) / 0.1),
      detail: `Odd 50t: ${pct(m.digits.windows.w50.oddPct)}`,
    }),
  },
  EVEN_STREAK_EXHAUSTION: {
    labelEn: "Even streak exhaustion",
    labelSi: "ඉරට්ටේ රැල්ල අවසන් වීමේ ලකුණු",
    evaluate: (m) => ({
      score:
        m.digits.consecutiveParityStreak.parity === "EVEN" &&
        m.digits.consecutiveParityStreak.length >= 3
          ? 0.95
          : 0.45,
      detail: `Streak: ${m.digits.consecutiveParityStreak.length}x ${m.digits.consecutiveParityStreak.parity}`,
    }),
  },
  "1S_EVEN_DOMINANCE_GT_58PCT": {
    labelEn: "1s Index Even dominance >= 58%",
    labelSi: "1s දර්ශක ඉරට්ටේ ප්‍රමුඛතාව >= 58%",
    evaluate: (m) => ({
      score: m.digits.windows.w50.evenPct >= 0.58 ? 1 : clamp01((m.digits.windows.w50.evenPct - 0.46) / 0.12),
      detail: `Even 50t: ${pct(m.digits.windows.w50.evenPct)}`,
    }),
  },
  ODD_STREAK_REVERSAL_SIGNAL: {
    labelEn: "Odd streak reversal signal",
    labelSi: "ඔත්තේ රැල්ල ආපසු හැරීමේ සංඥාව",
    evaluate: (m) => ({
      score:
        m.digits.consecutiveParityStreak.parity === "ODD" &&
        m.digits.consecutiveParityStreak.length >= 3
          ? 0.95
          : 0.5,
      detail: `Streak: ${m.digits.consecutiveParityStreak.length}x ${m.digits.consecutiveParityStreak.parity}`,
    }),
  },

  // === OVER / UNDER ===
  LOW_DIGIT_DROUGHT: {
    labelEn: "Low digits (0–2) drought",
    labelSi: "අඩු අංක (0–2) හිඟතාව",
    evaluate: (m) => {
      const over2 = m.digits.windows.w50.overHitRate[2];
      return {
        score: clamp01((over2 - 0.65) / 0.18),
        detail: `Over 2 hit rate: ${pct(over2)}`,
      };
    },
  },
  FILTER_CONFIRMATION: {
    labelEn: "Trend/MA filter confirmation",
    labelSi: "ප්‍රවණතා/MA පෙරහන් තහවුරුව",
    evaluate: (m) => ({
      score: m.price.spikeCount60 <= 1 ? 0.85 : 0.4,
      detail: `Regime: ${m.price.regime}`,
    }),
  },
  OVER_BARRIER_ADVANTAGE: {
    labelEn: "Over barrier hit advantage",
    labelSi: "Over බාධක වාසිය",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w50.overHitRate[2] - 0.65) / 0.15),
      detail: `Over 2: ${pct(m.digits.windows.w50.overHitRate[2])}`,
    }),
  },
  LOW_DIGITS_QUIET_LAST_30: {
    labelEn: "Low digits quiet (last 30t)",
    labelSi: "අවසන් ටික් 30 තුළ අඩු අංක නිහඬයි",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w30.overHitRate[1] - 0.75) / 0.15),
      detail: `Over 1 (30t): ${pct(m.digits.windows.w30.overHitRate[1])}`,
    }),
  },
  OVER_HIT_RATE_GT_80PCT: {
    labelEn: "Over 1 hit rate > 80%",
    labelSi: "Over 1 ජයග්‍රාහී අනුපාතය > 80%",
    evaluate: (m) => ({
      score: m.digits.windows.w50.overHitRate[1] >= 0.8 ? 1 : clamp01(m.digits.windows.w50.overHitRate[1] / 0.85),
      detail: `Over 1 (50t): ${pct(m.digits.windows.w50.overHitRate[1])}`,
    }),
  },
  OVER_BARRIER_FAVORABLE_LAST_50: {
    labelEn: "Favorable Over barrier (50t)",
    labelSi: "හිතකර Over බාධකය (50t)",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w50.overHitRate[2] - 0.64) / 0.16),
      detail: `Over 2 (50t): ${pct(m.digits.windows.w50.overHitRate[2])}`,
    }),
  },
  LOW_DIGITS_UNDER_20PCT: {
    labelEn: "Low digits (0–1) < 20%",
    labelSi: "අඩු අංක (0–1) < 20%",
    evaluate: (m) => {
      const low01 = (m.digits.windows.w50.freq[0] ?? 0) + (m.digits.windows.w50.freq[1] ?? 0);
      return {
        score: low01 <= 0.2 ? 1 : clamp01(1 - (low01 - 0.2) / 0.15),
        detail: `Digits 0-1: ${pct(low01)}`,
      };
    },
  },
  VOL100_HIGH_DIGIT_DROUGHT: {
    labelEn: "Vol 100 high-digit drought",
    labelSi: "Vol 100 ඉහළ අංක හිඟතාව",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w50.underHitRate[7] - 0.65) / 0.15),
      detail: `Under 7 (50t): ${pct(m.digits.windows.w50.underHitRate[7])}`,
    }),
  },
  UNDER_BARRIER_SAFE: {
    labelEn: "Under barrier safe zone",
    labelSi: "Under බාධක ආරක්ෂිත කලාපය",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w50.underHitRate[8] - 0.75) / 0.15),
      detail: `Under 8 (50t): ${pct(m.digits.windows.w50.underHitRate[8])}`,
    }),
  },
  DIGIT_9_COLD_UNDER_7PCT: {
    labelEn: "Digit 9 cold (< 7%)",
    labelSi: "අංක 9 සීතලයි (< 7%)",
    evaluate: (m) => {
      const p9 = m.digits.windows.w50.freq[9] ?? 0.1;
      return {
        score: p9 <= 0.07 ? 1 : clamp01(1 - (p9 - 0.07) / 0.08),
        detail: `Digit 9 (50t): ${pct(p9)}`,
      };
    },
  },
  DIGITS_0_TO_4_ABOVE_52PCT: {
    labelEn: "Digits 0–4 above 52%",
    labelSi: "අංක 0–4 52% ට වැඩි",
    evaluate: (m) => {
      const sum04 = [0, 1, 2, 3, 4].reduce((s, d) => s + (m.digits.windows.w50.freq[d] ?? 0), 0);
      return {
        score: sum04 >= 0.52 ? 1 : clamp01((sum04 - 0.35) / 0.17),
        detail: `Digits 0–4 (50t): ${pct(sum04)}`,
      };
    },
  },
  DIGITS_7_8_9_QUIET: {
    labelEn: "High digits (7–9) quiet",
    labelSi: "ඉහළ අංක (7–9) නිහඬයි",
    evaluate: (m) => {
      const under7 = m.digits.windows.w50.underHitRate[7];
      return {
        score: clamp01((under7 - 0.65) / 0.15),
        detail: `Under 7 (50t): ${pct(under7)}`,
      };
    },
  },
  LOW_DIGITS_0_1_2_ACTIVE: {
    labelEn: "Low digits (0–2) active",
    labelSi: "අඩු අංක (0–2) සක්‍රීයයි",
    evaluate: (m) => {
      const sum02 = (m.digits.windows.w50.freq[0] ?? 0) + (m.digits.windows.w50.freq[1] ?? 0) + (m.digits.windows.w50.freq[2] ?? 0);
      return {
        score: sum02 >= 0.32 ? 1 : clamp01(sum02 / 0.32),
        detail: `Digits 0–2 (50t): ${pct(sum02)}`,
      };
    },
  },
  DIGITS_0_TO_4_STABLE: {
    labelEn: "Digits 0–4 stable >= 50%",
    labelSi: "අංක 0–4 ස්ථාවර >= 50%",
    evaluate: (m) => {
      const sum04 = [0, 1, 2, 3, 4].reduce((s, d) => s + (m.digits.windows.w50.freq[d] ?? 0), 0);
      return {
        score: sum04 >= 0.5 ? 1 : clamp01((sum04 - 0.35) / 0.15),
        detail: `Digits 0–4 (50t): ${pct(sum04)}`,
      };
    },
  },
  VOL50_LOW_DIGITS_QUIET: {
    labelEn: "Vol 50 low digits quiet",
    labelSi: "Vol 50 අඩු අංක නිහඬයි",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w50.overHitRate[2] - 0.65) / 0.15),
      detail: `Over 2: ${pct(m.digits.windows.w50.overHitRate[2])}`,
    }),
  },
  OVER_HIT_RATE_HIGH: {
    labelEn: "Over hit rate high",
    labelSi: "Over ජයග්‍රාහී අනුපාතය ඉහළයි",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w50.overHitRate[2] - 0.65) / 0.15),
      detail: `Over 2: ${pct(m.digits.windows.w50.overHitRate[2])}`,
    }),
  },
  FOUR_TICK_DIGIT_PATTERN: {
    labelEn: "4-tick qualifying pattern",
    labelSi: "ටික් 4 අංක රටාව",
    evaluate: (m) => {
      const last4 = m.digits.recentDigits.slice(-4);
      const lowCount = last4.filter((d) => d <= 3).length;
      const highCount = last4.filter((d) => d >= 6).length;
      const score = Math.max(lowCount, highCount) >= 3 ? 0.92 : 0.48;
      return { score, detail: `Last 4 digits: ${last4.join(", ")}` };
    },
  },
  BARRIER_PRESSURE_CONFIRM: {
    labelEn: "Barrier density pressure",
    labelSi: "බාධක ඝනත්ව පීඩනය",
    evaluate: (m) => {
      const best = Math.max(m.digits.windows.w50.overHitRate[2], m.digits.windows.w50.underHitRate[7]);
      return { score: clamp01((best - 0.66) / 0.14), detail: `Best Over2/Under7: ${pct(best)}` };
    },
  },
  THREE_DIGIT_SCAN_CONFIRM: {
    labelEn: "3-digit scan confirmation",
    labelSi: "අංක 3 ස්කෑන් තහවුරුව",
    evaluate: (m) => {
      const last3 = m.digits.recentDigits.slice(-3);
      const allHigh = last3.length === 3 && last3.every((d) => d >= 4);
      const allLow = last3.length === 3 && last3.every((d) => d <= 5);
      return { score: allHigh || allLow ? 0.9 : 0.5, detail: `Last 3: ${last3.join(", ")}` };
    },
  },
  FAVORABLE_BARRIER_DENSITY: {
    labelEn: "Favorable Over/Under density",
    labelSi: "හිතකර Over/Under ඝනත්වය",
    evaluate: (m) => {
      const best = Math.max(m.digits.windows.w50.overHitRate[2], m.digits.windows.w50.underHitRate[7]);
      return { score: clamp01((best - 0.65) / 0.15), detail: `Density: ${pct(best)}` };
    },
  },
  SAMPLE_COLLECTION_COMPLETE: {
    labelEn: "Warm-up sample >= 60 ticks",
    labelSi: "ටික් 60+ සාම්පල සම්පූර්ණයි",
    evaluate: (m) => ({
      score: m.tickCount >= 60 ? 1 : clamp01(m.tickCount / 60),
      detail: `Ticks: ${m.tickCount}`,
    }),
  },
  BARRIER_EDGE_DETECTED: {
    labelEn: "Statistical barrier edge",
    labelSi: "සංඛ්‍යානමය බාධක වාසිය",
    evaluate: (m) => {
      const best = Math.max(m.digits.windows.w50.overHitRate[2], m.digits.windows.w50.underHitRate[7]);
      return { score: clamp01((best - 0.66) / 0.14), detail: `Edge: ${pct(best)}` };
    },
  },
  "1S_TAIL_DIGITS_0_1_QUIET_OR_8_9_QUIET": {
    labelEn: "1s tail digits (0–1 or 8–9) quiet",
    labelSi: "1s අග අංක (0–1 හෝ 8–9) නිහඬයි",
    evaluate: (m) => {
      const best = Math.max(m.digits.windows.w50.overHitRate[1], m.digits.windows.w50.underHitRate[8]);
      return { score: clamp01((best - 0.78) / 0.12), detail: `Over1=${pct(m.digits.windows.w50.overHitRate[1])}, Under8=${pct(m.digits.windows.w50.underHitRate[8])}` };
    },
  },
  HIGH_HIT_PROBABILITY_GT_82PCT: {
    labelEn: "Hit probability > 82%",
    labelSi: "ජයග්‍රාහී සම්භාවිතාව > 82%",
    evaluate: (m) => {
      const best = Math.max(m.digits.windows.w50.overHitRate[1], m.digits.windows.w50.underHitRate[8]);
      return { score: best >= 0.82 ? 1 : clamp01((best - 0.7) / 0.12), detail: `Best: ${pct(best)}` };
    },
  },
  DIGITS_4_TO_9_ABOVE_65PCT: {
    labelEn: "Digits 4–9 above 65%",
    labelSi: "අංක 4–9 65% ට වැඩි",
    evaluate: (m) => ({
      score: m.digits.windows.w50.overHitRate[3] >= 0.65 ? 1 : clamp01(m.digits.windows.w50.overHitRate[3] / 0.65),
      detail: `Over 3 (50t): ${pct(m.digits.windows.w50.overHitRate[3])}`,
    }),
  },
  LOW_DIGITS_0_1_2_QUIET: {
    labelEn: "Low digits (0–2) quiet",
    labelSi: "අඩු අංක (0–2) නිහඬයි",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w50.overHitRate[2] - 0.65) / 0.15),
      detail: `Over 2: ${pct(m.digits.windows.w50.overHitRate[2])}`,
    }),
  },
  LOW_DIGITS_0_1_2_QUIET_FOR_OVER2_BACKUP: {
    labelEn: "Over 2 backup safe (0–2 quiet)",
    labelSi: "Over 2 උපස්ථය සඳහා 0–2 නිහඬයි",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w50.overHitRate[2] - 0.65) / 0.15),
      detail: `Over 2: ${pct(m.digits.windows.w50.overHitRate[2])}`,
    }),
  },
  TAIL_IMBALANCE_1_2_VS_8_9: {
    labelEn: "Tail imbalance (1–2 vs 8–9)",
    labelSi: "අග අංක අසමතුලිතතාව (1–2 vs 8–9)",
    evaluate: (m) => {
      const diff = Math.abs(
        m.digits.windows.w50.tailCompare.low12 - m.digits.windows.w50.tailCompare.high89
      );
      return {
        score: clamp01(diff / 0.12),
        detail: `1-2=${pct(m.digits.windows.w50.tailCompare.low12)} vs 8-9=${pct(m.digits.windows.w50.tailCompare.high89)}`,
      };
    },
  },
  THIN_TAIL_BELOW_14PCT: {
    labelEn: "Thinner tail < 14%",
    labelSi: "තුනී අග කලාපය < 14%",
    evaluate: (m) => {
      const thinner = Math.min(
        m.digits.windows.w50.tailCompare.low12,
        m.digits.windows.w50.tailCompare.high89
      );
      return {
        score: thinner <= 0.14 ? 1 : clamp01(1 - (thinner - 0.14) / 0.1),
        detail: `Thinner tail: ${pct(thinner)}`,
      };
    },
  },
  THREE_TICK_HIGH_DIGIT_DECAY: {
    labelEn: "High-digit decay in last 3 ticks",
    labelSi: "අවසන් ටික් 3 තුළ ඉහළ අංක අඩුවීම",
    evaluate: (m) => {
      const last3 = m.digits.recentDigits.slice(-3);
      const decay = last3.length === 3 && last3.every((d) => d <= 6);
      return { score: decay ? 0.92 : 0.45, detail: `Last 3: ${last3.join(", ")}` };
    },
  },
  UNDER_PREDICTION_LADDER_ALIGNED: {
    labelEn: "Under prediction ladder aligned",
    labelSi: "Under පුරෝකථන පෙළගැස්ම සුදුසුයි",
    evaluate: (m) => ({
      score: clamp01((m.digits.windows.w50.underHitRate[7] - 0.65) / 0.15),
      detail: `Under 7: ${pct(m.digits.windows.w50.underHitRate[7])}`,
    }),
  },

  // === MIXED / ADAPTIVE ===
  DIGIT_DISTRIBUTION_SKEW: {
    labelEn: "Measurable digit skew",
    labelSi: "මැනිය හැකි අංක නැඹුරුව",
    evaluate: (m) => ({
      score: clamp01((1 - m.digits.distributionEntropy) * 8),
      detail: `Entropy: ${m.digits.distributionEntropy.toFixed(3)}`,
    }),
  },
  MODERATE_TICK_SPEED: {
    labelEn: "Clean volatility & tick flow",
    labelSi: "පැහැදිලි ටික් ප්‍රවාහය",
    evaluate: (m) => ({
      score: m.price.spikeCount60 <= 1 ? 0.9 : 0.4,
      detail: `Spikes (60): ${m.price.spikeCount60}`,
    }),
  },
  CANDLE_DIRECTION_CONFIRM: {
    labelEn: "Candle direction confirmed",
    labelSi: "කැන්ඩල් දිශාව තහවුරු විය",
    evaluate: (m) => ({
      score: m.price.emaAlignment !== "MIXED" ? 0.95 : 0.4,
      detail: `EMA: ${m.price.emaAlignment}`,
    }),
  },
  DIGIT_PATTERN_CONFLUENCE: {
    labelEn: "Digit pattern confluence",
    labelSi: "අංක රටා එකඟතාව",
    evaluate: (m) => {
      const best = Math.max(m.digits.windows.w50.overHitRate[2], m.digits.windows.w50.underHitRate[7]);
      return { score: clamp01((best - 0.64) / 0.15), detail: `Digit bias: ${pct(best)}` };
    },
  },
  CLEAN_VOLATILITY: {
    labelEn: "Clean volatility (no whipsaw)",
    labelSi: "පැහැදිලි අස්ථාවරත්වය",
    evaluate: (m) => ({
      score: m.price.spikeCount60 === 0 ? 0.95 : clamp01(1 - m.price.spikeCount60 * 0.25),
      detail: `Regime: ${m.price.regime}`,
    }),
  },
  CLEAN_MOMENTUM_OR_DIGIT_EDGE: {
    labelEn: "Momentum or digit edge present",
    labelSi: "ගම්‍යතා හෝ අංක වාසියක් ඇත",
    evaluate: (m) => {
      const trendScore = m.price.emaAlignment !== "MIXED" && m.price.adx >= 22 ? 0.9 : 0.4;
      const digitScore = clamp01((1 - m.digits.distributionEntropy) * 8);
      return {
        score: Math.max(trendScore, digitScore),
        detail: `ADX=${m.price.adx.toFixed(1)}, Entropy=${m.digits.distributionEntropy.toFixed(3)}`,
      };
    },
  },
  LOW_NOISE: {
    labelEn: "Low market noise",
    labelSi: "අඩු වෙළඳපොල ඝෝෂාව",
    evaluate: (m) => ({
      score: m.price.spikeCount60 <= 1 ? 0.9 : 0.35,
      detail: `Spikes: ${m.price.spikeCount60}`,
    }),
  },
  HIGH_CONFIDENCE_SIGNAL_GT_85PCT: {
    labelEn: "Multi-signal confluence > 85%",
    labelSi: "බහු-සංඥා එකඟතාව > 85%",
    evaluate: (m) => {
      const priceScore = m.price.emaAlignment !== "MIXED" && m.price.adx >= 25 ? 0.92 : 0.45;
      const parityScore = Math.max(m.digits.windows.w50.evenPct, m.digits.windows.w50.oddPct) >= 0.58 ? 0.9 : 0.4;
      return {
        score: Math.max(priceScore, parityScore),
        detail: `ADX=${m.price.adx.toFixed(1)}, Parity=${pct(Math.max(m.digits.windows.w50.evenPct, m.digits.windows.w50.oddPct))}`,
      };
    },
  },
  MULTI_INDICATOR_AGREEMENT: {
    labelEn: "Multi-indicator agreement",
    labelSi: "බහු-දර්ශක එකඟතාව",
    evaluate: (m) => ({
      score: m.price.emaAlignment !== "MIXED" && m.price.macdSlope !== "FLAT" ? 0.9 : 0.45,
      detail: `EMA=${m.price.emaAlignment}, MACD=${m.price.macdSlope}`,
    }),
  },

  // === XML-VERIFIED SPECIFIC TRIGGERS ===
  OVER_0_HIT_RATE_GT_88PCT: {
    labelEn: "Over 0 hit rate >= 88% (Digit 0 <= 12%)",
    labelSi: "Over 0 ජයග්‍රාහී අනුපාතය >= 88% (අංක 0 <= 12%)",
    evaluate: (m) => {
      const ov0 = m.digits.windows.w50.overHitRate[0];
      return {
        score: ov0 >= 0.9 ? 1 : ov0 >= 0.88 ? 0.88 : clamp01((ov0 - 0.78) / 0.12),
        detail: `Over 0 (50t): ${pct(ov0)}`,
      };
    },
  },
  OVER_1_HIT_RATE_GT_80PCT: {
    labelEn: "Over 1 hit rate >= 80% (Digits 0–1 <= 20%)",
    labelSi: "Over 1 ජයග්‍රාහී අනුපාතය >= 80% (අංක 0–1 <= 20%)",
    evaluate: (m) => {
      const ov1 = m.digits.windows.w50.overHitRate[1];
      return {
        score: ov1 >= 0.82 ? 1 : ov1 >= 0.8 ? 0.85 : clamp01((ov1 - 0.68) / 0.14),
        detail: `Over 1 (50t): ${pct(ov1)}`,
      };
    },
  },
  UNDER_8_HIT_RATE_GT_88PCT: {
    labelEn: "Under 8 hit rate >= 88% (Digits 8–9 <= 12%)",
    labelSi: "Under 8 ජයග්‍රාහී අනුපාතය >= 88% (අංක 8–9 <= 12%)",
    evaluate: (m) => {
      const u8 = m.digits.windows.w50.underHitRate[8];
      return {
        score: u8 >= 0.9 ? 1 : u8 >= 0.88 ? 0.88 : clamp01((u8 - 0.75) / 0.15),
        detail: `Under 8 (50t): ${pct(u8)}`,
      };
    },
  },
  OVER_3_UNDER_6_DUAL_EDGE: {
    labelEn: "Over 3 or Under 6 dual barrier edge",
    labelSi: "Over 3 හෝ Under 6 ද්විත්ව බාධක වාසිය",
    evaluate: (m) => {
      const ov3 = m.digits.windows.w50.overHitRate[3];
      const u6 = m.digits.windows.w50.underHitRate[6];
      const best = Math.max(ov3, u6);
      return {
        score: best >= 0.66 ? 1 : clamp01((best - 0.52) / 0.14),
        detail: `Over3=${pct(ov3)}, Under6=${pct(u6)}`,
      };
    },
  },
  ACCU_1PCT_STABLE_CHANNEL: {
    labelEn: "1% Growth Accumulator calm channel",
    labelSi: "1% වර්ධන Accumulator ස්ථාවර නාලිකාව",
    evaluate: (m) => {
      const ok = m.price.spikeCount60 === 0 && m.price.bbPosition === "INSIDE";
      return {
        score: ok && m.price.adx < 25 ? 0.98 : ok ? 0.85 : 0.3,
        detail: `Spikes=${m.price.spikeCount60}, BB=${m.price.bbPosition}, ADX=${m.price.adx.toFixed(1)}`,
      };
    },
  },
  ACCU_5PCT_ULTRA_CALM: {
    labelEn: "5% Growth Accumulator ultra-low variance",
    labelSi: "5% වර්ධන Accumulator ඉතා අඩු විචල්‍යතාව",
    evaluate: (m) => {
      const ultraCalm =
        m.price.spikeCount60 === 0 &&
        m.price.bbPosition === "INSIDE" &&
        m.price.returnStdDev < 0.0014 &&
        Math.abs(m.price.lrAngle) < 4;
      return {
        score: ultraCalm ? 0.96 : m.price.spikeCount60 === 0 ? 0.62 : 0.18,
        detail: `SD=${(m.price.returnStdDev * 100).toFixed(4)}%, Angle=${m.price.lrAngle.toFixed(1)}°`,
      };
    },
  },
  DIGIT_0_SUPPRESSED_LT_10PCT: {
    labelEn: "Digit 0 suppressed (< 10%)",
    labelSi: "අංක 0 අඩු මට්ටමක (< 10%)",
    evaluate: (m) => {
      const p0 = m.digits.windows.w50.freq[0] ?? 0.1;
      return {
        score: p0 <= 0.08 ? 1 : p0 <= 0.1 ? 0.85 : clamp01(1 - (p0 - 0.1) / 0.08),
        detail: `Digit 0 (50t): ${pct(p0)}`,
      };
    },
  },
  DIGIT_9_SUPPRESSED_LT_10PCT: {
    labelEn: "Digit 9 suppressed (< 10%)",
    labelSi: "අංක 9 අඩු මට්ටමක (< 10%)",
    evaluate: (m) => {
      const p9 = m.digits.windows.w50.freq[9] ?? 0.1;
      return {
        score: p9 <= 0.08 ? 1 : p9 <= 0.1 ? 0.85 : clamp01(1 - (p9 - 0.1) / 0.08),
        detail: `Digit 9 (50t): ${pct(p9)}`,
      };
    },
  },
  GHOST_DIGIT_COLD_AND_OU_SAFE: {
    labelEn: "Ghost Digit cold target + OU recovery safe",
    labelSi: "Ghost Digit සීතල අංකය + OU ආවරණ සුරක්ෂිතතාව",
    evaluate: (m) => {
      const coldP = m.digits.windows.w30.coldestPct;
      const ouSafe = Math.max(m.digits.windows.w50.overHitRate[2], m.digits.windows.w50.underHitRate[7]);
      const score = clamp01((1 - coldP / 0.12) * 0.65 + clamp01((ouSafe - 0.65) / 0.15) * 0.35);
      return {
        score,
        detail: `Cold ${m.digits.windows.w30.coldestDigit}: ${pct(coldP)}, OU Best: ${pct(ouSafe)}`,
      };
    },
  },
  SIGNAL_BOT_V5_DIFFERS_SAFE: {
    labelEn: "Digit 5 suppressed for Differs (< 8%)",
    labelSi: "Differs සඳහා අංක 5 අඩුයි (< 8%)",
    evaluate: (m) => {
      const p5 = m.digits.windows.w50.freq[5] ?? 0.1;
      return {
        score: p5 <= 0.08 ? 1 : clamp01(1 - (p5 - 0.08) / 0.08),
        detail: `Digit 5 (50t): ${pct(p5)}`,
      };
    },
  },

  // === SMART MARKET TRAP & PARITY EXHAUSTION FILTERS ===
  CHOP_DETECTED: {
    labelEn: "No sideways chop trap",
    labelSi: "අවුල් සහගත Sideways උගුලක් නැත",
    evaluate: (m) => ({
      score: m.price.regime === "SIDEWAYS_CHOPPY" ? 0.15 : 1,
      detail: `Regime: ${m.price.regime} (ADX ${m.price.adx.toFixed(1)})`,
    }),
  },
  SPIKE_STORM: {
    labelEn: "No spike storm (spikes < 2 in 60t)",
    labelSi: "හදිසි පැනීම් කුණාටුවක් නැත (< 2 / 60t)",
    evaluate: (m) => ({
      score:
        m.price.spikeCount60 >= 2
          ? 0.1
          : m.price.spikeCount60 === 1
            ? 0.55
            : 1,
      detail: `Spikes (60t): ${m.price.spikeCount60}`,
    }),
  },
  PARITY_EXHAUSTION_6_STREAK: {
    labelEn: "6+ parity streak exhaustion reversal",
    labelSi: "අඛණ්ඩ 6+ ඉරට්ටේ/ඔත්තේ ආපසු හැරීම",
    evaluate: (m) => {
      const len = m.digits.consecutiveParityStreak.length;
      const parity = m.digits.consecutiveParityStreak.parity;
      return {
        score: len >= 6 ? 0.98 : len >= 4 ? 0.72 : 0.4,
        detail: `Streak: ${len}x ${parity}`,
      };
    },
  },
};

export interface MarketTrapReport {
  chopDetected: boolean;
  spikeStorm: boolean;
  volatileRegime: boolean;
  parityExhaustionOpposite: "DIGITEVEN" | "DIGITODD" | null;
  parityStreakLength: number;
  hasAnyTrap: boolean;
}

export function evaluateMarketTraps(market: MarketSnapshot): MarketTrapReport {
  const chopDetected = market.price.regime === "SIDEWAYS_CHOPPY";
  const spikeStorm = market.price.spikeCount60 >= 2;
  const volatileRegime = market.price.regime === "VOLATILE";
  const streakLen = market.digits.consecutiveParityStreak.length;
  const parityExhaustionOpposite =
    streakLen >= 6
      ? market.digits.consecutiveParityStreak.parity === "EVEN"
        ? "DIGITODD"
        : "DIGITEVEN"
      : null;

  return {
    chopDetected,
    spikeStorm,
    volatileRegime,
    parityExhaustionOpposite,
    parityStreakLength: streakLen,
    hasAnyTrap: chopDetected || spikeStorm || volatileRegime,
  };
}

function deriveSuggestedSettings(
  bot: BotDefinition,
  market: MarketSnapshot,
  balanceUsd: number,
  riskMode: RiskMode
): SuggestedSettings {
  const stakePct =
    riskMode === "SAFE" ? 0.01 : riskMode === "BALANCED" ? 0.015 : 0.02;
  const stakeUsd = Number(Math.max(0.35, balanceUsd * stakePct).toFixed(2));
  const stopLoss =
    riskMode === "SAFE"
      ? "Stop after 2 consecutive losses (max 4% daily DD)"
      : riskMode === "BALANCED"
        ? "Stop after 3 consecutive losses (max 8% daily DD)"
        : "Hard Stop Loss at 15% of session capital";

  const base: SuggestedSettings = {
    stake_percent_of_balance: `${(stakePct * 100).toFixed(1)}%`,
    suggested_stake_usd: stakeUsd,
    stop_loss_rule: stopLoss,
  };

  if (bot.category === "ACCUMULATOR") {
    return {
      ...base,
      contract_type: "ACCU",
      growth_rate: bot.xml_params?.growth_rate ?? "1%",
      take_profit_ticks: riskMode === "SAFE" ? 6 : 8,
    };
  }

  if (bot.category === "RISE_FALL" || bot.category === "HIGHER_LOWER") {
    const dir: "CALL" | "PUT" =
      bot.contract_types.length === 1
        ? (bot.contract_types[0] as "CALL" | "PUT")
        : market.price.emaAlignment === "BEARISH"
          ? "PUT"
          : "CALL";
    return {
      ...base,
      contract_type: dir,
      signal_direction: dir,
      take_profit_ticks: 5,
    };
  }

  if (bot.category === "MATCHES_DIFFERS") {
    const isMatch = bot.contract_types.includes("DIGITMATCH");
    const targetDigit = isMatch
      ? (market.digits.windows.w50.freq[5] ?? 0) >= (market.digits.windows.w50.freq[2] ?? 0)
        ? 5
        : 2
      : bot.entry_conditions.min_window_ticks <= 30
        ? market.digits.windows.w30.coldestDigit
        : market.digits.windows.w100.coldestDigit;
    return {
      ...base,
      contract_type: isMatch ? "DIGITMATCH" : "DIGITDIFF",
      prediction_digit: targetDigit,
    };
  }

  if (bot.category === "EVEN_ODD") {
    const traps = evaluateMarketTraps(market);
    const preferEven =
      bot.contract_types.length === 1 && bot.contract_types[0] === "DIGITEVEN"
        ? true
        : bot.contract_types.length === 1 && bot.contract_types[0] === "DIGITODD"
          ? false
          : traps.parityExhaustionOpposite
            ? traps.parityExhaustionOpposite === "DIGITEVEN"
            : market.digits.windows.w50.evenPct >=
              market.digits.windows.w50.oddPct;
    return {
      ...base,
      contract_type: preferEven ? "DIGITEVEN" : "DIGITODD",
    };
  }

  if (bot.category === "OVER_UNDER") {
    const defPred = bot.xml_params?.default_prediction;
    const preferUnder =
      bot.contract_types.length === 1 && bot.contract_types[0] === "DIGITUNDER"
        ? true
        : bot.contract_types.length === 1 && bot.contract_types[0] === "DIGITOVER"
          ? false
          : bot.contract_types.includes("DIGITUNDER") &&
              market.digits.windows.w50.underHitRate[7] >
                market.digits.windows.w50.overHitRate[2];

    const overPred =
      typeof defPred === "number" && !preferUnder && defPred <= 3
        ? defPred
        : 2;
    const underPred =
      typeof defPred === "number" && preferUnder && defPred >= 6
        ? defPred
        : 7;

    return {
      ...base,
      contract_type: preferUnder ? "DIGITUNDER" : "DIGITOVER",
      prediction_digit: preferUnder ? underPred : overPred,
    };
  }

  // MIXED_ADAPTIVE
  const preferPrice = market.price.adx >= 25 && market.price.emaAlignment !== "MIXED";
  if (preferPrice && bot.contract_types.includes("CALL")) {
    const dir = market.price.emaAlignment === "BEARISH" ? "PUT" : "CALL";
    return {
      ...base,
      contract_type: dir,
      signal_direction: dir,
    };
  }
  const overFavored =
    market.digits.windows.w50.overHitRate[2] >= market.digits.windows.w50.underHitRate[7];
  return {
    ...base,
    contract_type: overFavored ? "DIGITOVER" : "DIGITUNDER",
    prediction_digit: overFavored ? 2 : 7,
  };
}

function buildFallbackRationales(
  bot: BotDefinition,
  market: MarketSnapshot,
  score: number,
  settings: SuggestedSettings
): { en: string; si: string } {
  const cold = market.digits.windows.w30.coldestDigit;
  const coldPct = pct(market.digits.windows.w30.coldestPct);
  const evenPct = pct(market.digits.windows.w50.evenPct);

  if (bot.category === "ACCUMULATOR") {
    return {
      en: `${market.name} price is ${market.price.bbPosition.toLowerCase()} the Bollinger Channel with ${market.price.spikeCount60} spikes in the last 60 ticks (ADX ${market.price.adx.toFixed(1)}), scoring ${score}% for ${bot.name}.`,
      si: `${market.nameSi} මිල Bollinger කලාපය තුළ ස්ථාවරව පවතින අතර අවසන් ටික් 60 තුළ හදිසි පැනීම් ${market.price.spikeCount60} කි (ADX ${market.price.adx.toFixed(1)}). ${bot.name} සඳහා ගැලපීම ${score}% කි.`,
    };
  }

  if (bot.category === "RISE_FALL" || bot.category === "HIGHER_LOWER") {
    return {
      en: `${market.name} shows ${market.price.emaAlignment} EMA alignment, ADX ${market.price.adx.toFixed(1)}, and RSI ${market.price.rsi.toFixed(1)} (${settings.signal_direction ?? "CALL"} bias) — ${score}% fit for ${bot.name}.`,
      si: `${market.nameSi} හි EMA පෙළගැස්ම ${market.price.emaAlignment}, ADX ${market.price.adx.toFixed(1)} සහ RSI ${market.price.rsi.toFixed(1)} ලෙස පවතී (${settings.signal_direction ?? "CALL"} නැඹුරුව). ${bot.name} සඳහා ගැලපීම ${score}% කි.`,
    };
  }

  if (bot.category === "MATCHES_DIFFERS") {
    return {
      en: `On ${market.name}, digit ${settings.prediction_digit ?? cold} appeared ${coldPct} in the last 30 ticks with ${pct(market.digits.repeatRate)} repeat rate — ${score}% match for ${bot.name}.`,
      si: `${market.nameSi} හි අවසන් ටික් 30 තුළ අංක ${settings.prediction_digit ?? cold} දර්ශනය වූයේ ${coldPct} ක් පමණි (පුනරාවර්තනය ${pct(market.digits.repeatRate)}). ${bot.name} සඳහා ගැලපීම ${score}% කි.`,
    };
  }

  if (bot.category === "EVEN_ODD") {
    return {
      en: `${market.name} shows ${evenPct} Even vs ${pct(market.digits.windows.w50.oddPct)} Odd over 50 ticks (streak: ${market.digits.consecutiveParityStreak.length}x ${market.digits.consecutiveParityStreak.parity}) — ${score}% fit for ${bot.name}.`,
      si: `${market.nameSi} හි ටික් 50 තුළ ඉරට්ටේ ${evenPct} සහ ඔත්තේ ${pct(market.digits.windows.w50.oddPct)} වේ (අඛණ්ඩ රැල්ල: ${market.digits.consecutiveParityStreak.length}x ${market.digits.consecutiveParityStreak.parity}). ගැලපීම ${score}% කි.`,
    };
  }

  return {
    en: `${market.name} scores ${score}% for ${bot.name}: Over 2 is ${pct(market.digits.windows.w50.overHitRate[2])}, Under 7 is ${pct(market.digits.windows.w50.underHitRate[7])}, RSI ${market.price.rsi.toFixed(1)}.`,
    si: `${market.nameSi} හි ${bot.name} සඳහා ගැලපීම ${score}% කි: Over 2 අගය ${pct(market.digits.windows.w50.overHitRate[2])}, Under 7 අගය ${pct(market.digits.windows.w50.underHitRate[7])}, RSI ${market.price.rsi.toFixed(1)}.`,
  };
}

export function scoreBotAgainstMarket(
  bot: BotDefinition,
  market: MarketSnapshot,
  balanceUsd: number,
  riskMode: RiskMode
): ScoredBotMatch {
  const triggerResults: TriggerEvaluation[] = bot.entry_conditions.triggers.map(
    (tag) => {
      const evaluator = TRIGGER_EVALUATORS[tag];
      if (!evaluator) {
        return {
          tag,
          labelEn: tag.replace(/_/g, " "),
          labelSi: tag.replace(/_/g, " "),
          satisfied: market.warmedUp,
          score: market.warmedUp ? 0.6 : 0.2,
          detail: "Generic market readiness",
        };
      }
      const res = evaluator.evaluate(market);
      return {
        tag,
        labelEn: evaluator.labelEn,
        labelSi: evaluator.labelSi,
        satisfied: res.score >= 0.65,
        score: res.score,
        detail: res.detail,
      };
    }
  );

  const avgTrigger =
    triggerResults.length > 0
      ? triggerResults.reduce((sum, t) => sum + t.score, 0) / triggerResults.length
      : 0.5;

  // Penalize slightly if market has fewer ticks than bot's min_window_ticks
  const sampleReadiness = clamp01(
    market.tickCount / Math.max(30, bot.entry_conditions.min_window_ticks)
  );
  let rawScore = Math.round(avgTrigger * (0.7 + 0.3 * sampleReadiness) * 100);

  // Smart trap & parity exhaustion adjustments
  const traps = evaluateMarketTraps(market);
  if (
    traps.spikeStorm &&
    (bot.category === "ACCUMULATOR" ||
      bot.category === "RISE_FALL" ||
      bot.category === "HIGHER_LOWER")
  ) {
    rawScore = Math.max(10, rawScore - 18);
  }
  if (
    traps.chopDetected &&
    (bot.category === "RISE_FALL" || bot.category === "HIGHER_LOWER")
  ) {
    rawScore = Math.max(10, rawScore - 12);
  }
  if (bot.category === "EVEN_ODD" && traps.parityExhaustionOpposite) {
    rawScore = Math.min(99, rawScore + 10);
  }

  const riskEval = evaluateRiskGuardrail(bot, balanceUsd, riskMode);
  const finalScore = riskEval.allowed
    ? Math.min(99, rawScore + riskEval.safePriorityBonus)
    : Math.min(rawScore, 35);

  const status = !riskEval.allowed
    ? "AVOID"
    : finalScore >= 75
      ? "READY"
      : finalScore >= 52
        ? "BUILDING"
        : "AVOID";

  const suggestedSettings = deriveSuggestedSettings(
    bot,
    market,
    balanceUsd,
    riskMode
  );
  const rationales = buildFallbackRationales(
    bot,
    market,
    finalScore,
    suggestedSettings
  );

  return {
    bot,
    marketSymbol: market.symbol,
    marketName: market.name,
    marketNameSi: market.nameSi,
    rawScore,
    finalScore,
    status,
    filteredOut: !riskEval.allowed,
    filterReason: riskEval.filterReason,
    highDrawdownWarning: riskEval.highDrawdownWarning,
    triggers: triggerResults,
    suggestedSettings,
    rationaleEn: rationales.en,
    rationaleSi: rationales.si,
  };
}

/**
 * Evaluates all active bots across their eligible markets and returns a ranked
 * leaderboard (best market selected per bot), optionally filtered by category.
 */
export function buildBotLeaderboard(
  bots: readonly BotDefinition[],
  snapshots: readonly MarketSnapshot[],
  balanceUsd: number,
  riskMode: RiskMode,
  categoryFilter: "ALL" | BotCategory = "ALL"
): ScoredBotMatch[] {
  const snapshotMap = new Map(snapshots.map((s) => [s.symbol, s]));
  const results: ScoredBotMatch[] = [];

  for (const bot of bots) {
    if (bot.enabled === false) continue;
    if (categoryFilter !== "ALL" && bot.category !== categoryFilter) continue;

    let bestMatch: ScoredBotMatch | null = null;
    for (const symbol of bot.target_markets) {
      const market = snapshotMap.get(symbol);
      if (!market) continue;

      const candidate = scoreBotAgainstMarket(
        bot,
        market,
        balanceUsd,
        riskMode
      );
      if (!bestMatch || candidate.finalScore > bestMatch.finalScore) {
        bestMatch = candidate;
      }
    }

    if (bestMatch) {
      results.push(bestMatch);
    }
  }

  results.sort((a, b) => {
    if (a.filteredOut !== b.filteredOut) return a.filteredOut ? 1 : -1;
    return b.finalScore - a.finalScore;
  });

  return results;
}

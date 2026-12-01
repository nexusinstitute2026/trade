# AI Multi-Market Scanner & ProfitHub Bot Recommender — PRD (v2.0)

## 1. Project Overview
A real-time web application that connects to the **Deriv WebSocket API**, analyzes all available synthetic/financial markets simultaneously (both **Price Action** and **Last-Digit Statistics**), and uses a **Hybrid Quantitative + AI Engine** to recommend:
1. **The #1 Best Market** to trade right now.
2. **The #1 Best Matching Bot** from the ProfitHub Bot Catalog (43+ bots) for that exact market condition.
3. **Safe Parameter Suggestions** (Stake, Stop Loss, Take Profit, Prediction/Barrier) aligned with the user's account balance and risk tolerance.

---

## 2. Target Markets (Deriv Instruments)
Parallel live tick streaming and warm-up history (`200–300` ticks per symbol) across:
- **Volatility Indices (Standard & 1s):** Volatility 10, 25, 50, 75, 100 (`R_10`–`R_100`, `1HZ10V`–`1HZ100V`)
- **Jump Indices:** Jump 10 (`JD10`), Jump 25, 50, 75, 100 (critical for bots like *Key of Even V2*)
- **Step Indices:** Step Index 100–500
- **Boom & Crash Indices:** Boom 300/500/1000, Crash 300/500/1000

---

## 3. Core Functional Requirements

### 3.1 ProfitHub Bot Catalog Registry (`bots_catalog.json`)
Maintain a structured, editable database of all ProfitHub bots with metadata defining when each bot thrives and its risk level:

| Bot Category | Example ProfitHub Bots | Ideal Market Trigger | Risk / Martingale Tier |
| :--- | :--- | :--- | :--- |
| **Accumulators** | Killer V1, Killer V2 (V2.1/V2.2/V2.3), Killer V3: SYNX | Low volatility, price inside Bollinger Channel, zero recent spikes | Low (`V2.2`) to Medium (`V2.1/V2.3/V3`) |
| **Rise / Fall** | 2H (Vol 10), RiseFall Premium R1, RiseFall Premium R2 | Strong directional trend, aligned EMAs, RSI momentum, clean candle open | Low to Medium |
| **Higher / Lower** | Titan V1, No Loss Bot V1 (Vol 100), The Zeus V1 (Vol 100) | Bollinger Band extremes / reversal points (Titan) or trend bias | Medium to **Extreme** (`The Zeus V1` = 11x) |
| **Over / Under** | DigitOver C1, OverUnder T3, Dollar Rain V1/V2/V3, Zeus V2 (18.1–18.4), Silver Bullet, Nova, Smart Under Pro, Apex V2, Daily Booster, Sri Lankans | Low-digit drought (Over), high-digit drought (Under), thin tail digits (`1-2` vs `8-9` for Nova), MA filter confirmation | Medium to **High** (`OverUnder T3` = 4x) |
| **Even / Odd** | EvenOdd Hover Pro, Key of Even V1, Key of Even V2 (Jump 10), Hades (V1.1/V1.2), Sniper (1s) | Parity imbalance (`>= 60%` Even/Odd) or 4+ consecutive same-parity streaks | **Low** (`Sniper` no martingale) to Medium |
| **Matches / Differs** | LastDigit K1, CM V2 Z1 (Vol 100), Super Repetwin V3, No Loss Bot V2, Apex V1, Ghost Digit Premium, Phoenix | Coldest digit in last 30–100 ticks (Differs), digit repetition bursts (Repetwin), hot digit spikes (Matches) | Low to Medium (`Phoenix` 3-step recovery) |
| **Mixed / Adaptive** | Raptor, Lucky 7, Ultimate (half-stake recovery), Signal Bot V3 | Multi-condition confluence (digits + candles) | Low (`Ultimate`) to Medium |

Each bot entry in `bots_catalog.json` MUST store:
- `id`, `name`, `category`
- `allowed_markets` (e.g., `["JD10"]`, `["R_100"]`, `["1HZ*"]`, or `["ALL_VOLATILITY"]`)
- `entry_logic_tags` (e.g., `["BOLLINGER_INSIDE", "LOW_VOLATILITY"]` or `["COLD_DIGIT_30_TICKS"]`)
- `martingale_type` (`NONE`, `HALF_STAKE`, `STANDARD_2X`, `AGGRESSIVE_4X_PLUS`, `EXTREME_11X`)
- `min_recommended_balance_usd` (prevents suggesting dangerous recovery bots to small accounts)

---

### 3.2 Dual Quantitative Analysis Engine (Layer 1 — Runs Every Tick)

#### A. Price-Action & Volatility Metrics (For Rise/Fall, Higher/Lower, Accumulators)
- **Trend & Momentum:** EMA (9 / 21 / 50) alignment, MACD slope, ADX trend strength, Linear Regression angle.
- **Reversal & Extremes:** RSI (14), Bollinger Bands (20, 2) position (`INSIDE`, `UPPER_TOUCH`, `LOWER_TOUCH`).
- **Stability & Spike Guard:** Rolling standard deviation of tick returns, Bollinger Band Width, Spike Count (ticks exceeding 2.5 SD in last 60 ticks).

#### B. Last-Digit Statistical Metrics (For Over/Under, Even/Odd, Matches/Differs)
Calculated dynamically across rolling windows (`30`, `50`, `100` ticks) for every monitored market:
- **Digit Frequency Map (0–9):** Exact % share of each digit; automatically flags `hottest_digit` and `coldest_digit`.
- **Parity Analytics:** Even % vs. Odd %, plus current consecutive streak length (e.g., `4x EVEN in a row` for *Key of Even V2*).
- **Barrier Density:** Probability & recent hit rate for `Over 1/2/3`, `Under 7/8/9`, and tail comparison (`digits 1–2` vs `digits 8–9` for *Nova*).
- **Repeat Rate:** Frequency of consecutive identical digits (for *Super Repetwin V3*).
- **Distribution Skew / Entropy:** Measures whether recent digits show a statistically exploitable short-term skew or pure noise.

---

### 3.3 Market × Bot Matching & Risk-Filtering Engine
For every active `(Market, Bot)` pair:
1. **Market Eligibility Check:** Only evaluate bots compatible with that market (e.g., only score *Key of Even V2* on Jump 10; *CM V2 Z1* and *Zeus V2* on Volatility 100; *Sniper* and *Dollar Rain V3* on 1s Indices).
2. **Condition Fit Score (`0–100`):** Score how strongly current live metrics satisfy the bot's exact strategy trigger.
3. **Risk & Balance Guardrail (Hard Filter):**
   - Users configure **Account Balance ($)** and **Risk Mode** (`Safe / No-Martingale`, `Balanced`, `Aggressive`).
   - In **Safe Mode**, automatically exclude bots with martingale greater than `2x` and prioritize *Sniper*, *Killer V2.2*, *Ultimate*, and *Phoenix*.
   - Flag high-martingale bots (e.g., *The Zeus V1* 11x, *OverUnder T3* 4x) with an explicit **"High Drawdown Warning"** if balance cannot survive 5+ consecutive losses.

---

### 3.4 AI Reasoning & Validation Layer (Layer 2 — Every 15–30 Seconds)
- Pass structured JSON metrics of the **Top 5 `(Market + Bot)` pairs** along with user risk preferences to the LLM API (Gemini Flash / OpenAI).
- AI validates confluence, checks for traps (e.g., warning against *Killer V1* if volatility is expanding, or warning against *RiseFall R1* if RSI is overbought), and outputs:
  - **#1 Recommended Bot + Market**
  - **Confidence Score (`0–100%`)**
  - **Action Status** (`RUN_BOT`, `WAIT_FOR_TRIGGER`, or `HOLD_NO_EDGE`)
  - **Clear Rationale** (English / Sinhala toggle) explaining *why this bot beats other bots right now*.

---

## 4. Expected AI Output Schema (JSON Contract)

```json
{
  "timestamp": "2026-11-26T18:45:00Z",
  "user_risk_mode": "BALANCED",
  "top_recommendation": {
    "status": "RUN_BOT",
    "bot_id": "profithub_22",
    "bot_name": "#22 ProfitHub: Killer V1",
    "bot_category": "ACCUMULATOR",
    "market_symbol": "R_10",
    "market_name": "Volatility 10 Index",
    "confidence": 89,
    "risk_badge": "LOW_MEDIUM",
    "suggested_settings": {
      "growth_rate": "1%",
      "stake_percent_of_balance": "1%",
      "take_profit_ticks": 8,
      "stop_loss_rule": "Stop after 2 losses"
    },
    "rationale": "Price is tightly compressed inside the Bollinger Channel with zero volatility spikes in the last 90 ticks, matching Killer V1's exact entry condition."
  },
  "alternatives": [
    {
      "bot_id": "profithub_35",
      "bot_name": "#35 ProfitHub: Phoenix",
      "bot_category": "DIFFERS",
      "market_symbol": "1HZ50V",
      "market_name": "Volatility 50 (1s) Index",
      "confidence": 84,
      "target_digit": 4,
      "rationale": "Digit 4 appeared only 3.3% in the last 30 ticks; fits Phoenix's least-frequent digit Differs logic."
    },
    {
      "bot_id": "profithub_05",
      "bot_name": "#5 ProfitHub: RiseFall Premium R1",
      "bot_category": "RISE_FALL",
      "market_symbol": "R_75",
      "market_name": "Volatility 75 Index",
      "confidence": 81,
      "signal": "CALL",
      "rationale": "EMAs cleanly aligned upward with ADX rising and RSI at 58 (room to run)."
    }
  ],
  "avoid_warnings": [
    "Avoid #15 The Zeus V1 (11x martingale) — Volatility 100 currently shows choppy whipsaws."
  ]
}
```

---

## 5. User Interface & Dashboard Features
1. **Risk & Balance Control Bar (Top Sticky Bar):**
   - Account Balance input (`$`), Risk Profile selector (`Safe` / `Balanced` / `Aggressive`), and Strategy Filter (`All`, `Accumulators`, `Rise/Fall`, `Over/Under`, `Even/Odd`, `Matches/Differs`).
2. **Best Bot + Market Hero Card:**
   - Displays the #1 winning combination (e.g., *Run **#35 Phoenix** on **Volatility 50 (1s)** — Target Digit: 4*), live confidence gauge, risk badge, and Sinhala/English AI explanation.
3. **Live Bot Compatibility Leaderboard:**
   - Ranks all 43 ProfitHub bots in real time with their best matching market, match score (`0–100`), status (`READY`, `BUILDING`, `AVOID`), and martingale badge.
4. **Live Digit & Price Deep-Dive Modal:**
   - Clicking any recommended bot opens its paired market's live tick chart, 0–9 digit frequency bar chart, Even/Odd streak meter, and Bollinger/EMA overlay.
5. **Simulated Performance Tracker (Win-Rate Verifier):**
   - Paper-tests every `>= 85%` Bot Recommendation in the background against upcoming Deriv ticks and logs simulated Win Rate & Max Drawdown per bot so users know which bots actually perform best.
6. **Custom Bot Manager:**
   - Admin/User UI to add newly released ProfitHub bots or toggle favorite bots on/off.

---

## 6. Recommended Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend** | Next.js (React + TypeScript) + Tailwind CSS | Dashboard, Bot Leaderboard, Digit Bar Charts |
| **Backend** | Python (FastAPI) or Node.js (Fastify) | Deriv WebSocket stream manager + Quant & Bot Matching Engine |
| **Data & Math** | `numpy` / `pandas` (Python) or TypeScript Ring Buffers | Sub-500ms price indicators & 0–9 digit rolling stats |
| **AI Layer** | Gemini Flash API (JSON structured output) | Fast multi-bot validation & bilingual rationale |
| **Storage** | JSON / PostgreSQL (Supabase) + Redis | Bot catalog, live tick cache, simulated win-rate history |

---

## 7. Non-Functional Requirements & Guardrails
- **Latency:** Quant + Digit matching updates in `< 500ms`; AI validation summary in `< 2.5s`.
- **Statistical Honesty:** Digit markets on Deriv Synthetic Indices are driven by cryptographically secure random number generators (PRNG). The UI must clearly state that digit statistics reflect short-term empirical distributions and do not guarantee future ticks — always test recommended bots on a **Demo Account** first.
- **Graceful Fallback:** If the AI API is offline or rate-limited, the app seamlessly displays Layer 1 Quantitative Bot Rankings without interruption.

---

## 8. Phased Implementation Roadmap
- **Phase 1 (Core Engine):** Deriv WebSocket multi-market streamer + Price & Last-Digit rolling stats engine + `bots_catalog.json` (all 43 ProfitHub bots mapped).
- **Phase 2 (Matching & UI):** Market × Bot scoring matrix, Risk/Balance filter, Hero Card, and Live Bot Leaderboard.
- **Phase 3 (AI & Verification):** Gemini structured JSON validation layer, English/Sinhala rationale toggle, audio alerts, and background paper-trading win-rate tracker.
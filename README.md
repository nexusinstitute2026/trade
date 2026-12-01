# AI Multi-Market Scanner & ProfitHub Bot Recommender (v2.0)

Real-time web application connecting to the **Deriv WebSocket API** across 22 synthetic markets (Volatility, 1s Volatility, Jump, Step, Boom & Crash), running a **Dual-Layer Hybrid Quantitative + Multi-AI Engine** to recommend the #1 best market & ProfitHub bot (`bots_catalog.json`, 43+ bots) with full **English / Sinhala (සිංහල)** bilingual UI and **Firebase Firestore** paper-trade tracking.

## Architecture (GitHub Hosting Ready)

- **`shared/`** — Pure TypeScript Quant Engine (`RingBuffer`, `PriceMetrics`, `DigitMetrics`, `ScoringEngine`, `RiskFilter`, `MultiAIClient`). Runs identically on Node.js AND in the browser!
- **`backend/`** — Node.js + Fastify server (`DerivClient`, `BotsRegistry`, `PaperTrader`, `FirebaseStore`, SSE `/api/stream`).
- **`frontend/`** — Next.js + Tailwind CSS bilingual dashboard. Supports **Backend SSE Mode** AND **GitHub Pages Standalone Browser Mode** (connects directly to Deriv WebSocket + Firebase Firestore Web SDK + Multi-AI).

## Quick Start (Local Development)

1. Copy `.env.example` to `.env` (or `backend/.env`) and add your keys (optional — works immediately in Quant Fallback mode even without AI/Firebase keys).
2. Install dependencies & start both servers:
   ```bash
   npm install
   npm run dev
   ```
3. Open `http://localhost:3000`.

## GitHub Pages Hosting

1. Push this repository to GitHub (`main` branch).
2. Go to **Settings → Pages → Source: GitHub Actions**.
3. The included `.github/workflows/deploy-pages.yml` automatically builds `frontend/out` and publishes it to `https://<username>.github.io/<repo>/`.
4. Open **API & Firebase** in the top bar (or set GitHub Repo Secrets `NEXT_PUBLIC_FIREBASE_*`) to connect Firebase Firestore and your preferred Multi-AI providers (`Gemini`, `OpenAI`, `OpenRouter`, `Groq`, `Anthropic`).

## Testing

```bash
npm test
```

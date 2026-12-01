import type { MarketMeta } from "./types";

export const MARKETS: MarketMeta[] = [
  // Standard Volatility Indices
  {
    symbol: "R_10",
    name: "Volatility 10 Index",
    nameSi: "වොලටිලිටි 10 දර්ශකය",
    group: "VOLATILITY_STANDARD",
    defaultPipSize: 3,
  },
  {
    symbol: "R_25",
    name: "Volatility 25 Index",
    nameSi: "වොලටිලිටි 25 දර්ශකය",
    group: "VOLATILITY_STANDARD",
    defaultPipSize: 3,
  },
  {
    symbol: "R_50",
    name: "Volatility 50 Index",
    nameSi: "වොලටිලිටි 50 දර්ශකය",
    group: "VOLATILITY_STANDARD",
    defaultPipSize: 4,
  },
  {
    symbol: "R_75",
    name: "Volatility 75 Index",
    nameSi: "වොලටිලිටි 75 දර්ශකය",
    group: "VOLATILITY_STANDARD",
    defaultPipSize: 4,
  },
  {
    symbol: "R_100",
    name: "Volatility 100 Index",
    nameSi: "වොලටිලිටි 100 දර්ශකය",
    group: "VOLATILITY_STANDARD",
    defaultPipSize: 2,
  },

  // 1-Second Volatility Indices
  {
    symbol: "1HZ10V",
    name: "Volatility 10 (1s) Index",
    nameSi: "වොලටිලිටි 10 (1s) දර්ශකය",
    group: "VOLATILITY_1S",
    defaultPipSize: 2,
  },
  {
    symbol: "1HZ15V",
    name: "Volatility 15 (1s) Index",
    nameSi: "වොලටිලිටි 15 (1s) දර්ශකය",
    group: "VOLATILITY_1S",
    defaultPipSize: 2,
  },
  {
    symbol: "1HZ25V",
    name: "Volatility 25 (1s) Index",
    nameSi: "වොලටිලිටි 25 (1s) දර්ශකය",
    group: "VOLATILITY_1S",
    defaultPipSize: 2,
  },
  {
    symbol: "1HZ30V",
    name: "Volatility 30 (1s) Index",
    nameSi: "වොලටිලිටි 30 (1s) දර්ශකය",
    group: "VOLATILITY_1S",
    defaultPipSize: 2,
  },
  {
    symbol: "1HZ50V",
    name: "Volatility 50 (1s) Index",
    nameSi: "වොලටිලිටි 50 (1s) දර්ශකය",
    group: "VOLATILITY_1S",
    defaultPipSize: 2,
  },
  {
    symbol: "1HZ75V",
    name: "Volatility 75 (1s) Index",
    nameSi: "වොලටිලිටි 75 (1s) දර්ශකය",
    group: "VOLATILITY_1S",
    defaultPipSize: 2,
  },
  {
    symbol: "1HZ100V",
    name: "Volatility 100 (1s) Index",
    nameSi: "වොලටිලිටි 100 (1s) දර්ශකය",
    group: "VOLATILITY_1S",
    defaultPipSize: 2,
  },

  // Jump Indices
  {
    symbol: "JD10",
    name: "Jump 10 Index",
    nameSi: "ජම්ප් 10 දර්ශකය",
    group: "JUMP",
    defaultPipSize: 2,
  },
  {
    symbol: "JD25",
    name: "Jump 25 Index",
    nameSi: "ජම්ප් 25 දර්ශකය",
    group: "JUMP",
    defaultPipSize: 2,
  },
  {
    symbol: "JD50",
    name: "Jump 50 Index",
    nameSi: "ජම්ප් 50 දර්ශකය",
    group: "JUMP",
    defaultPipSize: 2,
  },
  {
    symbol: "JD75",
    name: "Jump 75 Index",
    nameSi: "ජම්ප් 75 දර්ශකය",
    group: "JUMP",
    defaultPipSize: 2,
  },
  {
    symbol: "JD100",
    name: "Jump 100 Index",
    nameSi: "ජම්ප් 100 දර්ශකය",
    group: "JUMP",
    defaultPipSize: 2,
  },

  // Step Index
  {
    symbol: "stpRNG",
    name: "Step Index",
    nameSi: "ස්ටෙප් දර්ශකය",
    group: "STEP",
    defaultPipSize: 1,
  },

  // Boom & Crash Indices
  {
    symbol: "BOOM300N",
    name: "Boom 300 Index",
    nameSi: "බූම් 300 දර්ශකය",
    group: "BOOM_CRASH",
    defaultPipSize: 3,
  },
  {
    symbol: "BOOM500",
    name: "Boom 500 Index",
    nameSi: "බූම් 500 දර්ශකය",
    group: "BOOM_CRASH",
    defaultPipSize: 4,
  },
  {
    symbol: "BOOM1000",
    name: "Boom 1000 Index",
    nameSi: "බූම් 1000 දර්ශකය",
    group: "BOOM_CRASH",
    defaultPipSize: 4,
  },
  {
    symbol: "CRASH300N",
    name: "Crash 300 Index",
    nameSi: "ක්‍රෑෂ් 300 දර්ශකය",
    group: "BOOM_CRASH",
    defaultPipSize: 3,
  },
  {
    symbol: "CRASH500",
    name: "Crash 500 Index",
    nameSi: "ක්‍රෑෂ් 500 දර්ශකය",
    group: "BOOM_CRASH",
    defaultPipSize: 4,
  },
  {
    symbol: "CRASH1000",
    name: "Crash 1000 Index",
    nameSi: "ක්‍රෑෂ් 1000 දර්ශකය",
    group: "BOOM_CRASH",
    defaultPipSize: 4,
  },
];

export const MARKET_MAP: Record<string, MarketMeta> = Object.fromEntries(
  MARKETS.map((m) => [m.symbol, m])
);

/**
 * Extracts the exact last digit using the instrument's pipSize so trailing
 * zeroes (e.g., 6543.210 with pipSize=3) are preserved accurately.
 */
export function extractLastDigit(quote: number, pipSize: number): number {
  const fixed = quote.toFixed(Math.max(0, pipSize));
  const char = fixed.charAt(fixed.length - 1);
  const digit = Number.parseInt(char, 10);
  return Number.isFinite(digit) ? digit : 0;
}

import { computeDigitMetrics, extractLastDigit, type TickPoint } from "@profithub/shared";

function makeTicks(digits: number[]): TickPoint[] {
  return digits.map((d, idx) => ({
    symbol: "R_100",
    quote: 1000 + idx * 0.1 + d * 0.01,
    epoch: 1700000000 + idx,
    pipSize: 2,
    lastDigit: d,
  }));
}

describe("DigitMetrics", () => {
  test("extractLastDigit preserves trailing zeros using pipSize", () => {
    expect(extractLastDigit(6543.21, 3)).toBe(0);
    expect(extractLastDigit(1234.56, 2)).toBe(6);
    expect(extractLastDigit(999.9, 1)).toBe(9);
  });

  test("calculates coldest digit, parity imbalance, and streak accurately", () => {
    // 30 ticks: mostly digit 2 (even), digit 9 absent (0%)
    const digits = [
      ...Array(10).fill(2),
      ...Array(10).fill(4),
      ...Array(5).fill(6),
      ...Array(5).fill(8),
    ];
    const state = computeDigitMetrics("R_100", makeTicks(digits));

    expect(state.windows.w30.freq[9]).toBe(0);
    expect(state.windows.w30.evenPct).toBe(1);
    expect(state.windows.w30.oddPct).toBe(0);
    expect(state.consecutiveParityStreak).toEqual({ parity: "EVEN", length: 30 });
    expect(state.consecutiveDigitStreak).toEqual({ digit: 8, length: 5 });
  });
});

import fs from "node:fs";
import path from "node:path";
import { MARKETS, type MacroSRContext } from "@profithub/shared";
import {
  fetchHistoricalCandles,
  uploadFileToDrive,
} from "../services/marketDataDriveSync";

async function main() {
  const outDir = path.resolve(process.cwd(), "historical_cache");
  fs.mkdirSync(outDir, { recursive: true });

  // Fetch daily candles (~5 years = ~1,825 candles) + hourly candles (last 2,000h)
  const targetSymbols = MARKETS.slice(0, 6).map((m) => m.symbol);
  const macroSummary: Record<string, MacroSRContext> = {};

  for (const symbol of targetSymbols) {
    console.log(`[SyncDrive] Fetching ~5y daily candles for ${symbol}...`);
    try {
      const dailyCandles = await fetchHistoricalCandles(symbol, 86400, 1825);
      const hourlyCandles = await fetchHistoricalCandles(symbol, 3600, 2000);

      if (dailyCandles.length > 0) {
        const highs = dailyCandles.map((c) => c.high);
        const lows = dailyCandles.map((c) => c.low);
        macroSummary[symbol] = {
          supportLevel: Math.min(...lows),
          resistanceLevel: Math.max(...highs),
        };
      }

      const filePath = path.join(outDir, `${symbol}_5y_candles.json`);
      fs.writeFileSync(
        filePath,
        JSON.stringify({
          symbol,
          syncedAt: new Date().toISOString(),
          dailyCount: dailyCandles.length,
          hourlyCount: hourlyCandles.length,
          macroSR: macroSummary[symbol] ?? null,
          dailyCandles,
          hourlyCandles,
        }),
        "utf8"
      );

      uploadFileToDrive(filePath);
    } catch (err) {
      console.warn(`[SyncDrive] Skipped ${symbol}:`, err);
    }
  }

  const summaryPath = path.join(outDir, "macro_sr_summary.json");
  fs.writeFileSync(summaryPath, JSON.stringify(macroSummary, null, 2), "utf8");
  uploadFileToDrive(summaryPath);
  console.log("[SyncDrive] Done!");
}

void main();

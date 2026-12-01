import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import WebSocket from "ws";

interface Candle {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

const GDRIVE_FOLDER_ID = "1-K-gpknNPk15S33bFqI3V6xzPA0fylmG";
const DERIV_APP_ID = "1089";
const WS_URL = `wss://ws.derivws.com/websockets/v3?app_id=${DERIV_APP_ID}`;

/**
 * Fetch historical candles (e.g., 1-hour or 1-day) across date ranges from Deriv.
 * Deriv `ticks_history` supports style="candles" and granularity (60=1m, 300=5m, 3600=1h, 86400=1d).
 */
export async function fetchHistoricalCandles(
  symbol: string,
  granularity: number, // in seconds (e.g. 3600 = 1 hour, 86400 = 1 day)
  count: number,
  endTime: "latest" | number = "latest"
): Promise<Candle[]> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`Timeout fetching candles for ${symbol}`));
    }, 20_000);

    ws.on("open", () => {
      ws.send(
        JSON.stringify({
          ticks_history: symbol,
          adjust_start_time: 1,
          count,
          end: endTime,
          style: "candles",
          granularity,
        })
      );
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.error) {
          clearTimeout(timer);
          ws.close();
          reject(new Error(msg.error.message || "Deriv API error"));
          return;
        }

        if (msg.candles) {
          clearTimeout(timer);
          ws.close();
          resolve(msg.candles as Candle[]);
        }
      } catch (err) {
        clearTimeout(timer);
        ws.close();
        reject(err);
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * Sync local historical JSON to Google Drive folder using the authenticated gdrive CLI.
 */
export function uploadFileToDrive(localPath: string, parentFolderId = GDRIVE_FOLDER_ID): boolean {
  try {
    const fileName = path.basename(localPath);
    console.log(`[DriveSync] Uploading ${fileName} to Google Drive...`);
    execSync(`gdrive mutate upload "${localPath}" --parent-id ${parentFolderId}`, {
      stdio: "inherit",
    });
    return true;
  } catch (err) {
    console.error("[DriveSync] Upload failed:", err);
    return false;
  }
}

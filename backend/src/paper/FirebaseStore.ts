import fs from "node:fs";
import path from "node:path";
import admin from "firebase-admin";
import type { PaperTrade } from "@profithub/shared";

export class FirebaseStore {
  private firestore: admin.firestore.Firestore | null = null;
  private storageMode: "firebase" | "local_json" = "local_json";
  private readonly fallbackFilePath: string;
  private readonly collectionName = "paper_trades";
  private snapshotSaveTimer: NodeJS.Timeout | null = null;
  private pendingSnapshot: PaperTrade[] | null = null;
  private writeInProgress = false;

  constructor() {
    this.fallbackFilePath = path.resolve(process.cwd(), "paper_trades.json");
    this.initFirebase();
  }

  private initFirebase(): void {
    try {
      if (admin.apps.length > 0) {
        this.firestore = admin.firestore();
        this.storageMode = "firebase";
        return;
      }

      const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
      const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();

      if (rawJson) {
        const serviceAccount = JSON.parse(rawJson) as admin.ServiceAccount;
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
        });
        this.firestore = admin.firestore();
        this.storageMode = "firebase";
        console.log("[FirebaseStore] Initialized Firestore via FIREBASE_SERVICE_ACCOUNT_JSON");
      } else if (credPath && fs.existsSync(credPath)) {
        const serviceAccount = JSON.parse(
          fs.readFileSync(credPath, "utf8")
        ) as admin.ServiceAccount;
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
        });
        this.firestore = admin.firestore();
        this.storageMode = "firebase";
        console.log("[FirebaseStore] Initialized Firestore via GOOGLE_APPLICATION_CREDENTIALS");
      } else {
        console.log(
          "[FirebaseStore] Firebase credentials not set — using local paper_trades.json fallback"
        );
      }
    } catch (err) {
      console.warn(
        "[FirebaseStore] Failed to initialize Firebase Admin, falling back to local JSON:",
        err
      );
      this.firestore = null;
      this.storageMode = "local_json";
    }
  }

  getStorageMode(): "firebase" | "local_json" {
    return this.storageMode;
  }

  async loadTrades(limit = 300): Promise<PaperTrade[]> {
    if (this.firestore) {
      try {
        const snap = await this.firestore
          .collection(this.collectionName)
          .orderBy("created_at", "desc")
          .limit(limit)
          .get();
        return snap.docs.map((d) => d.data() as PaperTrade).reverse();
      } catch (err) {
        console.warn("[FirebaseStore] Firestore read failed:", err);
      }
    }

    try {
      if (fs.existsSync(this.fallbackFilePath)) {
        const raw = fs.readFileSync(this.fallbackFilePath, "utf8");
        const parsed = JSON.parse(raw) as PaperTrade[];
        return Array.isArray(parsed) ? parsed.slice(-limit) : [];
      }
    } catch {
      // ignore corrupted fallback file
    }
    return [];
  }

  async saveTrade(trade: PaperTrade): Promise<void> {
    if (this.firestore) {
      try {
        await this.firestore
          .collection(this.collectionName)
          .doc(trade.id)
          .set(trade, { merge: true });
        return;
      } catch (err) {
        console.warn("[FirebaseStore] Firestore write failed:", err);
      }
    }
  }

  saveLocalSnapshot(trades: readonly PaperTrade[]): void {
    if (this.storageMode === "firebase") return;
    this.pendingSnapshot = trades.slice(-500);
    if (this.snapshotSaveTimer) return;
    this.snapshotSaveTimer = setTimeout(() => {
      this.snapshotSaveTimer = null;
      void this.flushPendingSnapshot();
    }, 2000);
  }

  private async flushPendingSnapshot(): Promise<void> {
    if (this.writeInProgress || !this.pendingSnapshot) return;
    const payload = this.pendingSnapshot;
    this.pendingSnapshot = null;
    this.writeInProgress = true;
    try {
      await fs.promises.writeFile(
        this.fallbackFilePath,
        JSON.stringify(payload, null, 2),
        "utf8"
      );
    } catch (err) {
      console.warn("[FirebaseStore] Local JSON save failed:", err);
    } finally {
      this.writeInProgress = false;
      if (this.pendingSnapshot) {
        void this.flushPendingSnapshot();
      }
    }
  }
}

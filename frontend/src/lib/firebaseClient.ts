import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  collection,
  doc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  setDoc,
  type Firestore,
} from "firebase/firestore";
import type { PaperTrade } from "@profithub/shared";

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

let cachedApp: FirebaseApp | null = null;
let cachedDb: Firestore | null = null;
let cachedKey = "";

export function getEnvFirebaseConfig(): FirebaseWebConfig | null {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "";
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || "";
  const appId = process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || "";
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || "";
  if (!apiKey || !projectId || !appId) return null;
  return {
    apiKey,
    authDomain: authDomain || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim(),
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim(),
    appId,
  };
}

export function initBrowserFirestore(
  config: FirebaseWebConfig | null
): Firestore | null {
  if (!config || !config.apiKey || !config.projectId || !config.appId) {
    return null;
  }
  const key = `${config.projectId}:${config.appId}`;
  if (cachedDb && cachedKey === key) return cachedDb;

  try {
    const existing = getApps().find((a) => a.name === key);
    cachedApp = existing ?? initializeApp(config, key);
    cachedDb = getFirestore(cachedApp);
    cachedKey = key;
    return cachedDb;
  } catch {
    return null;
  }
}

export async function loadTradesFromBrowserFirestore(
  db: Firestore
): Promise<PaperTrade[]> {
  try {
    const q = query(
      collection(db, "paper_trades"),
      orderBy("created_at", "desc"),
      limit(250)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as PaperTrade).reverse();
  } catch {
    return [];
  }
}

export async function saveTradeToBrowserFirestore(
  db: Firestore,
  trade: PaperTrade
): Promise<void> {
  try {
    await setDoc(doc(db, "paper_trades", trade.id), trade, { merge: true });
  } catch {
    // Ignore transient Firestore permission/offline errors
  }
}

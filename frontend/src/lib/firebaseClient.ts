import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getDatabase, type Database } from "firebase/database";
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
  databaseURL?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

let cachedApp: FirebaseApp | null = null;
let cachedAppKey = "";
let cachedDb: Firestore | null = null;
let cachedDbKey = "";
let cachedRtdb: Database | null = null;
let cachedRtdbKey = "";

export function getEnvFirebaseConfig(): FirebaseWebConfig | null {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "";
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || "";
  const appId = process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || "";
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || "";
  const databaseURL =
    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim() || "";
  if (!apiKey || !projectId || !appId) return null;
  return {
    apiKey,
    authDomain: authDomain || `${projectId}.firebaseapp.com`,
    databaseURL:
      databaseURL || `https://${projectId}-default-rtdb.firebaseio.com`,
    projectId,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim(),
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim(),
    appId,
  };
}

export function initBrowserFirebaseApp(
  config: FirebaseWebConfig | null
): FirebaseApp | null {
  if (!config || !config.apiKey || !config.projectId || !config.appId) {
    return null;
  }
  const databaseURL =
    config.databaseURL?.trim() ||
    `https://${config.projectId}-default-rtdb.firebaseio.com`;
  const key = `${config.projectId}:${config.appId}:${databaseURL}`;
  if (cachedApp && cachedAppKey === key) return cachedApp;

  try {
    const existing = getApps().find((a) => a.name === key);
    cachedApp = existing ?? initializeApp({ ...config, databaseURL }, key);
    cachedAppKey = key;
    return cachedApp;
  } catch {
    return null;
  }
}

export function initBrowserRtdb(
  config?: FirebaseWebConfig | null
): Database | null {
  const resolved = config === undefined ? getEnvFirebaseConfig() : (config ?? getEnvFirebaseConfig());
  if (!resolved || !resolved.apiKey || !resolved.projectId || !resolved.appId) {
    return null;
  }
  const databaseURL =
    resolved.databaseURL?.trim() ||
    `https://${resolved.projectId}-default-rtdb.firebaseio.com`;
  const key = `${resolved.projectId}:${resolved.appId}:${databaseURL}`;
  if (cachedRtdb && cachedRtdbKey === key) return cachedRtdb;

  const app = initBrowserFirebaseApp({ ...resolved, databaseURL });
  if (!app) return null;

  try {
    cachedRtdb = databaseURL ? getDatabase(app, databaseURL) : getDatabase(app);
    cachedRtdbKey = key;
    return cachedRtdb;
  } catch {
    return null;
  }
}

export function initBrowserFirestore(
  config: FirebaseWebConfig | null
): Firestore | null {
  if (!config || !config.apiKey || !config.projectId || !config.appId) {
    return null;
  }
  const databaseURL =
    config.databaseURL?.trim() ||
    `https://${config.projectId}-default-rtdb.firebaseio.com`;
  const key = `${config.projectId}:${config.appId}:${databaseURL}`;
  if (cachedDb && cachedDbKey === key) return cachedDb;

  const app = initBrowserFirebaseApp({ ...config, databaseURL });
  if (!app) return null;

  try {
    cachedDb = getFirestore(app);
    cachedDbKey = key;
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

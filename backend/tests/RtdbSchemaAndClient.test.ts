import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { getPresetSavedRules } from "@profithub/shared";
import {
  getEnvFirebaseConfig,
  initBrowserFirebaseApp,
  initBrowserFirestore,
  initBrowserRtdb,
} from "../../frontend/src/lib/firebaseClient";

const repoRoot = path.resolve(__dirname, "../..");
dotenv.config({ path: path.join(repoRoot, ".env") });
dotenv.config({ path: path.join(repoRoot, "frontend/.env.local") });

describe("Firebase RTDB Schema, Config & Client Exports", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test(".firebaserc and firebase.json target trading-with-lk with RTDB rules and static export hosting", () => {
    const firebaserc = JSON.parse(
      fs.readFileSync(path.join(repoRoot, ".firebaserc"), "utf-8")
    ) as { projects?: { default?: string } };
    expect(firebaserc.projects?.default).toBe("trading-with-lk");

    const firebaseJson = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "firebase.json"), "utf-8")
    ) as {
      database?: { rules?: string };
      hosting?: { public?: string };
    };
    expect(firebaseJson.database?.rules).toBe("database.rules.json");
    expect(firebaseJson.hosting?.public).toBe("frontend/out");
  });

  test("database.rules.json denies root by default and validates /ou_rules schema", () => {
    const rules = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "database.rules.json"), "utf-8")
    ) as {
      rules: {
        ".read": boolean;
        ".write": boolean;
        ou_rules: {
          ".read": boolean;
          ".write": boolean;
          $ruleId: { ".validate": string };
        };
      };
    };

    expect(rules.rules[".read"]).toBe(false);
    expect(rules.rules[".write"]).toBe(false);
    expect(rules.rules.ou_rules[".read"]).toBe(true);
    expect(rules.rules.ou_rules[".write"]).toBe(true);

    const validateExpr = rules.rules.ou_rules.$ruleId[".validate"];
    for (const requiredField of [
      "id",
      "market",
      "contract",
      "contractType",
      "barrier",
      "ruleText",
      "active",
      "source",
    ]) {
      expect(validateExpr).toContain(requiredField);
    }
    expect(validateExpr).toContain("DIGITOVER");
    expect(validateExpr).toContain("DIGITUNDER");
  });

  test("all 152 preset SavedTradingRule objects satisfy /ou_rules schema constraints", () => {
    const presetRules = getPresetSavedRules();
    expect(presetRules).toHaveLength(152);

    for (const rule of presetRules) {
      expect(typeof rule.id).toBe("string");
      expect(rule.id.length).toBeGreaterThan(0);
      expect(typeof rule.market).toBe("string");
      expect(typeof rule.contract).toBe("string");
      expect(["DIGITOVER", "DIGITUNDER"]).toContain(rule.contractType);
      expect(Number.isInteger(rule.barrier)).toBe(true);
      expect(rule.barrier).toBeGreaterThanOrEqual(0);
      expect(rule.barrier).toBeLessThanOrEqual(9);
      expect(typeof rule.ruleText).toBe("string");
      expect(rule.ruleText.length).toBeGreaterThan(0);
      expect(typeof rule.active).toBe("boolean");
      expect(typeof rule.source).toBe("string");
    }
  });

  test("firebaseClient exports getEnvFirebaseConfig, initBrowserFirebaseApp, initBrowserRtdb, initBrowserFirestore", () => {
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "test-api-key";
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = "trading-with-lk";
    process.env.NEXT_PUBLIC_FIREBASE_APP_ID = "1:123456:web:abcdef";
    delete process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL;

    const cfgFallback = getEnvFirebaseConfig();
    expect(cfgFallback).not.toBeNull();
    expect(cfgFallback?.projectId).toBe("trading-with-lk");
    expect(cfgFallback?.authDomain).toBe("trading-with-lk.firebaseapp.com");
    expect(cfgFallback?.databaseURL).toBe(
      "https://trading-with-lk-default-rtdb.firebaseio.com"
    );

    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL =
      "https://trading-with-lk-default-rtdb.europe-west1.firebasedatabase.app";
    const cfgExplicit = getEnvFirebaseConfig();
    expect(cfgExplicit?.databaseURL).toBe(
      "https://trading-with-lk-default-rtdb.europe-west1.firebasedatabase.app"
    );

    const app = initBrowserFirebaseApp(cfgExplicit);
    expect(app).not.toBeNull();
    expect(app?.options.projectId).toBe("trading-with-lk");

    const rtdb = initBrowserRtdb(cfgExplicit);
    expect(rtdb).not.toBeNull();

    const fsDb = initBrowserFirestore(cfgExplicit);
    expect(fsDb).not.toBeNull();

    // Missing required env returns null safely
    delete process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
    expect(getEnvFirebaseConfig()).toBeNull();
  });

  const liveRtdbUrl = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim();
  const liveRtdbTest = liveRtdbUrl ? test : test.skip;

  liveRtdbTest(
    "LIVE RTDB read-back confirms >= 152 pre-imported rules in /ou_rules",
    async () => {
      const baseUrl = liveRtdbUrl!.replace(/\/+$/, "");
      const res = await fetch(`${baseUrl}/ou_rules.json?shallow=true`);
      expect(res.ok).toBe(true);
      const keysObj = (await res.json()) as Record<string, boolean> | null;
      const keys = keysObj ? Object.keys(keysObj) : [];
      expect(keys.length).toBeGreaterThanOrEqual(152);
    },
    15_000
  );
});

import path from "path";
import dotenv from "dotenv";
import { getPresetSavedRules, type SavedTradingRule } from "@profithub/shared";

// Load env files from repo root, backend, and frontend/.env.local
const repoRoot = path.resolve(__dirname, "../../..");
dotenv.config({ path: path.join(repoRoot, ".env") });
dotenv.config({ path: path.join(repoRoot, "backend/.env") });
dotenv.config({ path: path.join(repoRoot, "frontend/.env.local") });

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function resolveRtdbBaseUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");

  const projectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    process.env.FIREBASE_PROJECT_ID?.trim();
  if (projectId) {
    return `https://${projectId}-default-rtdb.firebaseio.com`;
  }
  throw new Error(
    "Missing NEXT_PUBLIC_FIREBASE_DATABASE_URL or NEXT_PUBLIC_FIREBASE_PROJECT_ID in .env / frontend/.env.local"
  );
}

async function main() {
  const rtdbUrl = resolveRtdbBaseUrl();
  console.log(`[RTDB Import] Target RTDB: ${rtdbUrl}`);

  const presetRules = getPresetSavedRules();
  if (presetRules.length < 152) {
    throw new Error(
      `Expected >= 152 preset CSV rules, got ${presetRules.length}`
    );
  }
  const invalid = presetRules.filter((r) => !r.valid);
  if (invalid.length > 0) {
    throw new Error(
      `Found ${invalid.length} invalid preset rule(s): ${invalid[0].parseErrors.join(", ")}`
    );
  }

  // Read existing rules to preserve any user-activated flags idempotently
  let existingMap: Record<string, Partial<SavedTradingRule>> = {};
  const existingRes = await fetch(`${rtdbUrl}/ou_rules.json`);
  if (existingRes.ok) {
    const parsed = (await existingRes.json()) as Record<
      string,
      Partial<SavedTradingRule>
    > | null;
    if (parsed && typeof parsed === "object") {
      existingMap = parsed;
    }
  } else if (existingRes.status !== 404) {
    const text = await existingRes.text().catch(() => "");
    throw new Error(
      `Failed to read existing /ou_rules: HTTP ${existingRes.status} ${text}`
    );
  }

  const patchPayload: Record<string, SavedTradingRule> = {};
  const nowIso = new Date().toISOString();
  for (const rule of presetRules) {
    const prev = existingMap[rule.id];
    patchPayload[rule.id] = stripUndefinedDeep({
      ...rule,
      active: prev?.active ?? false,
      createdAt: prev?.createdAt ?? rule.createdAt,
      updatedAt: nowIso,
    });
  }

  const patchRes = await fetch(`${rtdbUrl}/ou_rules.json`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patchPayload),
  });

  if (!patchRes.ok) {
    const errText = await patchRes.text().catch(() => "");
    throw new Error(
      `RTDB PATCH /ou_rules.json failed: HTTP ${patchRes.status} ${errText}`
    );
  }

  // Read-back verification
  const verifyRes = await fetch(`${rtdbUrl}/ou_rules.json?shallow=true`);
  if (!verifyRes.ok) {
    const errText = await verifyRes.text().catch(() => "");
    throw new Error(
      `RTDB read-back verification failed: HTTP ${verifyRes.status} ${errText}`
    );
  }
  const verifyJson = (await verifyRes.json()) as Record<string, boolean> | null;
  const totalCount = verifyJson ? Object.keys(verifyJson).length : 0;

  if (totalCount < 152) {
    throw new Error(
      `Read-back verification failed: expected >= 152 rules in /ou_rules, found ${totalCount}`
    );
  }

  console.log(
    `[RTDB Import] Success! Imported ${presetRules.length} preset rules; verified ${totalCount} rules in ${rtdbUrl}/ou_rules.`
  );
}

main().catch((err) => {
  console.error(
    "[RTDB Import] Error:",
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
});

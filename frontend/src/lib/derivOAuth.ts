export interface DerivOAuthAccount {
  accountId: string;
  accountType: "demo" | "real";
  currency: string;
  balance: number;
  isVirtual: boolean;
  /** Optional legacy per-account WS token when using oauth.deriv.com legacy redirect */
  legacyToken?: string;
}

export interface DerivOAuthSession {
  authMode: "pkce" | "legacy";
  accessToken: string;
  expiresAt?: number;
  accounts: DerivOAuthAccount[];
  selectedAccountId: string;
}

const SESSION_KEY = "profithub_deriv_oauth_session_v1";
const PKCE_VERIFIER_KEY = "profithub_deriv_pkce_verifier_v1";
const PKCE_STATE_KEY = "profithub_deriv_pkce_state_v1";
const PKCE_REDIRECT_KEY = "profithub_deriv_pkce_redirect_v1";
const PKCE_CLIENT_KEY = "profithub_deriv_pkce_client_v1";

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Base64Url(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return base64UrlEncode(new Uint8Array(digest));
}

export function getDefaultDerivRedirectUri(): string {
  if (typeof window === "undefined") {
    return "https://gksmartlms.web.app/over-under/";
  }
  const path = window.location.pathname.endsWith("/")
    ? window.location.pathname
    : `${window.location.pathname}/`;
  return `${window.location.origin}${path}`;
}

export function loadDerivOAuthSession(): DerivOAuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DerivOAuthSession;
    if (parsed.expiresAt && Date.now() >= parsed.expiresAt) {
      sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveDerivOAuthSession(session: DerivOAuthSession | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!session) {
      sessionStorage.removeItem(SESSION_KEY);
    } else {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

export function clearDerivOAuthSession(): void {
  saveDerivOAuthSession(null);
  if (typeof window !== "undefined") {
    try {
      sessionStorage.removeItem(PKCE_VERIFIER_KEY);
      sessionStorage.removeItem(PKCE_STATE_KEY);
      sessionStorage.removeItem(PKCE_REDIRECT_KEY);
      sessionStorage.removeItem(PKCE_CLIENT_KEY);
    } catch {
      // ignore
    }
  }
}

/**
 * Start Deriv OAuth 2.0 PKCE login redirect (modern auth.deriv.com flow).
 */
export async function startDerivOAuthLogin(params: {
  clientId: string;
  redirectUri?: string;
}): Promise<void> {
  const clientId = params.clientId.trim();
  if (!clientId) {
    throw new Error(
      "Set your Deriv App ID / Client ID in Settings first."
    );
  }
  const redirectUri = params.redirectUri?.trim() || getDefaultDerivRedirectUri();
  const codeVerifier = randomBase64Url(48);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const state = randomBase64Url(24);

  sessionStorage.setItem(PKCE_VERIFIER_KEY, codeVerifier);
  sessionStorage.setItem(PKCE_STATE_KEY, state);
  sessionStorage.setItem(PKCE_REDIRECT_KEY, redirectUri);
  sessionStorage.setItem(PKCE_CLIENT_KEY, clientId);

  const authUrl = new URL("https://auth.deriv.com/oauth2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "read trade");
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("state", state);

  window.location.href = authUrl.toString();
}

/**
 * Start legacy Deriv OAuth redirect (oauth.deriv.com/oauth2/authorize?app_id=...).
 */
export function startLegacyDerivOAuthLogin(appId: string): void {
  const clean = appId.trim();
  if (!clean) {
    throw new Error("Set your Deriv App ID in Settings first.");
  }
  const url = `https://oauth.deriv.com/oauth2/authorize?app_id=${encodeURIComponent(
    clean
  )}&l=EN`;
  window.location.href = url;
}

/**
 * Fetch Deriv Demo & Real accounts using an OAuth Bearer access token.
 * Note: Per Deriv API docs, OAuth Bearer tokens do NOT require Deriv-App-ID header.
 */
export async function fetchDerivOAuthAccounts(
  accessToken: string
): Promise<DerivOAuthAccount[]> {
  const res = await fetch(
    "https://api.derivws.com/trading/v1/options/accounts",
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Deriv accounts HTTP ${res.status}: ${text.slice(0, 140)}`
    );
  }
  const json = (await res.json()) as {
    data?: Array<{
      account_id?: string;
      account_type?: string;
      currency?: string;
      balance?: string | number;
    }>;
  };

  return (json.data ?? [])
    .filter((a) => Boolean(a.account_id))
    .map((a) => {
      const accountId = a.account_id!;
      const isVirtual =
        a.account_type === "demo" || accountId.startsWith("VRTC");
      return {
        accountId,
        accountType: isVirtual ? "demo" : "real",
        currency: a.currency || "USD",
        balance: Number(a.balance ?? 0),
        isVirtual,
      };
    });
}

/**
 * Request a short-lived OTP WebSocket URL for real-time trading via OAuth Bearer token.
 */
export async function createDerivOtpWsUrl(
  accessToken: string,
  accountId: string
): Promise<string> {
  const res = await fetch(
    `https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(
      accountId
    )}/otp`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Deriv OTP HTTP ${res.status}: ${text.slice(0, 140)}`);
  }
  const json = (await res.json()) as { data?: { url?: string } };
  if (!json.data?.url) {
    throw new Error("Deriv OTP response did not include a WebSocket URL.");
  }
  return json.data.url;
}

/**
 * Check the current URL for either:
 * 1) Modern PKCE callback (?code=...&state=...)
 * 2) Legacy Deriv OAuth callback (?acct1=...&token1=...&cur1=...)
 * Cleans query parameters from the URL bar once handled.
 */
export async function handleDerivOAuthCallback(): Promise<{
  session: DerivOAuthSession | null;
  error?: string;
}> {
  if (typeof window === "undefined") return { session: null };
  const params = new URLSearchParams(window.location.search);

  // 1) Legacy acct1/token1 callback
  if (params.has("token1") && params.has("acct1")) {
    const accounts: DerivOAuthAccount[] = [];
    for (let i = 1; i <= 10; i++) {
      const acct = params.get(`acct${i}`);
      const tok = params.get(`token${i}`);
      const cur = params.get(`cur${i}`) || "USD";
      if (!acct || !tok) break;
      const isVirtual = acct.startsWith("VRTC");
      accounts.push({
        accountId: acct,
        accountType: isVirtual ? "demo" : "real",
        currency: cur,
        balance: 0,
        isVirtual,
        legacyToken: tok,
      });
    }
    window.history.replaceState({}, document.title, window.location.pathname);
    if (accounts.length === 0) return { session: null };
    const preferred =
      accounts.find((a) => a.isVirtual) ?? accounts[0];
    const session: DerivOAuthSession = {
      authMode: "legacy",
      accessToken: preferred.legacyToken || "",
      accounts,
      selectedAccountId: preferred.accountId,
    };
    saveDerivOAuthSession(session);
    return { session };
  }

  // 2) Modern PKCE code callback
  const code = params.get("code");
  const state = params.get("state");
  const oauthErr = params.get("error_description") || params.get("error");

  if (oauthErr) {
    window.history.replaceState({}, document.title, window.location.pathname);
    return { session: null, error: oauthErr };
  }

  if (!code) {
    return { session: null };
  }

  const savedState = sessionStorage.getItem(PKCE_STATE_KEY);
  const verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
  const redirectUri =
    sessionStorage.getItem(PKCE_REDIRECT_KEY) || getDefaultDerivRedirectUri();
  const clientId = sessionStorage.getItem(PKCE_CLIENT_KEY) || "";

  window.history.replaceState({}, document.title, window.location.pathname);

  if (!verifier || !clientId) {
    return {
      session: null,
      error: "OAuth session expired. Please click Login with Deriv again.",
    };
  }
  if (savedState && state && savedState !== state) {
    return {
      session: null,
      error: "OAuth state mismatch. Please try logging in again.",
    };
  }

  try {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    });
    const tokenRes = await fetch("https://auth.deriv.com/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    if (!tokenRes.ok) {
      const errText = await tokenRes.text().catch(() => "");
      return {
        session: null,
        error: `Token exchange failed (HTTP ${tokenRes.status}): ${errText.slice(0, 140)}`,
      };
    }
    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!tokenJson.access_token) {
      return {
        session: null,
        error: "Deriv token response missing access_token.",
      };
    }

    const accounts = await fetchDerivOAuthAccounts(tokenJson.access_token);
    const preferred =
      accounts.find((a) => a.isVirtual) ?? accounts[0];
    if (!preferred) {
      return {
        session: null,
        error: "No Deriv options accounts found for this login.",
      };
    }

    const session: DerivOAuthSession = {
      authMode: "pkce",
      accessToken: tokenJson.access_token,
      expiresAt: tokenJson.expires_in
        ? Date.now() + tokenJson.expires_in * 1000
        : undefined,
      accounts,
      selectedAccountId: preferred.accountId,
    };
    saveDerivOAuthSession(session);
    return { session };
  } catch (err) {
    return {
      session: null,
      error: err instanceof Error ? err.message : "OAuth token exchange error",
    };
  } finally {
    sessionStorage.removeItem(PKCE_VERIFIER_KEY);
    sessionStorage.removeItem(PKCE_STATE_KEY);
    sessionStorage.removeItem(PKCE_REDIRECT_KEY);
    sessionStorage.removeItem(PKCE_CLIENT_KEY);
  }
}

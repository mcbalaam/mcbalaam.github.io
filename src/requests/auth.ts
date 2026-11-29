const SESSION_KEY = "supabase.auth.token";
const VERIFIER_KEY = `${SESSION_KEY}-code-verifier`;
const REFRESH_MARGIN_SECONDS = 60;

interface Session {
  access_token: string;
  refresh_token: string;
  expires_at: number;
}

interface AuthUser {
  id: string;
  user_metadata?: { user_name?: string; github_username?: string; avatar_url?: string; picture?: string };
}

interface AuthenticatedContext {
  user: AuthUser;
  authorization: string;
}

type SessionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export interface AuthBrowser {
  crypto: Crypto;
  fetch(url: string, init: RequestInit): Promise<Response>;
  localStorage: SessionStorage;
  sessionStorage: SessionStorage;
  location: Pick<Location, "href" | "origin" | "assign">;
  history: Pick<History, "state" | "replaceState">;
  navigator: { locks?: LockManager };
}

class AuthRequestError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) {
    super(message);
  }
}

function sessionFrom(value: unknown, expiresAt?: number): Session | null {
  if (!value || typeof value !== "object") return null;
  const { access_token, refresh_token, expires_at = expiresAt } = value as Partial<Session>;
  if (typeof access_token !== "string" || !access_token ||
      typeof refresh_token !== "string" || !refresh_token ||
      typeof expires_at !== "number" || !Number.isFinite(expires_at)) return null;
  return { access_token, refresh_token, expires_at };
}

export function createAuthClient(url: string, apiKey: string, browser: AuthBrowser = globalThis) {
  const baseUrl = `${url.replace(/\/+$/, "")}/auth/v1`;
  let callback: Promise<boolean> | undefined;
  let mutationQueue = Promise.resolve();

  function readSession() {
    const stored = browser.localStorage.getItem(SESSION_KEY);
    try {
      return stored ? sessionFrom(JSON.parse(stored)) : null;
    } catch {
      return null;
    }
  }

  function saveSession(session: Session) {
    browser.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  function mutateSession<T>(task: () => Promise<T>): Promise<T> {
    // Tabs must re-read storage under the lock before using a rotating refresh token.
    if (browser.navigator.locks) return browser.navigator.locks.request(SESSION_KEY, task);
    const next = mutationQueue.then(task);
    mutationQueue = next.then(() => {}, () => {});
    return next;
  }

  async function request(path: string, body?: object, accessToken?: string, method = body ? "POST" : "GET") {
    const headers = new Headers({ apikey: apiKey, "X-Supabase-Api-Version": "2024-01-01" });
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
    if (body) headers.set("Content-Type", "application/json");
    const response = await browser.fetch(`${baseUrl}${path}`, {
      method, headers, body: body && JSON.stringify(body),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new AuthRequestError(response.status, error?.code ?? error?.error_code,
        error?.msg ?? error?.message ?? error?.error_description ?? `Supabase Auth: HTTP ${response.status}`);
    }
    return response;
  }

  async function exchange(grant: "pkce" | "refresh_token", body: object) {
    const response = await request(`/token?grant_type=${grant}`, body);
    const value = await response.json();
    const expiresAt = typeof value?.expires_in === "number"
      ? Math.floor(Date.now() / 1000) + value.expires_in
      : undefined;
    const session = sessionFrom(value, expiresAt);
    if (!session) throw new Error("Supabase Auth returned an invalid session");
    return session;
  }

  async function signInWithGitHub() {
    if (!url || !apiKey) throw new Error("Supabase Auth is not configured");
    const bytes = browser.crypto.getRandomValues(new Uint8Array(32));
    const verifier = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    const digest = await browser.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    browser.sessionStorage.setItem(VERIFIER_KEY, verifier);
    const authorize = new URL(`${baseUrl}/authorize`);
    authorize.search = new URLSearchParams({
      provider: "github",
      redirect_to: browser.location.origin,
      scopes: "user:email,read:user",
      access_type: "offline",
      prompt: "consent",
      code_challenge: challenge,
      code_challenge_method: "s256",
    }).toString();
    browser.location.assign(authorize.href);
  }

  function completeGitHubSignIn(): Promise<boolean> {
    if (callback) return callback;
    const current = new URL(browser.location.href);
    const query = current.searchParams;
    const fragment = new URLSearchParams(current.hash.slice(1));
    const code = query.get("code");
    const error = query.get("error") ?? fragment.get("error");
    if (!code && !error) {
      callback = Promise.resolve(false);
      return callback;
    }

    const verifier = browser.sessionStorage.getItem(VERIFIER_KEY);
    const description = query.get("error_description") ?? fragment.get("error_description") ?? error;
    callback = mutateSession(async () => {
      browser.sessionStorage.removeItem(VERIFIER_KEY);
      query.delete("code");
      for (const param of ["error", "error_code", "error_description"]) query.delete(param);
      if (fragment.has("error")) current.hash = "";
      browser.history.replaceState(browser.history.state, "", current.href);
      if (error) throw new Error(description ?? "GitHub sign-in failed");
      if (!verifier) throw new Error("GitHub sign-in must finish in the tab where it started. Please try again.");
      saveSession(await exchange("pkce", { auth_code: code, code_verifier: verifier }));
      return true;
    });
    return callback;
  }

  function needsRefresh(session: Session) {
    return session.expires_at <= Date.now() / 1000 + REFRESH_MARGIN_SECONDS;
  }

  async function refreshSession(): Promise<Session | null> {
    const session = readSession();
    if (!session || !needsRefresh(session)) return session;
    let next: Session;
    try {
      next = await exchange("refresh_token", { refresh_token: session.refresh_token });
    } catch (error) {
      const current = readSession();
      if (current?.refresh_token !== session.refresh_token) return current;
      if (!(error instanceof AuthRequestError) || ![400, 401, 403].includes(error.status)) throw error;
      browser.localStorage.removeItem(SESSION_KEY);
      return null;
    }
    const current = readSession();
    if (current?.refresh_token !== session.refresh_token) return current;
    saveSession(next);
    return next;
  }

  async function loadContext(): Promise<AuthenticatedContext | null> {
    // The account UI reports callback errors. Other callers can keep using an existing session.
    await completeGitHubSignIn().catch(() => false);
    let session = readSession();
    if (session && needsRefresh(session)) session = await mutateSession(refreshSession);
    if (!session) return null;

    try {
      const response = await request("/user", undefined, session.access_token);
      const user: AuthUser = await response.json();
      if (typeof user?.id !== "string") throw new Error("Supabase Auth returned an invalid user");
      if (readSession()?.refresh_token !== session.refresh_token) return null;
      return { user, authorization: `Bearer ${session.access_token}` };
    } catch (error) {
      if (!(error instanceof AuthRequestError) ||
          (error.status !== 401 && error.code !== "session_not_found" && error.code !== "user_not_found")) throw error;
      const { refresh_token } = session;
      await mutateSession(async () => {
        if (readSession()?.refresh_token === refresh_token) browser.localStorage.removeItem(SESSION_KEY);
      });
      return null;
    }
  }

  let loading: Promise<AuthenticatedContext | null> | undefined;
  function getAuthenticatedContext() {
    return loading ??= loadContext().finally(() => { loading = undefined; });
  }

  async function signOut() {
    await completeGitHubSignIn().catch(() => false);
    await mutateSession(async () => {
      const session = await refreshSession();
      if (session) {
        try {
          await request("/logout?scope=global", undefined, session.access_token, "POST");
        } catch (error) {
          if (!(error instanceof AuthRequestError) || ![401, 403, 404].includes(error.status)) throw error;
        }
        if (readSession()?.refresh_token !== session.refresh_token) return;
      }
      browser.localStorage.removeItem(SESSION_KEY);
      browser.sessionStorage.removeItem(VERIFIER_KEY);
    });
  }

  return { signInWithGitHub, completeGitHubSignIn, getAuthenticatedContext, signOut };
}

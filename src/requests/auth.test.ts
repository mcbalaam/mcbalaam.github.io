import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { createAuthClient, type AuthBrowser } from "./auth";

const SUPABASE_URL = "https://project.supabase.co";
const APP_URL = "https://example.com";
const SESSION_KEY = "supabase.auth.token";
const VERIFIER_KEY = `${SESSION_KEY}-code-verifier`;

const user = { id: "owner-id", user_metadata: { user_name: "owner" } };
const oldSession = { access_token: "old-access", refresh_token: "old-refresh", expires_at: 1 };
const newSession = {
  access_token: "new-access", refresh_token: "new-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600,
};

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

function tab(fetch: AuthBrowser["fetch"], localStorage = storage(), locks?: LockManager) {
  const location = {
    href: `${APP_URL}/`,
    origin: APP_URL,
    assign(url: string | URL) { this.href = String(url); },
  };
  return {
    crypto, fetch, localStorage, location, navigator: { locks }, sessionStorage: storage(),
    history: { state: null, replaceState(_state: unknown, _unused: string, url?: string | URL | null) { location.href = String(url); } },
  };
}

test("anonymous first load sends no requests to Auth", async () => {
  const browser = tab(async () => { throw new Error("Unexpected network request"); });
  const client = createAuthClient(SUPABASE_URL, "public-key", browser);
  expect(await client.completeGitHubSignIn()).toBe(false);
  expect(await client.getAuthenticatedContext()).toBeNull();
  await client.signOut();
});

test("GitHub redirect uses S256 and exchanges the callback once before reading the user", async () => {
  const requests: string[] = [];
  let verifier: string | null = null;
  const browser = tab(async (input, init) => {
    const url = new URL(String(input));
    requests.push(`${init?.method} ${url.pathname}${url.search}`);
    const headers = new Headers(init?.headers);
    expect(headers.get("apikey")).toBe("public-key");
    if (url.pathname.endsWith("/token")) {
      expect(JSON.parse(String(init?.body))).toEqual({ auth_code: "from-github", code_verifier: verifier });
      return Response.json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600 });
    }
    expect(headers.get("authorization")).toBe("Bearer new-access");
    return Response.json(user);
  });
  await createAuthClient(SUPABASE_URL, "public-key", browser).signInWithGitHub();
  const authorize = new URL(browser.location.href);
  verifier = browser.sessionStorage.getItem(VERIFIER_KEY);
  expect(verifier).toMatch(/^[a-f0-9]{64}$/);
  expect(authorize.origin + authorize.pathname).toBe(`${SUPABASE_URL}/auth/v1/authorize`);
  expect(authorize.searchParams.get("provider")).toBe("github");
  expect(authorize.searchParams.get("redirect_to")).toBe(APP_URL);
  expect(authorize.searchParams.get("code_challenge_method")).toBe("s256");
  expect(authorize.searchParams.get("code_challenge")).toBe(createHash("sha256").update(verifier!).digest("base64url"));

  browser.location.href = `${APP_URL}/?code=from-github&view=guestbook#signs`;
  const client = createAuthClient(SUPABASE_URL, "public-key", browser);
  const [signedIn, context, parallel] = await Promise.all([
    client.completeGitHubSignIn(), client.getAuthenticatedContext(), client.getAuthenticatedContext(),
  ]);
  expect(signedIn).toBe(true);
  expect(context).toEqual({ user, authorization: "Bearer new-access" });
  expect(parallel).toEqual(context);
  expect(requests).toEqual(["POST /auth/v1/token?grant_type=pkce", "GET /auth/v1/user"]);
  expect(browser.location.href).toBe(`${APP_URL}/?view=guestbook#signs`);
  expect(browser.sessionStorage.getItem(VERIFIER_KEY)).toBeNull();
  expect(JSON.parse(browser.localStorage.getItem(SESSION_KEY)!).expires_at).toBeGreaterThan(Date.now() / 1000);
});

test("callback without its tab verifier is rejected without exchanging the code", async () => {
  const browser = tab(async () => { throw new Error("Unexpected network request"); });
  browser.location.href = `${APP_URL}/?code=unbound`;
  const client = createAuthClient(SUPABASE_URL, "public-key", browser);
  await expect(client.completeGitHubSignIn()).rejects.toThrow("where it started");
  expect(browser.location.href).toBe(`${APP_URL}/`);
  expect(await client.getAuthenticatedContext()).toBeNull();
});

test("tabs restore an SDK session and only one refresh sends its rotating token", async () => {
  const shared = storage();
  shared.setItem(SESSION_KEY, JSON.stringify({ ...oldSession, user: { id: "unverified-local-user" } }));
  let queue = Promise.resolve();
  const locks = {
    request<T>(_name: string, task: () => Promise<T>) {
      const next = queue.then(task);
      queue = next.then(() => {}, () => {});
      return next;
    },
  } as LockManager;
  const refreshTokens: string[] = [];
  const fetch: AuthBrowser["fetch"] = async (input, init) => {
    if (String(input).endsWith("?grant_type=refresh_token")) {
      refreshTokens.push(JSON.parse(String(init?.body)).refresh_token);
      return Response.json(newSession);
    }
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer new-access");
    return Response.json(user);
  };
  const tabs = [tab(fetch, shared, locks), tab(fetch, shared, locks)];
  const contexts = await Promise.all(tabs.map(browser => createAuthClient(SUPABASE_URL, "public-key", browser).getAuthenticatedContext()));
  expect(refreshTokens).toEqual(["old-refresh"]);
  expect(contexts).toEqual(tabs.map(() => ({ user, authorization: "Bearer new-access" })));
  expect(JSON.parse(shared.getItem(SESSION_KEY)!)).toEqual(newSession);
});

test("a temporary refresh failure preserves the session; a rejected refresh clears it", async () => {
  const offline = tab(async () => Response.json({ message: "unavailable" }, { status: 503 }));
  offline.localStorage.setItem(SESSION_KEY, JSON.stringify(oldSession));
  const client = createAuthClient(SUPABASE_URL, "public-key", offline);
  await expect(client.getAuthenticatedContext()).rejects.toThrow("unavailable");
  expect(JSON.parse(offline.localStorage.getItem(SESSION_KEY)!)).toEqual(oldSession);

  offline.fetch = async () => Response.json({ code: "refresh_token_not_found" }, { status: 400 });
  expect(await client.getAuthenticatedContext()).toBeNull();
  expect(offline.localStorage.getItem(SESSION_KEY)).toBeNull();
});

test("logout revokes the current session globally and then clears local credentials", async () => {
  const browser = tab(async (input, init) => {
    expect(String(input)).toBe(`${SUPABASE_URL}/auth/v1/logout?scope=global`);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer new-access");
    return new Response(null, { status: 204 });
  });
  browser.localStorage.setItem(SESSION_KEY, JSON.stringify(newSession));
  const client = createAuthClient(SUPABASE_URL, "public-key", browser);
  await client.signOut();
  expect(await client.getAuthenticatedContext()).toBeNull();
  expect(browser.localStorage.getItem(SESSION_KEY)).toBeNull();
});

test("a rejected user session stops providing a bearer to database requests", async () => {
  const browser = tab(async (url, init) => {
    expect(url).toBe(`${SUPABASE_URL}/auth/v1/user`);
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer new-access");
    return Response.json({ code: "session_not_found" }, { status: 403 });
  });
  browser.localStorage.setItem(SESSION_KEY, JSON.stringify(newSession));
  const client = createAuthClient(SUPABASE_URL, "public-key", browser);
  expect(await client.getAuthenticatedContext()).toBeNull();
  expect(browser.localStorage.getItem(SESSION_KEY)).toBeNull();
});

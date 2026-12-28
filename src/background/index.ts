import { DEFAULT_PERMISSIONS, isNativeResponse, NATIVE_HOST, type BrowserPageContext, type ExtensionState, type NativeResponse, type PermissionName } from "../shared/protocol";
import { API_BASE_URL } from "../shared/config";

const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
let port: chrome.runtime.Port | undefined;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let manuallyDisconnected = false;

async function getState(): Promise<ExtensionState> {
  const saved = await chrome.storage.local.get(["paired", "accountEmail", "lastConnectedAt", "nativeError", "authorizedOrigins", "permissions"]);
  return {
    nativeConnected: Boolean(port),
    nativeError: typeof saved.nativeError === "string" ? saved.nativeError : undefined,
    paired: saved.paired === true,
    accountEmail: typeof saved.accountEmail === "string" ? saved.accountEmail : undefined,
    lastConnectedAt: typeof saved.lastConnectedAt === "number" ? saved.lastConnectedAt : undefined,
    authorizedOrigins: Array.isArray(saved.authorizedOrigins) ? saved.authorizedOrigins.filter((item): item is string => typeof item === "string") : [],
    permissions: { ...DEFAULT_PERMISSIONS, ...(saved.permissions && typeof saved.permissions === "object" ? saved.permissions : {}) },
  };
}

function failPending(message: string) {
  for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error(message)); }
  pending.clear();
}

function connectNative() {
  if (port) return;
  try {
    const current = chrome.runtime.connectNative(NATIVE_HOST);
    port = current;
    void chrome.storage.local.remove("nativeError");
    current.onMessage.addListener((raw: unknown) => {
      if (!isNativeResponse(raw)) return;
      const response = raw as NativeResponse;
      if (!response.id) return;
      const request = pending.get(response.id);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(response.id);
      if (response.ok === false || response.error) request.reject(new Error(response.error?.message ?? "Desktop rejected the request."));
      else request.resolve(response.result);
    });
    current.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? "Ugronith Desktop is not available.";
      void chrome.storage.local.set({ nativeError: reason });
      if (port === current) port = undefined;
      failPending(reason);
      if (!manuallyDisconnected) reconnectTimer = setTimeout(connectNative, 2500);
      void chrome.runtime.sendMessage({ type: "UBI_STATE_CHANGED" }).catch(() => undefined);
    });
    void chrome.storage.local.set({ lastConnectedAt: Date.now() });
  } catch (error) {
    port = undefined;
    const message = error instanceof Error ? error.message : "Ugronith Desktop is not available.";
    void chrome.storage.local.set({ nativeError: message });
  }
}

function requestNative(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<unknown> {
  connectNative();
  if (!port) return Promise.reject(new Error("Open Ugronith Desktop, then try connecting again."));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Desktop request timed out: ${method}`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try { port?.postMessage({ id, method, params }); }
    catch (error) { clearTimeout(timer); pending.delete(id); reject(error instanceof Error ? error : new Error("Could not send the desktop request.")); }
  });
}

async function readAuthorizedTab(tab: chrome.tabs.Tab, state: ExtensionState): Promise<BrowserPageContext> {
  if (!tab.id || !tab.url) throw new Error("A selected tab is no longer available.");
  const url = new URL(tab.url);
  if (!/^https?:$/.test(url.protocol) || !state.authorizedOrigins.includes(url.origin)) throw new Error(`Authorize ${url.origin} in the extension before sharing its page.`);
  if (!(await chrome.permissions.contains({ permissions: ["scripting"], origins: [`${url.protocol}//${url.host}/*`] }))) throw new Error(`Chrome access to ${url.origin} is missing. Authorize that website again.`);
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => ({ title: document.title, url: location.href, text: document.body?.innerText?.slice(0, 12_000) ?? "", selectedText: window.getSelection()?.toString().slice(0, 400) ?? "", headings: Array.from(document.querySelectorAll("h1,h2,h3")).slice(0, 30).map((node) => node.textContent?.trim().slice(0, 300) ?? "").filter(Boolean), links: Array.from(document.querySelectorAll("a[href]")).slice(0, 40).map((node) => (node as HTMLAnchorElement).href).filter((href) => /^https?:\/\//i.test(href)), tables: Array.from(document.querySelectorAll("table")).slice(0, 10).map((table) => table.innerText.slice(0, 2000)), codeSnippets: Array.from(document.querySelectorAll("pre,code")).slice(0, 8).map((node) => node.textContent?.slice(0, 3000) ?? "").filter(Boolean), metaDescription: document.querySelector('meta[name="description"]')?.getAttribute("content")?.slice(0, 500) ?? "" }) });
  if (!result) throw new Error("The selected page did not return readable content.");
  return { ...result, tabId: String(tab.id) };
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") void chrome.storage.local.set({ permissions: DEFAULT_PERMISSIONS, authorizedOrigins: [], paired: false });
});
chrome.runtime.onStartup.addListener(() => { manuallyDisconnected = false; connectNative(); });
chrome.alarms.create("ugronith-account-session-check", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== "ugronith-account-session-check") return;
  void getState().then(async (state) => {
    if (!state.paired) return;
    try { await requestNative("connection.status", {}, 8000); }
    catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/account session is signed out|session is no longer active|sign in to ugronith/i.test(message)) await chrome.storage.local.set({ paired: false, accountEmail: "" });
    }
  });
});

async function setUpAccountConnection(email: string, password: string) {
  const base = new URL(API_BASE_URL);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname.toLowerCase());
  if ((base.protocol !== "https:" && !(base.protocol === "http:" && local)) || base.username || base.password || base.search || base.hash) throw new Error("Use a secure Ugronith API URL. HTTP is allowed only for localhost.");
  const normalizedBase = base.toString().replace(/\/$/, "");
  if (!(await chrome.permissions.contains({ origins: [`${base.origin}/*`] }))) throw new Error("Allow Chrome access to the Ugronith API, then try again.");
  const response = await fetch(`${normalizedBase}/api/developer/bridge/extension-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim(), password }),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const data = await response.json().catch(() => null) as { token?: string; message?: string } | null;
  if (!response.ok || !data?.token) {
    if (response.status >= 500) throw new Error(`Ugronith API returned ${response.status}. Check the backend logs and apply any pending database migrations.`);
    throw new Error(data?.message ?? "Could not sign in to Ugronith.");
  }
  try {
    const result = await requestNative("auth.store", { token: data.token, apiBaseUrl: normalizedBase });
      await chrome.storage.local.set({ paired: true, accountEmail: email.trim(), lastConnectedAt: Date.now(), nativeError: "" });
    return result;
  } catch (error) {
    await fetch(`${normalizedBase}/api/developer/bridge/extension-logout`, { method: "POST", headers: { Authorization: `Bearer ${data.token}` } }).catch(() => undefined);
    throw error;
  }
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;
  const item = message as { type?: unknown; method?: unknown; params?: unknown; origin?: unknown; permission?: unknown; enabled?: unknown; email?: unknown; password?: unknown };
  if (item.type === "UBI_GET_STATE") { void getState().then(sendResponse); return true; }
  if (item.type === "UBI_CONNECT") {
    manuallyDisconnected = false;
    connectNative();
    void requestNative("connection.status").then((result) => chrome.storage.local.set({ paired: true }).then(() => sendResponse({ ok: true, result }))).catch((error: Error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (item.type === "UBI_SIGN_IN" && typeof item.email === "string" && typeof item.password === "string") {
    manuallyDisconnected = false;
    connectNative();
    void setUpAccountConnection(item.email, item.password).then((result) => sendResponse({ ok: true, result })).catch((error: Error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (item.type === "UBI_DISCONNECT") {
    manuallyDisconnected = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    void (async () => {
      const current = port;
      if (current) {
        try { await requestNative("auth.revoke", {}, 3000); } catch { /* The local disconnect still completes if Desktop is already gone. */ }
        current.disconnect();
      }
      port = undefined;
      failPending("Browser connection was disconnected.");
      await chrome.storage.local.set({ paired: false, accountEmail: "" });
      sendResponse({ ok: true });
    })();
    return true;
  }
  if (item.type === "UBI_NATIVE_REQUEST" && typeof item.method === "string" && /^[a-z]+\.[a-z_]+$/.test(item.method)) {
    void requestNative(item.method, item.params && typeof item.params === "object" ? item.params as Record<string, unknown> : {}).then((result) => sendResponse({ ok: true, result })).catch((error: Error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (item.type === "UBI_SET_PERMISSION" && typeof item.permission === "string" && typeof item.enabled === "boolean") {
    const requestedPermission = item.permission;
    void (async () => {
      const state = await getState();
      if (!(requestedPermission in DEFAULT_PERMISSIONS)) throw new Error("Unknown browser permission.");
      if (item.enabled && requestedPermission === "tabAccess") {
        if (!(await chrome.permissions.request({ permissions: ["tabs"] }))) throw new Error("Chrome did not grant tab access.");
      }
      if (item.enabled && requestedPermission === "downloads") {
        if (!(await chrome.permissions.request({ permissions: ["downloads"] }))) throw new Error("Chrome did not grant download access.");
      }
      if (!item.enabled && requestedPermission === "tabAccess") await chrome.permissions.remove({ permissions: ["tabs"] });
      if (!item.enabled && requestedPermission === "downloads") await chrome.permissions.remove({ permissions: ["downloads"] });
      const permissions = { ...state.permissions, [requestedPermission as PermissionName]: item.enabled };
      await chrome.storage.local.set({ permissions });
      sendResponse({ ok: true, permissions });
    })().catch((error: Error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (item.type === "UBI_AUTHORIZE_ACTIVE_ORIGIN") {
    void (async () => {
      if (typeof item.origin !== "string") throw new Error("Choose the active website again and retry.");
      const url = new URL(item.origin);
      if (!/^https?:$/.test(url.protocol)) throw new Error("Chrome internal pages cannot be shared.");
      if (url.origin !== item.origin || url.pathname !== "/" || url.search || url.hash) throw new Error("The website address is invalid.");
      const pattern = `${url.protocol}//${url.host}/*`;
      if (!(await chrome.permissions.contains({ permissions: ["scripting"], origins: [pattern] }))) throw new Error("Allow Chrome access to this website, then retry.");
      const state = await getState();
      await chrome.storage.local.set({ authorizedOrigins: [...new Set([...state.authorizedOrigins, url.origin])] });
      sendResponse({ ok: true, origin: url.origin });
    })().catch((error: Error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (item.type === "UBI_READ_ACTIVE_PAGE") {
    void (async () => {
      const state = await getState();
      if (!state.permissions.pageReading) throw new Error("Enable Page Reading in extension settings first.");
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!tab?.id) throw new Error("No active page is available.");
      const result = await readAuthorizedTab(tab, state);
      await requestNative("browser.page_read", { pages: [result] });
      sendResponse({ ok: true, page: result });
    })().catch((error: Error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (item.type === "UBI_READ_SELECTED_TABS") {
    void (async () => {
      const state = await getState();
      if (!state.paired) throw new Error("Sign in to Ugronith before sharing browser pages.");
      if (!state.permissions.pageReading) throw new Error("Enable Page Reading in extension settings first.");
      if (!(await chrome.permissions.contains({ permissions: ["tabs"] }))) throw new Error("Allow tab access once to share the tabs you select.");
      const tabs = await chrome.tabs.query({ currentWindow: true, highlighted: true });
      if (!tabs.length) throw new Error("Select one or more tabs in Chrome first.");
      if (tabs.length > 8) throw new Error("Select up to 8 tabs at a time.");
      const pages = await Promise.all(tabs.map((tab) => readAuthorizedTab(tab, state)));
      await requestNative("browser.page_read", { pages });
      sendResponse({ ok: true, count: pages.length });
    })().catch((error: Error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
});

connectNative();

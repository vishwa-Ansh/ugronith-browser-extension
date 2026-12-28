import { DEFAULT_PERMISSIONS, type BrowserPageContext, type ExtensionState, type PermissionName } from "../shared/protocol";
import { API_BASE_URL, WEB_BASE_URL } from "../shared/config";

type Session = { token: string; apiBaseUrl: string; accountEmail?: string; expiresAt?: string };
const API = "/api/developer/bridge";

async function session(): Promise<Session | undefined> {
  const stored = await chrome.storage.local.get("session");
  const value = stored.session as Partial<Session> | undefined;
  return value && typeof value.token === "string" && typeof value.apiBaseUrl === "string" ? value as Session : undefined;
}
async function api(path: string, init: RequestInit = {}, auth = true) {
  const current = auth ? await session() : undefined;
  const base = current?.apiBaseUrl ?? API_BASE_URL.replace(/\/$/, "");
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (current) headers.set("Authorization", `Bearer ${current.token}`);
  const response = await fetch(`${base}${API}${path}`, { ...init, headers, cache: "no-store", signal: AbortSignal.timeout(12_000) });
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) throw new Error(typeof data?.message === "string" ? data.message : `Ugronith API returned ${response.status}.`);
  return data ?? {};
}
async function getState(): Promise<ExtensionState> {
  const [saved, current] = await Promise.all([chrome.storage.local.get(["authorizedOrigins", "allSitesAccess", "permissions", "lastConnectedAt", "sessionError"]), session()]);
  const allSitesAccess = saved.allSitesAccess === true && await chrome.permissions.contains({ permissions: ["scripting"], origins: ["http://*/*", "https://*/*"] });
  if (saved.allSitesAccess === true && !allSitesAccess) await chrome.storage.local.set({ allSitesAccess: false });
  return {
    nativeConnected: Boolean(current), nativeError: typeof saved.sessionError === "string" ? saved.sessionError : undefined,
    paired: Boolean(current), accountEmail: current?.accountEmail,
    lastConnectedAt: typeof saved.lastConnectedAt === "number" ? saved.lastConnectedAt : undefined,
    authorizedOrigins: Array.isArray(saved.authorizedOrigins) ? saved.authorizedOrigins.filter((item): item is string => typeof item === "string") : [],
    allSitesAccess,
    permissions: { ...DEFAULT_PERMISSIONS, ...(saved.permissions && typeof saved.permissions === "object" ? saved.permissions : {}) },
  };
}
function randomToken() { const bytes = crypto.getRandomValues(new Uint8Array(32)); return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function validBase(value: string) {
  const url = new URL(value); const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase());
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && local)) || url.username || url.password || url.search || url.hash) throw new Error("Use HTTPS for the Ugronith API (HTTP is allowed only on localhost).");
  return url.toString().replace(/\/$/, "");
}
async function pair() {
  const base = validBase(API_BASE_URL); const verifier = randomToken(); const pollSecret = randomToken();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const redirectUri = chrome.identity.getRedirectURL();
  const start = await fetch(`${base}${API}/browser/pairing/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pollSecret, pkceChallenge: challenge, redirectUri }), cache: "no-store", signal: AbortSignal.timeout(12_000) });
  const info = await start.json().catch(() => null) as { requestId?: string; message?: string } | null;
  if (!start.ok || !info?.requestId) throw new Error(info?.message ?? `Could not start pairing (${start.status}).`);
  const authUrl = new URL("/browser-pair", WEB_BASE_URL); authUrl.searchParams.set("request_id", info.requestId);
  const callback = await chrome.identity.launchWebAuthFlow({ url: authUrl.toString(), interactive: true });
  if (!callback) throw new Error("Browser pairing was cancelled.");
  const returned = new URL(callback); const code = returned.searchParams.get("code");
  if (!code || returned.searchParams.get("state") !== info.requestId) throw new Error("Invalid browser authorization response.");
  const exchange = await fetch(`${base}${API}/browser/pairing/exchange`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: info.requestId, pollSecret, code, verifier }), cache: "no-store", signal: AbortSignal.timeout(12_000) });
  const result = await exchange.json().catch(() => null) as { token?: string; user?: { email?: string }; expiresAt?: string; message?: string } | null;
  if (!exchange.ok || !result?.token) throw new Error(result?.message ?? `Browser authorization failed (${exchange.status}).`);
  await chrome.storage.local.set({ session: { token: result.token, apiBaseUrl: base, accountEmail: result.user?.email ?? "Ugronith account", expiresAt: result.expiresAt }, lastConnectedAt: Date.now(), sessionError: "" });
  await heartbeat();
}
async function heartbeat() {
  const result = await api("/browser/heartbeat", { method: "POST" });
  const current = await session(); if (current && typeof result.token === "string") await chrome.storage.local.set({ session: { ...current, token: result.token, expiresAt: result.expiresAt as string } });
  await chrome.storage.local.set({ lastConnectedAt: Date.now(), sessionError: "" });
}
async function readAuthorizedTab(tab: chrome.tabs.Tab, state: ExtensionState): Promise<BrowserPageContext> {
  if (!tab.id || !tab.url) throw new Error("A selected tab is no longer available.");
  const url = new URL(tab.url);
  if (!/^https?:$/.test(url.protocol) || (!state.allSitesAccess && !state.authorizedOrigins.includes(url.origin))) throw new Error(`Authorize ${url.origin} in the extension before sharing its page.`);
  if (!(await chrome.permissions.contains({ permissions: ["scripting"], origins: [`${url.protocol}//${url.host}/*`] }))) throw new Error(`Chrome access to ${url.origin} is missing. Authorize that website again.`);
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => ({ title: document.title, url: location.href, text: document.body?.innerText?.slice(0, 12_000) ?? "", selectedText: window.getSelection()?.toString().slice(0, 400) ?? "", headings: Array.from(document.querySelectorAll("h1,h2,h3")).slice(0, 30).map((node) => node.textContent?.trim().slice(0, 300) ?? "").filter(Boolean), links: Array.from(document.querySelectorAll("a[href]")).slice(0, 40).map((node) => (node as HTMLAnchorElement).href).filter((href) => /^https?:\/\//i.test(href)), tables: Array.from(document.querySelectorAll("table")).slice(0, 10).map((table) => table.innerText.slice(0, 2000)), codeSnippets: Array.from(document.querySelectorAll("pre,code")).slice(0, 8).map((node) => node.textContent?.slice(0, 3000) ?? "").filter(Boolean), metaDescription: document.querySelector('meta[name="description"]')?.getAttribute("content")?.slice(0, 500) ?? "" }) });
  if (!result) throw new Error("The selected page did not return readable content.");
  const faviconUrl = /^https?:\/\//i.test(tab.favIconUrl ?? "") ? tab.favIconUrl : undefined;
  return { ...result, tabId: String(tab.id), faviconUrl, lastUpdatedAt: new Date().toISOString() };
}
chrome.runtime.onInstalled.addListener((details) => { if (details.reason === "install") void chrome.storage.local.set({ permissions: DEFAULT_PERMISSIONS, authorizedOrigins: [] }); });
chrome.alarms.create("ugronith-browser-heartbeat", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "ugronith-browser-heartbeat") void heartbeat().catch(async (error: Error) => { if (/401|403|revoked|expired/i.test(error.message)) await chrome.storage.local.remove("session"); await chrome.storage.local.set({ sessionError: error.message }); }); });

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;
  const item = message as { type?: unknown; origin?: unknown; permission?: unknown; enabled?: unknown };
  const run = async () => {
    if (item.type === "UBI_GET_STATE") return getState();
    if (item.type === "UBI_PAIR") { await pair(); return { ok: true }; }
    if (item.type === "UBI_CONNECT") { await heartbeat(); return { ok: true }; }
    if (item.type === "UBI_SET_ALL_SITES_ACCESS" && typeof item.enabled === "boolean") {
      const origins = ["http://*/*", "https://*/*"];
      if (item.enabled) {
        if (!(await chrome.permissions.contains({ permissions: ["scripting"], origins }))) throw new Error("Chrome website permission was not granted.");
      } else {
        await chrome.storage.local.set({ authorizedOrigins: [] });
      }
      await chrome.storage.local.set({ allSitesAccess: item.enabled });
      return { ok: true, allSitesAccess: item.enabled };
    }
    if (item.type === "UBI_DISCONNECT") { try { await api("/extension-logout", { method: "POST" }); } finally { await chrome.storage.local.remove("session"); } return { ok: true }; }
    if (item.type === "UBI_SET_PERMISSION" && typeof item.permission === "string" && typeof item.enabled === "boolean") {
      const state = await getState(); if (!(item.permission in DEFAULT_PERMISSIONS)) throw new Error("Unknown browser permission.");
      const permission = item.permission as PermissionName;
      if (item.enabled && permission === "tabAccess" && !(await chrome.permissions.request({ permissions: ["tabs"] }))) throw new Error("Chrome did not grant tab access.");
      if (item.enabled && permission === "downloads" && !(await chrome.permissions.request({ permissions: ["downloads"] }))) throw new Error("Chrome did not grant download access.");
      if (!item.enabled && permission === "tabAccess") await chrome.permissions.remove({ permissions: ["tabs"] });
      if (!item.enabled && permission === "downloads") await chrome.permissions.remove({ permissions: ["downloads"] });
      const permissions = { ...state.permissions, [permission]: item.enabled }; await chrome.storage.local.set({ permissions }); return { ok: true, permissions };
    }
    if (item.type === "UBI_AUTHORIZE_ACTIVE_ORIGIN") {
      if (typeof item.origin !== "string") throw new Error("Choose the active website again and retry."); const url = new URL(item.origin);
      if (!/^https?:$/.test(url.protocol) || url.origin !== item.origin || url.pathname !== "/" || url.search || url.hash) throw new Error("The website address is invalid.");
      const pattern = `${url.protocol}//${url.host}/*`; if (!(await chrome.permissions.contains({ permissions: ["scripting"], origins: [pattern] }))) throw new Error("Allow Chrome access to this website, then retry.");
      const state = await getState(); await chrome.storage.local.set({ authorizedOrigins: [...new Set([...state.authorizedOrigins, url.origin])] }); return { ok: true, origin: url.origin };
    }
    if (item.type === "UBI_READ_ACTIVE_PAGE" || item.type === "UBI_READ_SELECTED_TABS") {
      const state = await getState(); if (!state.paired) throw new Error("Connect this extension to Ugronith first."); if (!state.permissions.pageReading) throw new Error("Enable Page Reading in extension settings first.");
      let tabs: chrome.tabs.Tab[]; if (item.type === "UBI_READ_ACTIVE_PAGE") { const active = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); tabs = active.slice(0, 1); }
      else { if (!(await chrome.permissions.contains({ permissions: ["tabs"] }))) throw new Error("Allow tab access once to share selected tabs."); tabs = await chrome.tabs.query({ currentWindow: true, highlighted: true }); if (!tabs.length || tabs.length > 8) throw new Error("Select between 1 and 8 tabs."); }
      const pages = await Promise.all(tabs.map((tab) => readAuthorizedTab(tab, state))); await api("/browser-context", { method: "POST", body: JSON.stringify({ pages }) });
      return { ok: true, count: pages.length, page: pages[0] };
    }
    if (item.type === "UBI_SHARE_TABS" && Array.isArray((message as { tabIds?: unknown }).tabIds)) {
      const requestedIds = (message as { tabIds: unknown[] }).tabIds.filter((id): id is number => Number.isSafeInteger(id)).slice(0, 8);
      const uniqueIds = [...new Set(requestedIds)];
      if (!uniqueIds.length) throw new Error("Select at least one tab to share.");
      const state = await getState(); if (!state.paired) throw new Error("Connect this extension to Ugronith first."); if (!state.permissions.pageReading) throw new Error("Enable Page Reading in extension settings first.");
      const visible = await chrome.tabs.query({ currentWindow: true });
      const wanted = new Set(uniqueIds);
      const selected = visible.filter((tab) => tab.id !== undefined && wanted.has(tab.id));
      if (!selected.length) throw new Error("The selected tabs closed. Open the tab picker and choose again.");
      const settled = await Promise.allSettled(selected.map((tab) => readAuthorizedTab(tab, state)));
      const pages = settled.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
      const errors = settled.flatMap((result, index) => result.status === "rejected" ? [{ tabId: String(selected[index]?.id ?? ""), message: result.reason instanceof Error ? result.reason.message : "Could not read this tab." }] : []);
      if (!pages.length) throw new Error(errors[0]?.message ?? "No selected tab could be shared.");
      const shareId = crypto.randomUUID(); const activePage = pages.find((page) => selected.find((tab) => String(tab.id) === page.tabId)?.active) ?? pages[0]!; const activeTabId = activePage.tabId;
      await api("/browser-context", { method: "POST", body: JSON.stringify({ pages, shareId, activeTabId }) });
      return { ok: true, shareId, activeTabId, pages, errors };
    }
    throw new Error("Unsupported extension request.");
  };
  void run().then((result) => sendResponse(result)).catch((error: Error) => sendResponse({ ok: false, error: error.message })); return true;
});

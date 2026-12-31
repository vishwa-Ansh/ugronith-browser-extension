import { DEFAULT_PERMISSIONS, type BrowserPageContext, type BrowserTaskAction, type ExtensionState, type PermissionName } from "../shared/protocol";
import { API_BASE_URL, WEB_BASE_URL } from "../shared/config";

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);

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
let heartbeatInFlight: Promise<void> | undefined;
async function heartbeat() {
  if (heartbeatInFlight) return heartbeatInFlight;
  heartbeatInFlight = (async () => {
    const result = await api("/browser/heartbeat", { method: "POST" });
    const current = await session();
    if (current && typeof result.token === "string") {
      await chrome.storage.local.set({ session: { ...current, token: result.token, expiresAt: result.expiresAt as string } });
    }
    await chrome.storage.local.set({ lastConnectedAt: Date.now(), sessionError: "" });
  })().finally(() => {
    heartbeatInFlight = undefined;
  });
  return heartbeatInFlight;
}
async function readAuthorizedTab(tab: chrome.tabs.Tab, state: ExtensionState): Promise<BrowserPageContext> {
  if (!tab.id || !tab.url) throw new Error("A selected tab is no longer available.");
  const url = new URL(tab.url);
  if (!/^https?:$/.test(url.protocol) || (!state.allSitesAccess && !state.authorizedOrigins.includes(url.origin))) throw new Error(`Authorize ${url.origin} in the extension before sharing its page.`);
  if (!(await chrome.permissions.contains({ permissions: ["scripting"], origins: [`${url.protocol}//${url.host}/*`] }))) throw new Error(`Chrome access to ${url.origin} is missing. Authorize that website again.`);
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => ({ title: document.title, url: location.href, text: document.body?.innerText?.slice(0, 12_000) ?? "", selectedText: window.getSelection()?.toString().slice(0, 400) ?? "", headings: Array.from(document.querySelectorAll("h1,h2,h3")).slice(0, 30).map((node) => node.textContent?.trim().slice(0, 300) ?? "").filter(Boolean), links: Array.from(document.querySelectorAll("a[href]")).slice(0, 40).map((node) => (node as HTMLAnchorElement).href).filter((href) => /^https?:\/\//i.test(href)), tables: Array.from(document.querySelectorAll("table")).slice(0, 10).map((table) => table.innerText.slice(0, 2000)), codeSnippets: Array.from(document.querySelectorAll("pre,code")).slice(0, 8).map((node) => node.textContent?.slice(0, 3000) ?? "").filter(Boolean), metaDescription: document.querySelector('meta[name="description"]')?.getAttribute("content")?.slice(0, 500) ?? "" }) });
  if (!result) throw new Error("The selected page did not return readable content.");
  const faviconUrl = /^https?:\/\//i.test(tab.favIconUrl ?? "") ? tab.favIconUrl : undefined;
  return { ...result, tabId: String(tab.id), faviconUrl, lastUpdatedAt: new Date().toISOString(), permissionStatus: "ready" };
}

async function readSharedTab(tabId: number) {
  const saved = await chrome.storage.local.get(["sharedTabIds", "sharedShareId"]);
  const sharedTabIds = Array.isArray(saved.sharedTabIds) ? saved.sharedTabIds.filter((id): id is number => Number.isSafeInteger(id)) : [];
  const shareId = typeof saved.sharedShareId === "string" ? saved.sharedShareId : "";
  if (!shareId || !sharedTabIds.includes(tabId)) return;
  const state = await getState();
  if (!state.paired || !state.permissions.pageReading) return;
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab) return;
  const page = await readAuthorizedTab(tab, state).catch(() => {
    let url: URL;
    try { url = new URL(tab.url ?? ""); } catch { return undefined; }
    if (!/^https?:$/.test(url.protocol)) return undefined;
    return { tabId: String(tabId), title: tab.title ?? "", url: url.toString(), text: "", selectedText: "", headings: [], links: [], tables: [], codeSnippets: [], metaDescription: "", faviconUrl: tab.favIconUrl, lastUpdatedAt: new Date().toISOString(), permissionStatus: "permission_unavailable" as const };
  });
  if (!page) { await removeSharedTab(tabId); return; }
  const snapshot = await api("/browser-context", { method: "GET" });
  if (snapshot.shareId !== shareId || !Array.isArray(snapshot.pages)) return;
  const pages = snapshot.pages.filter((item): item is BrowserPageContext => Boolean(item && typeof item === "object" && typeof (item as BrowserPageContext).tabId === "string"));
  if (!pages.some((item) => item.tabId === String(tabId))) {
    await chrome.storage.local.set({ sharedTabIds: sharedTabIds.filter((id) => id !== tabId) });
    return;
  }
  const nextPages = [...new Map([...pages.filter((item) => item.tabId !== String(tabId)), page].map((item) => [item.tabId, item])).values()].slice(0, 8);
  await api("/browser-context", { method: "POST", body: JSON.stringify({ pages: nextPages, shareId, activeTabId: snapshot.activeTabId }) });
}

async function markSharedTabLoading(tabId: number) {
  const saved = await chrome.storage.local.get(["sharedTabIds", "sharedShareId"]);
  const sharedTabIds = Array.isArray(saved.sharedTabIds) ? saved.sharedTabIds.filter((id): id is number => Number.isSafeInteger(id)) : [];
  const shareId = typeof saved.sharedShareId === "string" ? saved.sharedShareId : "";
  if (!shareId || !sharedTabIds.includes(tabId)) return;
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  let url: URL;
  try { url = new URL(tab?.url ?? ""); } catch { return; }
  if (!tab || !/^https?:$/.test(url.protocol)) return;
  const snapshot = await api("/browser-context", { method: "GET" });
  if (snapshot.shareId !== shareId || !Array.isArray(snapshot.pages)) return;
  const pages = snapshot.pages.filter((item): item is BrowserPageContext => Boolean(item && typeof item === "object" && typeof (item as BrowserPageContext).tabId === "string"));
  const page: BrowserPageContext = { tabId: String(tabId), title: tab.title ?? "", url: url.toString(), faviconUrl: tab.favIconUrl, lastUpdatedAt: new Date().toISOString(), text: "", selectedText: "", headings: [], links: [], tables: [], codeSnippets: [], metaDescription: "", permissionStatus: "loading" };
  const nextPages = pages.map((item) => item.tabId === page.tabId ? page : item);
  await api("/browser-context", { method: "POST", body: JSON.stringify({ pages: nextPages, shareId, activeTabId: snapshot.activeTabId }) });
}

async function setSharedActiveTab(tabId: number) {
  const saved = await chrome.storage.local.get(["sharedTabIds", "sharedShareId"]);
  const sharedTabIds = Array.isArray(saved.sharedTabIds) ? saved.sharedTabIds.filter((id): id is number => Number.isSafeInteger(id)) : [];
  if (!sharedTabIds.includes(tabId) || typeof saved.sharedShareId !== "string") return;
  const snapshot = await api("/browser-context", { method: "GET" });
  if (snapshot.shareId !== saved.sharedShareId || !Array.isArray(snapshot.pages) || !snapshot.pages.some((page) => page && typeof page === "object" && (page as { tabId?: unknown }).tabId === String(tabId))) return;
  await api("/browser-context", { method: "PATCH", body: JSON.stringify({ activeTabId: String(tabId) }) });
}

async function removeSharedTab(tabId: number) {
  const saved = await chrome.storage.local.get(["sharedTabIds", "sharedShareId"]);
  const sharedTabIds = Array.isArray(saved.sharedTabIds) ? saved.sharedTabIds.filter((id): id is number => Number.isSafeInteger(id)) : [];
  if (!sharedTabIds.includes(tabId) || typeof saved.sharedShareId !== "string") return;
  const next = sharedTabIds.filter((id) => id !== tabId);
  try {
    const snapshot = await api("/browser-context", { method: "GET" });
    if (snapshot.shareId === saved.sharedShareId && Array.isArray(snapshot.pages) && snapshot.pages.some((page) => page && typeof page === "object" && (page as { tabId?: unknown }).tabId === String(tabId))) {
      await api("/browser-context", { method: "PATCH", body: JSON.stringify({ removeTabId: String(tabId) }) });
    }
  }
  finally {
    if (next.length) await chrome.storage.local.set({ sharedTabIds: next });
    else await chrome.storage.local.remove(["sharedTabIds", "sharedShareId"]);
  }
}

async function activeTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs[0];
  if (!tab?.id) throw new Error("There is no active browser tab.");
  return tab;
}

async function waitForTabComplete(tabId: number, timeoutMs = 20_000) {
  const current = await chrome.tabs.get(tabId);
  if (current.status === "complete") return current;
  return new Promise<chrome.tabs.Tab>((resolve, reject) => {
    const timeout = setTimeout(() => { chrome.tabs.onUpdated.removeListener(onUpdated); reject(new Error("The browser tab did not finish loading in time.")); }, timeoutMs);
    const onUpdated = (updatedId: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (updatedId !== tabId || change.status !== "complete") return;
      clearTimeout(timeout); chrome.tabs.onUpdated.removeListener(onUpdated);
      void chrome.tabs.get(tabId).then(resolve, reject);
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function executeBrowserAction(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("The browser task action is invalid.");
  const action = raw as BrowserTaskAction;
  const state = await getState();
  const active = await activeTab().catch(() => undefined);
  const isInteraction = ["click", "scroll", "fill", "select"].includes(action.type);
  if (isInteraction && !state.permissions.interaction) throw new Error("Enable Browser Interaction in extension settings before this action.");
  if (["read", "extract_results"].includes(action.type) && !state.permissions.pageReading) throw new Error("Enable Page Reading in extension settings before reading this page.");
  if (["navigate", "open_link", "create_tab", "search", "switch_tab", "reload"].includes(action.type) && !state.permissions.navigation) throw new Error("Enable Browser Navigation in extension settings before this action.");
  if (action.type === "navigate" || action.type === "open_link" || action.type === "create_tab") {
    const url = new URL(action.url);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error("Only credential-free HTTP(S) pages can be opened.");
    let tab: chrome.tabs.Tab;
    if (action.type === "create_tab" || action.type === "open_link") tab = await chrome.tabs.create({ url: url.toString(), active: true });
    else {
      if (!active?.id) throw new Error("There is no active browser tab to navigate.");
      const updated = await chrome.tabs.update(active.id, { url: url.toString(), active: true });
      if (!updated) throw new Error("Chrome did not update the active tab.");
      tab = updated;
    }
    if (!tab.id) throw new Error("Chrome did not create the requested tab.");
    const loaded = await waitForTabComplete(tab.id);
    return { tabId: String(tab.id), title: loaded.title ?? "", url: loaded.url ?? url.toString(), status: "navigation_complete" };
  }
  if (action.type === "search") {
    const url = new URL("https://www.google.com/search"); url.searchParams.set("q", action.query);
    const tab = await chrome.tabs.create({ url: url.toString(), active: true });
    if (!tab.id) throw new Error("Chrome did not create the search tab.");
    const loaded = await waitForTabComplete(tab.id);
    return { tabId: String(tab.id), title: loaded.title ?? "", url: loaded.url ?? url.toString(), status: "search_page_loaded" };
  }
  if (action.type === "switch_tab") {
    const tabId = Number(action.tabId); if (!Number.isSafeInteger(tabId)) throw new Error("The requested tab identifier is invalid.");
    const tab = await chrome.tabs.get(tabId); await chrome.windows.update(tab.windowId!, { focused: true }); await chrome.tabs.update(tabId, { active: true });
    return { tabId: action.tabId, title: tab.title ?? "", url: tab.url ?? "", status: "tab_active" };
  }
  if (action.type === "reload") {
    if (!active?.id) throw new Error("There is no active browser tab to reload.");
    await chrome.tabs.reload(active.id); const loaded = await waitForTabComplete(active.id);
    return { tabId: String(active.id), title: loaded.title ?? "", url: loaded.url ?? "", status: "reload_complete" };
  }
  if (action.type === "screenshot") {
    if (!state.permissions.screenshots) throw new Error("Enable Screenshots in extension settings before capturing a tab.");
    if (active?.windowId === undefined) throw new Error("Chrome could not identify the active window for a screenshot.");
    const captured = await chrome.tabs.captureVisibleTab(active.windowId, { format: "jpeg", quality: 65 });
    const bitmap = await createImageBitmap(await (await fetch(captured)).blob());
    const scale = Math.min(1, 1280 / bitmap.width, 900 / bitmap.height);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Chrome could not prepare the visible screenshot.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.5 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = ""; for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    const dataUrl = `data:image/jpeg;base64,${btoa(binary)}`;
    if (dataUrl.length > 1_500_000) throw new Error("The visible screenshot exceeds the browser task size limit.");
    return { status: "captured", dataUrl };
  }
  if (!active?.id || !active.url) throw new Error("There is no readable active page.");
  const pageUrl = new URL(active.url);
  if (!/^https?:$/.test(pageUrl.protocol) || (!state.allSitesAccess && !state.authorizedOrigins.includes(pageUrl.origin))) throw new Error(`Authorize ${pageUrl.origin} in the extension before interacting with this page.`);
  if (!(await chrome.permissions.contains({ permissions: ["scripting"], origins: [`${pageUrl.protocol}//${pageUrl.host}/*`] }))) throw new Error(`Chrome access to ${pageUrl.origin} is missing.`);
  if (action.type === "scroll") {
    const result = await chrome.scripting.executeScript({ target: { tabId: active.id }, func: (direction: "up" | "down", distance: number) => { window.scrollBy({ top: (direction === "down" ? 1 : -1) * Math.min(1200, Math.max(100, distance)), behavior: "smooth" }); return { scrollY: window.scrollY, title: document.title }; }, args: [action.direction, action.distance] });
    return result[0]?.result ?? { status: "scroll_dispatched" };
  }
  const result = await chrome.scripting.executeScript({ target: { tabId: active.id }, func: (operation: string, selector: string, value: string, offset: number, length: number) => {
    let element: Element | null;
    try { element = selector ? document.querySelector(selector) : document.body; } catch { return { error: "The element selector is invalid." }; }
    if (!element) return { error: "No matching element was found on the current page." };
    if (operation === "read") { const text = (element as HTMLElement).innerText ?? element.textContent ?? ""; const start = Math.max(0, Math.min(120_000, offset)); const size = Math.max(1_000, Math.min(12_000, length)); const nextOffset = Math.min(text.length, start + size); return { text: text.slice(start, nextOffset), offset: start, nextOffset, totalTextLength: text.length, hasMore: nextOffset < text.length, tagName: element.tagName.toLowerCase(), title: document.title, url: location.href }; }
    if (operation === "extract_results") return { results: Array.from(element.querySelectorAll("a[href]")).slice(0, 20).map((node) => ({ title: node.textContent?.trim().slice(0, 300), url: (node as HTMLAnchorElement).href })).filter((item) => item.title && /^https?:/i.test(item.url)) };
    if (operation === "click") { if (!(element instanceof HTMLElement)) return { error: "The matching element cannot be clicked." }; const detail = { tagName: element.tagName.toLowerCase(), text: element.innerText?.trim().slice(0, 200) ?? "", href: element instanceof HTMLAnchorElement ? element.href : undefined }; element.click(); return { ...detail, status: "click_dispatched" }; }
    if (operation === "fill") {
      if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) return { error: "Choose a text input or text area." };
      if (element instanceof HTMLInputElement && ["password", "hidden", "file"].includes(element.type)) return { error: "Passwords, hidden values, and files cannot be accessed by browser automation." };
      element.value = value; element.dispatchEvent(new Event("input", { bubbles: true })); element.dispatchEvent(new Event("change", { bubbles: true })); return { tagName: element.tagName.toLowerCase(), status: "field_filled" };
    }
    if (operation === "select") { if (!(element instanceof HTMLSelectElement)) return { error: "Choose a dropdown field." }; element.value = value; element.dispatchEvent(new Event("change", { bubbles: true })); return { status: "selection_changed", selectedText: element.selectedOptions[0]?.textContent?.trim() ?? "" }; }
    return { error: "Unsupported browser action." };
  }, args: [action.type, "selector" in action ? action.selector : "", "value" in action ? action.value : "", action.type === "read" ? action.offset ?? 0 : 0, action.type === "read" ? action.length ?? 12_000 : 12_000] });
  const observation = result[0]?.result as Record<string, unknown> | undefined;
  if (!observation) throw new Error("Chrome did not return an observation for this browser action.");
  if (typeof observation.error === "string") throw new Error(observation.error);
  return observation;
}

let pollingBrowserTask = false;
async function pollBrowserTask() {
  if (pollingBrowserTask || !(await session())) return;
  pollingBrowserTask = true;
  try {
    const next = await api("/browser/tasks/next", { method: "GET" });
    if (typeof next.taskId !== "string" || !next.step || typeof next.step !== "object") return;
    const step = next.step as { index?: unknown; action?: unknown };
    if (!Number.isSafeInteger(step.index) || !step.action) return;
    const resultKey = `browserTaskResult:${next.taskId}:${step.index}`;
    const cached = await chrome.storage.local.get(resultKey);
    let outcome = cached[resultKey] as { result?: unknown; error?: string } | undefined;
    if (!outcome) {
      try { outcome = { result: await executeBrowserAction(step.action) }; }
      catch (error) { outcome = { error: error instanceof Error ? error.message : "Browser action failed." }; }
      await chrome.storage.local.set({ [resultKey]: outcome });
    }
    await api(`/browser/tasks/${encodeURIComponent(next.taskId)}/result`, { method: "POST", body: JSON.stringify({ browserSessionId: next.browserSessionId, stepIndex: step.index, ...outcome }) });
    await chrome.storage.local.remove(resultKey);
  } catch (error) {
    if (error instanceof Error && /401|403|revoked|expired/i.test(error.message)) await chrome.storage.local.set({ sessionError: error.message });
  } finally { pollingBrowserTask = false; }
}
setInterval(() => { void pollBrowserTask(); }, 2_000);
chrome.alarms.create("ugronith-browser-task-check", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "ugronith-browser-task-check") void pollBrowserTask(); });

const tabSyncTimers = new Map<number, ReturnType<typeof setTimeout>>();
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") void markSharedTabLoading(tabId).catch(() => undefined);
  if (changeInfo.status !== "complete") return;
  const previous = tabSyncTimers.get(tabId);
  if (previous) clearTimeout(previous);
  tabSyncTimers.set(tabId, setTimeout(() => {
    tabSyncTimers.delete(tabId);
    void readSharedTab(tabId).catch(() => undefined);
  }, 250));
});
chrome.tabs.onRemoved.addListener((tabId) => {
  const timer = tabSyncTimers.get(tabId);
  if (timer) clearTimeout(timer);
  tabSyncTimers.delete(tabId);
  void removeSharedTab(tabId).catch(() => undefined);
});
chrome.tabs.onActivated.addListener(({ tabId }) => { void setSharedActiveTab(tabId).catch(() => undefined); });
chrome.runtime.onInstalled.addListener((details) => { if (details.reason === "install") void chrome.storage.local.set({ permissions: DEFAULT_PERMISSIONS, authorizedOrigins: [] }); });
chrome.alarms.create("ugronith-browser-heartbeat", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== "ugronith-browser-heartbeat") return;
  void (async () => {
    const tokenBefore = (await session())?.token;
    try {
      await heartbeat();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Heartbeat failed.";
      if (/401|403|revoked|expired/i.test(message)) {
        const tokenAfter = (await session())?.token;
        // If another request rotated the token mid-flight, retry once before clearing
        if (tokenAfter && tokenAfter !== tokenBefore) {
          await heartbeat().catch(async (retryErr: Error) => {
            await chrome.storage.local.remove("session");
            await chrome.storage.local.set({ sessionError: retryErr.message });
          });
          return;
        }
        await chrome.storage.local.remove("session");
      }
      await chrome.storage.local.set({ sessionError: message });
    }
  })();
});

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
      const pages = await Promise.all(tabs.map((tab) => readAuthorizedTab(tab, state))); const shareId = crypto.randomUUID(); const activeTabId = pages[0]!.tabId;
      await api("/browser-context", { method: "POST", body: JSON.stringify({ pages, shareId, activeTabId }) });
      await chrome.storage.local.set({ sharedTabIds: tabs.flatMap((tab) => tab.id === undefined ? [] : [tab.id]), sharedShareId: shareId });
      return { ok: true, shareId, activeTabId, count: pages.length, page: pages[0] };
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
      await chrome.storage.local.set({ sharedTabIds: selected.flatMap((tab) => tab.id === undefined ? [] : [tab.id]), sharedShareId: shareId });
      return { ok: true, shareId, activeTabId, pages, errors };
    }
    throw new Error("Unsupported extension request.");
  };
  void run().then((result) => sendResponse(result)).catch((error: Error) => sendResponse({ ok: false, error: error.message })); return true;
});

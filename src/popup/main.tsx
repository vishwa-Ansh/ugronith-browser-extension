import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUpRight, BookOpen, Check, CircleAlert, Layers3, Link2, Settings2, Unplug } from "lucide-react";
import "../ui.css";
import type { ExtensionState } from "../shared/protocol";
import { API_BASE_URL } from "../shared/config";

function Popup() {
  const [state, setState] = useState<ExtensionState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tabs, setTabs] = useState<chrome.tabs.Tab[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const refresh = async () => setState(await chrome.runtime.sendMessage({ type: "UBI_GET_STATE" }) as ExtensionState);
  useEffect(() => { void refresh(); const timer = setInterval(() => void refresh(), 2500); return () => clearInterval(timer); }, []);
  const pair = async () => {
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      const apiOrigin = new URL(API_BASE_URL).origin;
      const allowed = await chrome.permissions.request({ origins: [`${apiOrigin}/*`] });
      if (!allowed) throw new Error("Chrome access is needed once to sign in to Ugronith.");
      const result = await chrome.runtime.sendMessage({ type: "UBI_PAIR" }) as { ok: boolean; error?: string };
      if (!result.ok) throw new Error(result.error ?? "Could not connect to Ugronith.");
      setMessage("Browser connected to your Ugronith account."); await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not connect to Ugronith."); }
    finally { setBusy(false); }
  };
  const disconnect = async () => {
    setBusy(true); setMessage("");
    try { await chrome.runtime.sendMessage({ type: "UBI_DISCONNECT" }); setState((current) => current ? { ...current, paired: false, nativeConnected: false, accountEmail: undefined } : current); setMessage("Disconnected this browser extension."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not disconnect."); }
    finally { setBusy(false); }
  };
  const authorize = async () => {
    setBusy(true); setMessage("");
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!tab?.url) throw new Error("No active page is available.");
      const url = new URL(tab.url);
      if (!/^https?:$/.test(url.protocol)) throw new Error("Chrome internal pages cannot be shared.");
      const origin = url.origin;
      const allowed = await chrome.permissions.request({ permissions: ["scripting"], origins: [`${origin}/*`] });
      if (!allowed) throw new Error("Chrome did not grant permission for this website.");
      const result = await chrome.runtime.sendMessage({ type: "UBI_AUTHORIZE_ACTIVE_ORIGIN", origin }) as { ok: boolean; origin?: string; error?: string };
      if (!result.ok) throw new Error(result.error ?? "Could not authorize this website.");
      setMessage(`Authorized ${result.origin} for this extension.`);
      await refresh();
    }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not authorize this page."); }
    finally { setBusy(false); }
  };
  const readPage = async () => {
    setBusy(true); setMessage("");
    try { const result = await chrome.runtime.sendMessage({ type: "UBI_READ_ACTIVE_PAGE" }) as { ok: boolean; error?: string }; if (!result.ok) throw new Error(result.error); setMessage("Page content shared with Ugronith."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not read this page."); }
    finally { setBusy(false); }
  };
  const readSelectedTabs = async () => {
    setBusy(true); setMessage("");
    try {
      const allowed = await chrome.permissions.request({ permissions: ["tabs"] });
      if (!allowed) throw new Error("Allow tab access once to share the tabs you select.");
      const result = await chrome.runtime.sendMessage({ type: "UBI_READ_SELECTED_TABS" }) as { ok: boolean; count?: number; error?: string };
      if (!result.ok) throw new Error(result.error ?? "Could not share the selected tabs.");
      setMessage(`Shared ${result.count ?? 0} selected tabs with Ugronith.`);
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not share selected tabs."); }
    finally { setBusy(false); }
  };
  const openTabPicker = async () => {
    setBusy(true); setMessage("");
    try {
      if (!(await chrome.permissions.request({ permissions: ["tabs"] }))) throw new Error("Allow tab access to choose tabs to share.");
      const open = await chrome.tabs.query({ currentWindow: true });
      const eligible = open.filter((tab) => tab.id !== undefined && /^https?:\/\//i.test(tab.url ?? ""));
      const unique = [...new Map(eligible.map((tab) => [tab.id, tab])).values()];
      setTabs(unique); setSelectedIds([]); setPickerOpen(true);
      if (!unique.length) setMessage("There are no shareable websites in this window.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load open tabs."); }
    finally { setBusy(false); }
  };
  const shareChosenTabs = async () => {
    if (!selectedIds.length || busy) return;
    setBusy(true); setMessage("");
    try {
      const result = await chrome.runtime.sendMessage({ type: "UBI_SHARE_TABS", tabIds: selectedIds }) as { ok: boolean; pages?: Array<{ title: string }>; errors?: Array<{ tabId: string; message: string }>; error?: string };
      if (!result.ok) throw new Error(result.error ?? "Could not share selected tabs.");
      const count = result.pages?.length ?? 0;
      const failedNames = (result.errors ?? []).map((error) => tabs.find((tab) => String(tab.id) === error.tabId)?.title || "A tab");
      setMessage(failedNames.length ? `Shared ${count} tab${count === 1 ? "" : "s"}. Could not share: ${failedNames.join(", ")}.` : `Shared ${count} tab${count === 1 ? "" : "s"} with Ugronith.`);
      setPickerOpen(false); await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not share selected tabs."); }
    finally { setBusy(false); }
  };
  const toggleTab = (id: number) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : current.length < 8 ? [...current, id] : current);
  const openSettings = () => chrome.runtime.openOptionsPage();
  return <main className="popup">
    <header className="brand"><span className="brand-mark">U</span><div><strong>Ugronith</strong><small>Browser Intelligence</small></div><span className={`status-dot ${state?.nativeConnected ? "online" : ""}`} title={state?.nativeConnected ? "Backend connected" : "Backend disconnected"}/></header>
    <section className="connection-card"><div className="card-title"><Link2 size={17}/><strong>Ugronith account</strong></div>
      {state?.paired ? <><p>Connected as <strong>{state.accountEmail || "your Ugronith account"}</strong>. The extension communicates directly with Ugronith.</p><button className="secondary full" onClick={() => void disconnect()} disabled={busy}><Unplug size={16}/> Disconnect account</button></> : <div><p>Connect using your existing Ugronith account. Sign in and approve this browser in the secure Ugronith page.</p><button className="primary full" onClick={() => void pair()} disabled={busy}><Link2 size={16}/>{busy ? "Waiting for authorization…" : "Connect to Ugronith"}</button></div>}
    </section>
    <section className="page-card"><div className="card-title"><BookOpen size={17}/><strong>Share browser tabs</strong></div><p>Choose one or more websites. Page content is read only after you press Share.</p><div className="actions"><button className="secondary" onClick={authorize} disabled={busy}><Check size={15}/> Authorize site</button><button className="secondary" onClick={readPage} disabled={busy || !state?.paired || !state?.permissions.pageReading}><ArrowUpRight size={15}/> Share page</button></div><button className="secondary full" onClick={() => void openTabPicker()} disabled={busy || !state?.paired || !state?.permissions.pageReading}><Layers3 size={15}/> Choose tabs…</button>{pickerOpen && <div className="tab-picker"><div className="tab-picker-actions"><strong>{selectedIds.length} selected · up to 8</strong><button onClick={() => setSelectedIds(tabs.flatMap((tab) => tab.id === undefined ? [] : [tab.id]).slice(0, 8))}>Select all</button><button onClick={() => setSelectedIds([])}>Deselect all</button></div><div className="tab-list">{tabs.map((tab) => { const id = tab.id!; let domain = "Website"; try { domain = new URL(tab.url!).hostname; } catch { /* Ineligible URLs were filtered above. */ } return <label className="tab-item" key={id}><input type="checkbox" checked={selectedIds.includes(id)} onChange={() => toggleTab(id)} disabled={!selectedIds.includes(id) && selectedIds.length >= 8}/>{tab.favIconUrl ? <img src={tab.favIconUrl} alt=""/> : <span className="tab-favicon">•</span>}<span className="tab-details"><strong>{tab.title || domain}</strong><small>{domain}</small></span></label>; })}</div><div className="actions"><button className="secondary" onClick={() => setPickerOpen(false)} disabled={busy}>Cancel</button><button className="primary" onClick={() => void shareChosenTabs()} disabled={busy || !selectedIds.length}>{busy ? "Sharing…" : `Share ${selectedIds.length} tab${selectedIds.length === 1 ? "" : "s"}`}</button></div></div>}{/* Existing highlighted-tab sharing remains available for compatibility. */}<button className="text-button full" onClick={() => void readSelectedTabs()} disabled={busy || !state?.paired || !state?.permissions.pageReading}>Share Chrome-highlighted tabs</button></section>
    {message && <p className={`notice ${message.includes("Could not") || message.includes("not available") || message.includes("Enable") ? "error" : ""}`}><CircleAlert size={15}/>{message}</p>}
    <footer><span>Page Reading {state?.permissions.pageReading ? "on" : "off"}</span><button className="settings-link" onClick={openSettings}><Settings2 size={15}/> Settings</button></footer>
  </main>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><Popup/></React.StrictMode>);

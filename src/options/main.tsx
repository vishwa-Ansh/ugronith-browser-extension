import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ShieldCheck, Monitor, RotateCw } from "lucide-react";
import "../ui.css";
import { DEFAULT_PERMISSIONS, type ExtensionState, type PermissionName } from "../shared/protocol";

const labels: Array<[PermissionName, string, string]> = [
  ["pageReading", "Page Reading", "Share visible text, headings and links from a website you authorized."],
  ["tabAccess", "Tab Access", "List tabs only after you grant Chrome tab permission."],
  ["imageAccess", "Image Discovery", "Find image URLs and metadata on the authorized page."],
  ["videoInspection", "Video Inspection", "Read public metadata and captions exposed by the page."],
  ["screenshots", "Screenshot Capture", "Capture the active authorized tab when requested."],
  ["navigation", "Browser Navigation", "Let Ugronith open a URL or switch to a tab with your approval."],
  ["interaction", "Element Interaction", "Allow validated clicks and form filling. Sensitive submissions need confirmation."],
  ["downloads", "Downloads", "Allow individually approved downloads from authorized pages."],
];

function Options() {
  const [state, setState] = useState<ExtensionState | null>(null);
  const [apiBaseUrl, setApiBaseUrl] = useState("http://localhost:4000");
  const [notice, setNotice] = useState("");
  const load = async () => {
    const next = await chrome.runtime.sendMessage({ type: "UBI_GET_STATE" }) as ExtensionState;
    setState(next);
    setApiBaseUrl(next.apiBaseUrl);
  };
  useEffect(() => { void load(); }, []);
  const saveApiBase = async () => {
    try {
      const apiOrigin = new URL(apiBaseUrl).origin;
      const allowed = await chrome.permissions.request({ origins: [`${apiOrigin}/*`] });
      if (!allowed) throw new Error("Chrome did not grant access to the Ugronith API.");
      const result = await chrome.runtime.sendMessage({ type: "UBI_SAVE_API_BASE", apiBaseUrl }) as { ok: boolean; apiBaseUrl?: string; error?: string };
      if (!result.ok || !result.apiBaseUrl) throw new Error(result.error ?? "Could not save the API address.");
      setApiBaseUrl(result.apiBaseUrl);
      setNotice("Ugronith API address saved.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not save the API address."); }
  };
  const toggle = async (permission: PermissionName, enabled: boolean) => {
    try {
      const result = await chrome.runtime.sendMessage({ type: "UBI_SET_PERMISSION", permission, enabled }) as { ok: boolean; permissions?: ExtensionState["permissions"]; error?: string };
      if (!result.ok) throw new Error(result.error ?? "Chrome permission was not granted.");
      if (result.permissions && state) setState({ ...state, permissions: result.permissions });
      setNotice(`${permission} permission ${enabled ? "enabled" : "disabled"}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update this permission.");
    }
  };
  const revokeOrigin = async (origin: string) => {
    const url = new URL(origin);
    await chrome.permissions.remove({ origins: [`${url.protocol}//${url.host}/*`] });
    const authorizedOrigins = (state?.authorizedOrigins ?? []).filter((item) => item !== origin);
    await chrome.storage.local.set({ authorizedOrigins });
    if (state) setState({ ...state, authorizedOrigins });
    setNotice(`Access removed for ${origin}.`);
  };
  return <main className="options"><header className="options-header"><span className="brand-mark large">U</span><div><p>UGRONITH BROWSER INTELLIGENCE</p><h1>Extension settings</h1><span>Manage the websites and browser capabilities shared with Ugronith Desktop.</span></div></header>
    <section className="settings-panel"><h2><Monitor size={19}/> Desktop connection</h2><div className="setting-row"><div><strong>Status</strong><p>{state?.nativeConnected ? "Connected" : "Disconnected"}</p></div><span className={`pill ${state?.nativeConnected ? "good" : ""}`}>{state?.nativeConnected ? "Connected" : "Offline"}</span></div><div className="setting-row"><div><strong>Last connection</strong><p>{state?.lastConnectedAt ? new Date(state.lastConnectedAt).toLocaleString() : "No connection recorded"}</p></div><button className="icon-button" onClick={() => void load()} aria-label="Refresh connection status"><RotateCw size={16}/></button></div><label className="code-label">Ugronith API origin<input value={apiBaseUrl} onChange={(event) => setApiBaseUrl(event.target.value)} placeholder="https://api.ugronith.example" spellCheck={false}/></label><button className="secondary full" onClick={() => void saveApiBase()}>Save API address</button></section>
      <section className="settings-panel"><h2><ShieldCheck size={19}/> Permissions</h2><p className="panel-intro">Capabilities start disabled. Chrome permission grants and these Ugronith controls are both required before access.</p>{labels.map(([id, title, description]) => <label className="permission-row" key={id}><span><strong>{title}</strong><small>{description}</small></span><input type="checkbox" checked={state?.permissions[id] ?? DEFAULT_PERMISSIONS[id]} onChange={(event) => void toggle(id, event.target.checked)} aria-label={title}/></label>)}</section>
    <section className="settings-panel"><h2>Authorized websites</h2><p className="panel-intro">Only origins explicitly authorized from the popup can be shared.</p>{state?.authorizedOrigins.length ? state.authorizedOrigins.map((origin) => <div className="setting-row" key={origin}><strong>{origin}</strong><button className="text-button" onClick={() => void revokeOrigin(origin)}>Remove</button></div>) : <p className="empty">No websites authorized.</p>}</section>
    {notice && <p className="notice"><ShieldCheck size={15}/>{notice}</p>}
    <footer className="privacy-note">UBI does not read browsing history, passwords, cookies or unrelated tabs.</footer>
  </main>;
}
createRoot(document.getElementById("root")!).render(<React.StrictMode><Options/></React.StrictMode>);

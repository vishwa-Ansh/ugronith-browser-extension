import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ShieldCheck, Monitor, RotateCw, Unplug, Link2 } from "lucide-react";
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
  const [notice, setNotice] = useState("");
  const load = async () => {
    const next = await chrome.runtime.sendMessage({ type: "UBI_GET_STATE" }) as ExtensionState;
    setState(next);
  };
  useEffect(() => { void load(); }, []);
  const connect = async () => {
    const result = await chrome.runtime.sendMessage({ type: state?.paired ? "UBI_CONNECT" : "UBI_PAIR" }) as { ok?: boolean; error?: string };
    if (!result?.ok) setNotice(result?.error ?? "Could not connect to Ugronith."); else { setNotice("Browser connection verified by Ugronith."); await load(); }
  };
  const disconnect = async () => {
    const result = await chrome.runtime.sendMessage({ type: "UBI_DISCONNECT" }) as { ok?: boolean; error?: string };
    if (!result?.ok) setNotice(result?.error ?? "Could not disconnect."); else { setNotice("Browser disconnected."); await load(); }
  };
  const setAllSitesAccess = async (enabled: boolean) => {
    try {
      const broadOrigins = ["http://*/*", "https://*/*"];
      if (enabled) {
        if (!(await chrome.permissions.request({ permissions: ["scripting"], origins: broadOrigins }))) throw new Error("Chrome did not grant website access.");
      } else {
        await chrome.permissions.remove({ origins: broadOrigins });
        for (const origin of state?.authorizedOrigins ?? []) { const url = new URL(origin); await chrome.permissions.remove({ origins: [`${url.protocol}//${url.host}/*`] }); }
      }
      const result = await chrome.runtime.sendMessage({ type: "UBI_SET_ALL_SITES_ACCESS", enabled }) as { ok?: boolean; allSitesAccess?: boolean; error?: string };
      if (!result.ok) throw new Error(result.error ?? "Could not change website access.");
      if (state) setState({ ...state, allSitesAccess: result.allSitesAccess === true, authorizedOrigins: result.allSitesAccess ? state.authorizedOrigins : [] });
      setNotice(enabled ? "Chrome website access granted. Page content is still shared only when you choose Share." : "Website access revoked.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not change website access."); }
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
  return <main className="options"><header className="options-header"><span className="brand-mark large">U</span><div><p>UGRONITH BROWSER INTELLIGENCE</p><h1>Extension settings</h1><span>Manage the websites and browser capabilities shared with Ugronith.</span></div></header>
    <section className="settings-panel"><h2><Monitor size={19}/> Ugronith connection</h2><div className="setting-row"><div><strong>Status</strong><p>{state?.nativeConnected ? "Connected to backend" : "Disconnected"}</p>{!state?.nativeConnected && state?.nativeError && <small className="native-error">{state.nativeError}</small>}</div><span className={`pill ${state?.nativeConnected ? "good" : ""}`}>{state?.nativeConnected ? "Connected" : "Offline"}</span></div><div className="setting-row"><div><strong>Last heartbeat</strong><p>{state?.lastConnectedAt ? new Date(state.lastConnectedAt).toLocaleString() : "No connection recorded"}</p></div><button className="icon-button" onClick={() => void load()} aria-label="Refresh connection status"><RotateCw size={16}/></button></div><div className="actions"><button className="secondary" onClick={() => void connect()}><Link2 size={15}/>{state?.paired ? "Reconnect" : "Connect Browser"}</button>{state?.paired && <button className="secondary" onClick={() => void disconnect()}><Unplug size={15}/>Disconnect</button>}</div></section>
      <section className="settings-panel"><h2><ShieldCheck size={19}/> Permissions</h2><p className="panel-intro">Capabilities start disabled. Chrome permission grants and these Ugronith controls are both required before access.</p>{labels.map(([id, title, description]) => <label className="permission-row" key={id}><span><strong>{title}</strong><small>{description}</small></span><input type="checkbox" checked={state?.permissions[id] ?? DEFAULT_PERMISSIONS[id]} onChange={(event) => void toggle(id, event.target.checked)} aria-label={title}/></label>)}</section>
    <section className="settings-panel"><h2>Website access</h2><p className="panel-intro">Grant Chrome access once for all HTTP and HTTPS websites, or authorize sites individually from the extension popup. Ugronith reads a page only after you choose Share.</p><div className="setting-row"><div><strong>All websites</strong><p>{state?.allSitesAccess ? "Chrome website access granted" : "Grant access through a Chrome permission prompt"}</p></div><button className="text-button" onClick={() => void setAllSitesAccess(!state?.allSitesAccess)}>{state?.allSitesAccess ? "Revoke" : "Grant access"}</button></div>{state?.authorizedOrigins.length ? <><p className="panel-intro">Individually authorized websites</p>{state.authorizedOrigins.map((origin) => <div className="setting-row" key={origin}><strong>{origin}</strong><button className="text-button" onClick={() => void revokeOrigin(origin)}>Remove</button></div>)}</> : null}</section>
    {notice && <p className="notice"><ShieldCheck size={15}/>{notice}</p>}
    <footer className="privacy-note">UBI does not read browsing history, passwords, cookies or unrelated tabs.</footer>
  </main>;
}
createRoot(document.getElementById("root")!).render(<React.StrictMode><Options/></React.StrictMode>);

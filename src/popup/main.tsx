import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUpRight, BookOpen, Check, CircleAlert, Link2, Settings2, Unplug } from "lucide-react";
import "../ui.css";
import type { ExtensionState } from "../shared/protocol";

function Popup() {
  const [state, setState] = useState<ExtensionState | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const refresh = async () => setState(await chrome.runtime.sendMessage({ type: "UBI_GET_STATE" }) as ExtensionState);
  useEffect(() => { void refresh(); const timer = setInterval(() => void refresh(), 2500); return () => clearInterval(timer); }, []);
  const connect = async () => {
    setBusy(true); setMessage("");
    try { const result = await chrome.runtime.sendMessage({ type: "UBI_CONNECT", pairingCode: code }) as { ok: boolean; error?: string }; if (!result.ok) throw new Error(result.error); setCode(""); setMessage("Connected to Ugronith Desktop."); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not connect."); }
    finally { setBusy(false); }
  };
  const authorize = async () => {
    setBusy(true); setMessage("");
    try { const result = await chrome.runtime.sendMessage({ type: "UBI_AUTHORIZE_ACTIVE_ORIGIN" }) as { ok: boolean; origin?: string; error?: string }; if (!result.ok) throw new Error(result.error); setMessage(`Authorized ${result.origin} for this extension.`); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not authorize this page."); }
    finally { setBusy(false); }
  };
  const readPage = async () => {
    setBusy(true); setMessage("");
    try { const result = await chrome.runtime.sendMessage({ type: "UBI_READ_ACTIVE_PAGE" }) as { ok: boolean; error?: string }; if (!result.ok) throw new Error(result.error); setMessage("Page content shared with Ugronith Desktop."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not read this page."); }
    finally { setBusy(false); }
  };
  const disconnect = async () => { await chrome.runtime.sendMessage({ type: "UBI_DISCONNECT" }); await refresh(); };
  const openSettings = () => chrome.runtime.openOptionsPage();
  return <main className="popup">
    <header className="brand"><span className="brand-mark">U</span><div><strong>Ugronith</strong><small>Browser Intelligence</small></div><span className={`status-dot ${state?.nativeConnected ? "online" : ""}`} title={state?.nativeConnected ? "Desktop connected" : "Desktop disconnected"}/></header>
    <section className="connection-card"><div className="card-title"><Link2 size={17}/><strong>Desktop connection</strong></div><p>{state?.nativeConnected ? "Secure Native Messaging channel is open." : "Open Ugronith Desktop, then pair this extension."}</p>
      {!state?.paired && <label className="code-label">Pairing code<input value={code} onChange={(event) => setCode(event.target.value)} placeholder="Enter code from Desktop" maxLength={12} autoComplete="one-time-code"/></label>}
      <button className="primary" onClick={state?.paired ? disconnect : connect} disabled={busy || (!state?.paired && !code.trim())}>{state?.paired ? <><Unplug size={16}/> Disconnect</> : <><Link2 size={16}/> Pair with Desktop</>}</button>
    </section>
    <section className="page-card"><div className="card-title"><BookOpen size={17}/><strong>Current page</strong></div><p>Only the active page is shared after you authorize its website.</p><div className="actions"><button className="secondary" onClick={authorize} disabled={busy}><Check size={15}/> Authorize site</button><button className="secondary" onClick={readPage} disabled={busy || !state?.paired || !state?.permissions.pageReading}><ArrowUpRight size={15}/> Share page</button></div></section>
    {message && <p className={`notice ${message.includes("Could not") || message.includes("not available") || message.includes("Enable") ? "error" : ""}`}><CircleAlert size={15}/>{message}</p>}
    <footer><span>Page Reading {state?.permissions.pageReading ? "on" : "off"}</span><button className="settings-link" onClick={openSettings}><Settings2 size={15}/> Settings</button></footer>
  </main>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><Popup/></React.StrictMode>);

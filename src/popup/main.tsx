import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUpRight, BookOpen, Check, CircleAlert, Link2, Settings2, Unplug } from "lucide-react";
import "../ui.css";
import type { ExtensionState } from "../shared/protocol";

function Popup() {
  const [state, setState] = useState<ExtensionState | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const refresh = async () => setState(await chrome.runtime.sendMessage({ type: "UBI_GET_STATE" }) as ExtensionState);
  useEffect(() => { void refresh(); const timer = setInterval(() => void refresh(), 2500); return () => clearInterval(timer); }, []);
  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      const apiOrigin = new URL(state?.apiBaseUrl ?? "http://localhost:4000").origin;
      const allowed = await chrome.permissions.request({ origins: [`${apiOrigin}/*`] });
      if (!allowed) throw new Error("Chrome did not grant access to the Ugronith API.");
      const result = await chrome.runtime.sendMessage({ type: "UBI_SIGN_IN", email, password, apiBaseUrl: state?.apiBaseUrl ?? "http://localhost:4000" }) as { ok: boolean; error?: string };
      if (!result.ok) throw new Error(result.error ?? "Could not connect Ugronith Desktop.");
      setPassword(""); setMessage("Connected. This account stays connected until you sign out."); await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not sign in to Ugronith."); }
    finally { setBusy(false); }
  };
  const disconnect = async () => {
    setBusy(true); setMessage("");
    try { await chrome.runtime.sendMessage({ type: "UBI_DISCONNECT" }); setState((current) => current ? { ...current, paired: false, nativeConnected: false, accountEmail: undefined } : current); setMessage("Signed out from this browser extension."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not disconnect."); }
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
  const openSettings = () => chrome.runtime.openOptionsPage();
  return <main className="popup">
    <header className="brand"><span className="brand-mark">U</span><div><strong>Ugronith</strong><small>Browser Intelligence</small></div><span className={`status-dot ${state?.nativeConnected ? "online" : ""}`} title={state?.nativeConnected ? "Desktop connected" : "Desktop disconnected"}/></header>
    <section className="connection-card"><div className="card-title"><Link2 size={17}/><strong>Ugronith account</strong></div>
      {state?.paired ? <><p>Signed in as <strong>{state.accountEmail || "your Ugronith account"}</strong>. Desktop reconnects automatically while this account stays signed in.</p><button className="secondary full" onClick={() => void disconnect()} disabled={busy}><Unplug size={16}/> Sign out</button></> : <form onSubmit={signIn} className="sign-in-form"><p>Sign in with the same Ugronith account you use on Web or Desktop.</p><label className="code-label">Email<input value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="username" required maxLength={254}/></label><label className="code-label">Password<input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" required maxLength={128}/></label><button className="primary" type="submit" disabled={busy || !email || !password}><Link2 size={16}/>{busy ? "Connecting…" : "Sign in and connect"}</button></form>}
    </section>
    <section className="page-card"><div className="card-title"><BookOpen size={17}/><strong>Current page</strong></div><p>Only the active page is shared after you authorize its website.</p><div className="actions"><button className="secondary" onClick={authorize} disabled={busy}><Check size={15}/> Authorize site</button><button className="secondary" onClick={readPage} disabled={busy || !state?.paired || !state?.permissions.pageReading}><ArrowUpRight size={15}/> Share page</button></div></section>
    {message && <p className={`notice ${message.includes("Could not") || message.includes("not available") || message.includes("Enable") ? "error" : ""}`}><CircleAlert size={15}/>{message}</p>}
    <footer><span>Page Reading {state?.permissions.pageReading ? "on" : "off"}</span><button className="settings-link" onClick={openSettings}><Settings2 size={15}/> Settings</button></footer>
  </main>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><Popup/></React.StrictMode>);

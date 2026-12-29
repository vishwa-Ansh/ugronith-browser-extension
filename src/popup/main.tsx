import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUp, Check, ChevronDown, Copy, FileUp, FolderOpen, Globe2, Menu, MessageSquarePlus, MoreHorizontal, Pencil, Plus, Search, Settings2, Square, Trash2, X } from "lucide-react";
import "../ui.css";
import type { ExtensionState } from "../shared/protocol";
import { API_BASE_URL, CHAT_ENDPOINT, WEB_BASE_URL } from "../shared/config";
import { AccountProfile, Conversation, ChatMessage, Project, addAccountProjectDocument, cancelBrowserTask, createAccountConversation, createAccountProject, decideBrowserTask, deleteAccountConversation, deleteAccountProject, getAccountProfile, getAccountProject, loadAccountConversation, loadConversations, listAccountConversations, listAccountProjects, moveAccountConversation, removeAccountProjectDocument, saveConversations, streamChat, updateAccountConversation, updateAccountProfile, updateAccountProject, type AgentToolEvent, type BrowserTaskView } from "../shared/chat";

const newConversation = (): Conversation => ({ id: crypto.randomUUID(), title: "New chat", messages: [], createdAt: Date.now(), updatedAt: Date.now() });
type BrowserPage = { tabId: string; title: string; url: string; text: string; selectedText: string; selectionOnly?: boolean };
type AgentTool = { id: string; name: string; description: string; server: string };
type InstalledPlugin = { id: string; name: string; manifestUrl: string; installed: boolean; enabled: boolean };
const PLUGINS_KEY = "Ugronith-plugins-v1";

function tableCells(line: string): string[] | null {
  if (!line.includes("|")) return null;
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function MarkdownText({ content }: { content: string }) {
  const lines = content.split("\n");
  const rows: React.ReactNode[] = [];
  const inline = (value: string) => value.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g).map((token, tokenIndex) => {
    if (token.startsWith("`")) return <code key={tokenIndex}>{token.slice(1, -1)}</code>;
    if (token.startsWith("**")) return <strong key={tokenIndex}>{token.slice(2, -2)}</strong>;
    const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (link) return <a key={tokenIndex} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>;
    return token;
  });
  for (let index = 0; index < lines.length;) {
    const cells = tableCells(lines[index] ?? "");
    const separator = tableCells(lines[index + 1] ?? "");
    if (cells && separator && separator.length === cells.length && separator.every((cell) => /^:?-{3,}:?$/.test(cell))) {
      const body: string[][] = [];
      index += 2;
      while (index < lines.length && tableCells(lines[index] ?? "")) { body.push(tableCells(lines[index]!)!); index += 1; }
      rows.push(<div className="markdown-table-scroll" key={`table-${index}`}><table><thead><tr>{cells.map((cell, cellIndex) => <th key={cellIndex}>{inline(cell)}</th>)}</tr></thead><tbody>{body.map((row, rowIndex) => <tr key={rowIndex}>{cells.map((_, cellIndex) => <td key={cellIndex}>{inline(row[cellIndex] ?? "")}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    const line = lines[index] ?? "";
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) rows.push(<h3 key={index}>{inline(heading[2]!)}</h3>);
    else if (/^\s*[-*+]\s+/.test(line)) rows.push(<div className="md-list" key={index}>• {inline(line.replace(/^\s*[-*+]\s+/, ""))}</div>);
    else if (/^\s*\d+[.)]\s+/.test(line)) rows.push(<div className="md-list" key={index}>{inline(line.trim())}</div>);
    else if (line.trim()) rows.push(<p key={index}>{inline(line)}</p>);
    else rows.push(<br key={index}/>);
    index += 1;
  }
  return <>{rows}</>;
}

function Markdown({ content }: { content: string }) {
  const blocks = content.split(/```([^\n`]*)\n([\s\S]*?)```/g);
  return <div className="markdown">{blocks.map((part, index) => {
    if (index % 3 === 1) return null;
    if (index % 3 === 2) {
      const language = blocks[index - 1]?.trim().toLowerCase() ?? "";
      const highlighted = part.split(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|#[^\n]*|\b(?:const|let|var|function|return|if|else|for|while|class|import|from|export|async|await|def|print|True|False|None|new|throw|try|catch)\b|\b\d+(?:\.\d+)?\b)/g).map((token, tokenIndex) => {
        const kind = /^(?:"|'|`)/.test(token) ? "string" : /^(?:\/\/|#)/.test(token) ? "comment" : /^\d/.test(token) ? "number" : /^(?:const|let|var|function|return|if|else|for|while|class|import|from|export|async|await|def|print|True|False|None|new|throw|try|catch)$/.test(token) ? "keyword" : "";
        return kind ? <span className={`syntax-${kind}`} key={tokenIndex}>{token}</span> : token;
      });
      return <pre className="code-block" key={index}><div className="code-head"><span>{language || "code"}</span><button title="Copy code" onClick={() => void navigator.clipboard.writeText(part)}><Copy size={12}/></button></div><code>{highlighted}</code></pre>;
    }
    return <MarkdownText content={part} key={index}/>;
  })}</div>;
}

function ChatPopup() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const conversationsRef = useRef<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [state, setState] = useState<ExtensionState | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [sidebar, setSidebar] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tabs, setTabs] = useState<chrome.tabs.Tab[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [webSearch, setWebSearch] = useState(true);
  const [responseStyle, setResponseStyle] = useState<"concise" | "balanced" | "detailed">("balanced");
  const [themeMode, setThemeMode] = useState<"system" | "light" | "dark">("system");
  const [agentMode, setAgentMode] = useState(false);
  const [developerModeEnabled, setDeveloperModeEnabled] = useState(false);
  const [agentTools, setAgentTools] = useState<AgentTool[]>([]);
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projectDetail, setProjectDetail] = useState<Project | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [agentToolsOpen, setAgentToolsOpen] = useState(false);
  const [agentToolsLoading, setAgentToolsLoading] = useState(false);
  const [model, setModel] = useState("ugronith");
  const [pageContext, setPageContext] = useState<BrowserPage[]>([]);
  const [files, setFiles] = useState<Array<{ name: string; content: string }>>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const projectFileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const active = conversations.find((item) => item.id === activeId) ?? null;

  useEffect(() => {
    void (async () => {
      const [{ conversations: saved, activeId: id }, next] = await Promise.all([loadConversations(), chrome.runtime.sendMessage({ type: "UBI_GET_STATE" })]);
      const extensionState = next as ExtensionState;
      setState(extensionState);
      let combined = saved;
      if (extensionState.paired) {
        try {
          const remote = await listAccountConversations();
          const remoteProjects = await listAccountProjects();
          setProjects(remoteProjects);
          const account = await getAccountProfile();
          setProfile(account ?? null);
          setDeveloperModeEnabled(account?.developerModeEnabled === true);
          combined = [...saved];
          for (const item of remote) {
            const existing = combined.findIndex((conversation) => conversation.remoteId === item.remoteId);
            if (existing >= 0) combined[existing] = { ...combined[existing]!, ...item };
            else combined.push({ ...item, id: `account:${item.remoteId}`, messages: [] });
          }
        } catch (error) { setNotice(error instanceof Error ? `Could not sync account history: ${error.message}` : "Could not sync account history."); }
      }
      conversationsRef.current = combined;
      setConversations(combined);
      const nextActiveId = id && combined.some((item) => item.id === id) ? id : combined[0]?.id ?? null;
      setActiveId(nextActiveId);
      setActiveProjectId(combined.find((item) => item.id === nextActiveId)?.projectId ?? null);
    })();
    void chrome.storage.local.get(["chatModel", "chatWebSearch", "chatTheme", "chatResponseStyle", PLUGINS_KEY]).then((saved) => { if (typeof saved.chatModel === "string") setModel(saved.chatModel); if (typeof saved.chatWebSearch === "boolean") setWebSearch(saved.chatWebSearch); if (saved.chatResponseStyle === "concise" || saved.chatResponseStyle === "balanced" || saved.chatResponseStyle === "detailed") setResponseStyle(saved.chatResponseStyle); if (saved.chatTheme === "light" || saved.chatTheme === "dark" || saved.chatTheme === "system") { setThemeMode(saved.chatTheme); document.documentElement.dataset.extensionTheme = saved.chatTheme; } if (Array.isArray(saved[PLUGINS_KEY])) setPlugins(saved[PLUGINS_KEY] as InstalledPlugin[]); });
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>) => { if (changes.chatConversations) { const next = (changes.chatConversations.newValue as Conversation[]) ?? []; conversationsRef.current = next; setConversations(next); } };
    chrome.storage.onChanged.addListener(onStorage);
    return () => { chrome.storage.onChanged.removeListener(onStorage); abortRef.current?.abort(); };
  }, []);

  const persist = (items: Conversation[], id = activeId) => { conversationsRef.current = items; setConversations(items); void saveConversations(items, id); };
  const chooseConversation = (id: string) => { const target = conversationsRef.current.find((item) => item.id === id); setActiveId(id); setActiveProjectId(target?.projectId ?? null); void saveConversations(conversationsRef.current, id); setSidebar(false); if (target?.remoteId && !target.messages.length) void loadAccountConversation(target.remoteId).then((messages) => updateConversation(target.id, (item) => ({ ...item, messages }))).catch((error) => setNotice(error instanceof Error ? error.message : "Could not load the account conversation.")); };
  const startNew = () => { const item = { ...newConversation(), projectId: activeProjectId ?? undefined }; const next = [item, ...conversationsRef.current]; persist(next, item.id); setDraft(""); setPageContext([]); setFiles([]); setSidebar(false); };
  const updateConversation = (id: string, fn: (item: Conversation) => Conversation) => persist(conversationsRef.current.map((item) => item.id === id ? fn(item) : item));
  const renameConversation = (item: Conversation) => { const title = window.prompt("Rename conversation", item.title); if (title?.trim()) { const normalized = title.trim().slice(0, 80); updateConversation(item.id, (current) => ({ ...current, title: normalized, updatedAt: Date.now() })); if (item.remoteId) void updateAccountConversation(item.remoteId, normalized).catch((error) => setNotice(error instanceof Error ? error.message : "Could not rename synced conversation.")); } };
  const deleteConversation = (item: Conversation) => { if (!window.confirm(`Delete “${item.title}”?`)) return; const next = conversationsRef.current.filter((entry) => entry.id !== item.id); const id = activeId === item.id ? next[0]?.id ?? null : activeId; persist(next, id); if (item.remoteId) void deleteAccountConversation(item.remoteId).catch((error) => setNotice(error instanceof Error ? error.message : "Could not delete synced conversation.")); };
  const selectProject = async (projectId: string | null) => {
    setActiveProjectId(projectId);
    if (active) {
      updateConversation(active.id, (item) => ({ ...item, projectId: projectId ?? undefined }));
      if (active.remoteId) try { await moveAccountConversation(active.remoteId, projectId); } catch (error) { setNotice(error instanceof Error ? error.message : "Could not move this conversation."); }
    }
  };
  const makeProject = async () => {
    const name = window.prompt("Project name");
    if (!name?.trim()) return;
    try { const project = await createAccountProject({ name: name.trim(), description: "", instructions: "" }); if (project) { setProjects((current) => [project, ...current]); setProjectDetail(project); await selectProject(project.id); } }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not create project."); }
  };
  const openProject = async (project: Project) => {
    setProjectDetail(project);
    try { setProjectDetail(await getAccountProject(project.id) ?? project); } catch (error) { setNotice(error instanceof Error ? error.message : "Could not load project details."); }
  };
  const editProjectInstructions = async () => {
    if (!projectDetail) return;
    const instructions = window.prompt("Project instructions", projectDetail.instructions ?? "");
    if (instructions === null) return;
    const next = { ...projectDetail, instructions };
    try { await updateAccountProject(next); setProjectDetail(next); setProjects((current) => current.map((project) => project.id === next.id ? next : project)); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not update project instructions."); }
  };
  const removeProject = async (project: Project) => {
    if (!window.confirm(`Delete project “${project.name}” and its documents?`)) return;
    try { await deleteAccountProject(project.id); setProjects((current) => current.filter((item) => item.id !== project.id)); setProjectDetail(null); if (activeProjectId === project.id) await selectProject(null); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not delete project."); }
  };
  const attachProjectDocument = async (file?: File) => {
    if (!file || !projectDetail) return;
    if (file.size > 1_000_000) { setNotice("Project documents must be 1 MB or smaller."); return; }
    try { await addAccountProjectDocument(projectDetail.id, file.name, (await file.text()).slice(0, 40_000)); setProjectDetail(await getAccountProject(projectDetail.id) ?? projectDetail); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not add project document."); }
  };
  const editProfileName = async () => {
    if (!profile) return;
    const name = window.prompt("Profile name", profile.name);
    if (!name?.trim()) return;
    try { setProfile(await updateAccountProfile(name.trim()) ?? profile); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not update your profile."); }
  };
  const disconnectAccount = async () => {
    try { await chrome.runtime.sendMessage({ type: "UBI_DISCONNECT" }); setState((current) => current ? { ...current, paired: false, nativeConnected: false, accountEmail: undefined } : current); setProfile(null); setAccountOpen(false); setProjects([]); setNotice("Disconnected this browser from Ugronith."); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not disconnect the account."); }
  };
  const updateBrowserTask = (messageId: string, task: BrowserTaskView) => {
    if (!activeId) return;
    updateConversation(activeId, (conversation) => ({ ...conversation, messages: conversation.messages.map((message) => message.id === messageId ? { ...message, browserTask: task } : message) }));
  };
  const decideBrowserStep = async (messageId: string, task: BrowserTaskView, stepIndex: number, approved: boolean) => {
    try { updateBrowserTask(messageId, await decideBrowserTask(task.taskId, stepIndex, approved)); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not update browser action approval."); }
  };
  const stopBrowserTask = async (messageId: string, task: BrowserTaskView) => {
    try { updateBrowserTask(messageId, await cancelBrowserTask(task.taskId)); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not cancel browser task."); }
  };

  const readPage = async (selectionOnly = false) => {
    setNotice("");
    try {
      if (!state?.paired) throw new Error("Connect this extension to your Ugronith account first.");
      if (!state.permissions.pageReading) throw new Error("Enable Page Reading in Settings first.");
      const result = await chrome.runtime.sendMessage({ type: "UBI_READ_ACTIVE_PAGE" }) as { ok: boolean; error?: string; page?: BrowserPage };
      if (!result.ok || !result.page) throw new Error(result.error ?? "Could not read this page.");
      setPageContext([selectionOnly && result.page.selectedText ? { ...result.page, text: result.page.selectedText, selectionOnly: true } : result.page]);
      setNotice(selectionOnly ? "Selected text added as context." : "Page added as context.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not read this page."); }
  };
  const openTabPicker = async () => {
    try {
      if (!(await chrome.permissions.request({ permissions: ["tabs"] }))) throw new Error("Allow tab access to choose tabs to share.");
      const open = await chrome.tabs.query({ currentWindow: true });
      setTabs([...new Map(open.filter((tab) => tab.id !== undefined && /^https?:\/\//i.test(tab.url ?? "")).map((tab) => [tab.id, tab])).values()]);
      setSelectedIds([]); setPickerOpen(true);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not load open tabs."); }
  };
  const shareChosenTabs = async () => {
    if (!selectedIds.length) return;
    try {
      const result = await chrome.runtime.sendMessage({ type: "UBI_SHARE_TABS", tabIds: selectedIds }) as { ok: boolean; pages?: BrowserPage[]; errors?: Array<{ message: string }>; error?: string };
      if (!result.ok) throw new Error(result.error ?? "Could not share selected tabs.");
      if (result.pages?.length) { setPageContext(result.pages); setNotice(`${result.pages.length} shared page${result.pages.length === 1 ? "" : "s"} added to chat context.`); }
      else setNotice(`Shared ${result.pages?.length ?? 0} tabs with Ugronith.`);
      setPickerOpen(false);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not share selected tabs."); }
  };
  const handleFiles = async (list: FileList | null) => {
    if (!list) return;
    const next: Array<{ name: string; content: string }> = [];
    for (const file of Array.from(list).slice(0, 5)) {
      if (file.type.startsWith("image/")) { setNotice("The configured chat API accepts text attachments only. This image was not sent."); continue; }
      if (file.size > 1_000_000) { setNotice(`${file.name} is larger than the 1 MB attachment limit.`); continue; }
      try { next.push({ name: file.name, content: (await file.text()).slice(0, 40_000) }); }
      catch { setNotice(`Could not read ${file.name}.`); }
    }
    setFiles((current) => [...current, ...next].slice(0, 5));
  };
  const loadAgentTools = async (pluginSource = plugins) => {
    setAgentToolsLoading(true);
    try {
      const origin = new URL(API_BASE_URL).origin;
      if (!(await chrome.permissions.contains({ origins: [`${origin}/*`] })) && !(await chrome.permissions.request({ origins: [`${origin}/*`] }))) throw new Error("Chrome access to the Ugronith API was not granted.");
      const pluginServers = pluginSource.filter((plugin) => plugin.installed && plugin.enabled).map((plugin) => plugin.manifestUrl);
      const response = await fetch(`${origin}/api/chat/tools`, pluginServers.length ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ servers: pluginServers }), cache: "no-store" } : { cache: "no-store" });
      const data = await response.json().catch(() => null) as { tools?: unknown; message?: string } | null;
      if (!response.ok) throw new Error(data?.message ?? `Agent tools returned ${response.status}.`);
      const available = Array.isArray(data?.tools) ? data.tools.filter((tool): tool is AgentTool => Boolean(tool && typeof tool === "object" && typeof (tool as AgentTool).id === "string" && typeof (tool as AgentTool).name === "string" && typeof (tool as AgentTool).description === "string" && typeof (tool as AgentTool).server === "string")) : [];
      setAgentTools(available);
      setSelectedTools((current) => current.filter((id) => available.some((tool) => tool.id === id)));
      setAgentToolsOpen(true);
      if (!available.length) setNotice("Agent mode is unavailable because the backend has no MCP tools configured.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not load agent tools."); }
    finally { setAgentToolsLoading(false); }
  };
  const addPlugin = async () => {
    const manifestUrl = window.prompt("Public HTTPS MCP server URL");
    if (!manifestUrl?.trim()) return;
    let parsed: URL;
    try { parsed = new URL(manifestUrl.trim()); } catch { setNotice("Enter a valid MCP server URL."); return; }
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname))) { setNotice("MCP servers must use HTTPS, except localhost during development."); return; }
    const item: InstalledPlugin = { id: crypto.randomUUID(), name: parsed.hostname, manifestUrl: parsed.toString(), installed: true, enabled: true };
    const next = [...plugins, item].slice(-20);
    setPlugins(next); await chrome.storage.local.set({ [PLUGINS_KEY]: next });
    await loadAgentTools(next);
  };
  const togglePlugin = async (id: string) => {
    const next = plugins.map((plugin) => plugin.id === id ? { ...plugin, enabled: !plugin.enabled } : plugin);
    setPlugins(next); await chrome.storage.local.set({ [PLUGINS_KEY]: next });
    setAgentTools([]); setSelectedTools([]);
    if (agentMode) await loadAgentTools(next);
  };
  const removePlugin = async (id: string) => {
    const next = plugins.filter((plugin) => plugin.id !== id);
    setPlugins(next); await chrome.storage.local.set({ [PLUGINS_KEY]: next });
    setAgentTools([]); setSelectedTools([]);
    if (agentMode) await loadAgentTools(next);
  };

  const send = async (override?: string, historyOverride?: ChatMessage[]) => {
    const content = (override ?? draft).trim();
    if (!content || busy) return;
    if (agentMode && !selectedTools.length) { setNotice("Choose at least one available agent tool before sending."); setAgentToolsOpen(true); return; }
    try {
      const chatOrigin = new URL(CHAT_ENDPOINT).origin;
      if (!(await chrome.permissions.contains({ origins: [`${chatOrigin}/*`] })) && !(await chrome.permissions.request({ origins: [`${chatOrigin}/*`] }))) throw new Error("Chrome access to the Ugronith chat service was not granted.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not connect to the chat service."); return; }
    let current = active ?? newConversation();
    if (!current.projectId && activeProjectId) current.projectId = activeProjectId;
    const attachments = files.map((file) => file.name);
    const fullContent = historyOverride ? content : `${content}${files.length ? `\n\n${files.map((file) => `### Attachment: ${file.name}\n\n${file.content}`).join("\n\n")}` : ""}${pageContext.length ? `\n\n${pageContext.map((page) => `### Browser context: ${page.title}\n${page.url}\n\n${page.text.slice(0, 12_000)}`).join("\n\n")}` : ""}`;
    const user: ChatMessage = { id: crypto.randomUUID(), role: "user", content: fullContent, createdAt: Date.now(), attachments };
    const assistant: ChatMessage = { id: crypto.randomUUID(), role: "assistant", content: "", createdAt: Date.now(), streaming: true };
    const baseMessages = historyOverride ?? current.messages;
    const history = [...baseMessages, user, assistant];
    const title = current.messages.length ? current.title : content.slice(0, 48) || "New chat";
    let accountSyncError = "";
    if (state?.paired && !current.remoteId) {
      try {
        const remoteId = await createAccountConversation(title, current.messages.filter((message) => !message.streaming).map(({ role, content: body }) => ({ role, content: body })), current.projectId ?? activeProjectId ?? undefined);
        if (remoteId) current = { ...current, remoteId };
      } catch (error) { accountSyncError = error instanceof Error ? `Account history is unavailable: ${error.message}` : "Account history is unavailable."; }
    }
    const started = { ...current, title, messages: history, updatedAt: Date.now() };
    const base = conversationsRef.current.some((item) => item.id === current.id) ? conversationsRef.current.map((item) => item.id === current.id ? started : item) : [started, ...conversationsRef.current];
    persist(base, current.id); setActiveId(current.id); setDraft(""); setFiles([]); setBusy(true); setNotice(accountSyncError);
    const controller = new AbortController(); abortRef.current = controller;
    try {
      const response = await streamChat({ model, webSearch, responseStyle, signal: controller.signal, conversationId: current.remoteId, agentMode, agentTools: selectedTools, agentServers: plugins.filter((plugin) => plugin.installed && plugin.enabled).map((plugin) => plugin.manifestUrl), developerModeEnabled, browserContext: pageContext.length ? pageContext.map((page) => ({ ...page, text: page.text.slice(0, 12_000) })) : undefined, messages: [...baseMessages, user].map(({ role, content: body }) => ({ role, content: body })), onToken: (value) => updateConversation(current.id, (item) => ({ ...item, messages: item.messages.map((message) => message.id === assistant.id ? { ...message, content: value } : message) })), onAgentEvent: (event) => updateConversation(current.id, (item) => ({ ...item, messages: item.messages.map((message) => message.id === assistant.id ? { ...message, toolEvents: [...(message.toolEvents ?? []), event] } : message) })), onImageResults: (results) => updateConversation(current.id, (item) => ({ ...item, messages: item.messages.map((message) => message.id === assistant.id ? { ...message, imageResults: results } : message) })), onBrowserTask: (task) => updateConversation(current.id, (item) => ({ ...item, messages: item.messages.map((message) => message.id === assistant.id ? { ...message, browserTask: task } : message) })) });
      updateConversation(current.id, (item) => ({ ...item, messages: item.messages.map((message) => message.id === assistant.id ? { ...message, content: response, streaming: false } : message), updatedAt: Date.now() }));
    } catch (error) {
      if (!controller.signal.aborted) { const message = error instanceof Error ? error.message : "Chat request failed."; updateConversation(current.id, (item) => ({ ...item, messages: item.messages.filter((entry) => entry.id !== assistant.id), updatedAt: Date.now() })); setNotice(message); }
      else updateConversation(current.id, (item) => ({ ...item, messages: item.messages.map((message) => message.id === assistant.id ? { ...message, streaming: false } : message) }));
    } finally { abortRef.current = null; setBusy(false); }
  };

  const editMessage = (message: ChatMessage) => { setDraft(message.content); updateConversation(active!.id, (item) => ({ ...item, messages: item.messages.slice(0, item.messages.findIndex((entry) => entry.id === message.id)) })); textarea.current?.focus(); };
  const regenerate = () => { if (!active) return; const messages = active.messages; let lastUserIndex = -1; for (let index = messages.length - 1; index >= 0; index -= 1) if (messages[index]?.role === "user") { lastUserIndex = index; break; } if (lastUserIndex < 0) return; const lastUser = messages[lastUserIndex]!; void send(lastUser.content, messages.slice(0, lastUserIndex)); };
  const filtered = conversations.filter((item) => item.title.toLowerCase().includes(search.toLowerCase()));
  const connect = async () => { setNotice(""); try { const origin = new URL(API_BASE_URL).origin; if (!(await chrome.permissions.request({ origins: [`${origin}/*`] }))) throw new Error("Chrome access is required to connect to Ugronith."); const result = await chrome.runtime.sendMessage({ type: "UBI_PAIR" }) as { ok: boolean; error?: string }; if (!result.ok) throw new Error(result.error); const nextState = await chrome.runtime.sendMessage({ type: "UBI_GET_STATE" }) as ExtensionState; setState(nextState); const [remote, remoteProjects, account] = await Promise.all([listAccountConversations(), listAccountProjects(), getAccountProfile()]); setProjects(remoteProjects); setProfile(account ?? null); setDeveloperModeEnabled(account?.developerModeEnabled === true); const merged = [...conversationsRef.current]; for (const item of remote) if (!merged.some((local) => local.remoteId === item.remoteId)) merged.push({ ...item, id: `account:${item.remoteId}`, messages: [] }); persist(merged, activeId); } catch (error) { setNotice(error instanceof Error ? error.message : "Could not connect."); } };

  return <main className="chat-shell">
    <aside className={`chat-sidebar ${sidebar ? "open" : ""}`}>
      <header className="sidebar-brand"><span className="brand-mark">U</span><strong>Ugronith</strong><button className="quiet icon-only sidebar-close" onClick={() => setSidebar(false)} aria-label="Close history"><X size={16}/></button></header>
      <button className="new-chat" onClick={startNew}><MessageSquarePlus size={16}/> New chat</button>
      <button className="new-chat browser-share" onClick={() => void openTabPicker()}><Globe2 size={15}/> Share browser tabs</button>
      <button className="new-chat browser-share" onClick={() => { setProjectsOpen((open) => !open); setProjectDetail(null); }}><FolderOpen size={15}/> Projects {activeProjectId ? `· ${projects.find((item) => item.id === activeProjectId)?.name ?? "Selected"}` : ""}</button>
      {projectsOpen && <section className="project-panel"><header><strong>{projectDetail?.name ?? "Projects"}</strong><button className="quiet icon-only" onClick={() => { setProjectsOpen(false); setProjectDetail(null); }} aria-label="Close projects"><X size={14}/></button></header>{projectDetail ? <><p>{projectDetail.description || "Project instructions and reference documents are included with chats in this project."}</p><div className="project-actions"><button onClick={() => void selectProject(projectDetail.id)}>{activeProjectId === projectDetail.id ? "Selected for chat" : "Use for chat"}</button><button onClick={() => void editProjectInstructions()}>Instructions</button><button onClick={() => projectFileInput.current?.click()}>Add document</button><button onClick={() => void removeProject(projectDetail)}>Delete</button></div><input ref={projectFileInput} type="file" accept=".txt,.md,.csv,.json,.html,.css,.js,.ts,.tsx,.py" hidden onChange={(event) => { void attachProjectDocument(event.target.files?.[0]); event.target.value = ""; }}/><div className="project-documents">{projectDetail.documents?.map((document) => <div key={document.id}><span>{document.name}</span><button title={`Remove ${document.name}`} onClick={async () => { try { await removeAccountProjectDocument(projectDetail.id, document.id); setProjectDetail(await getAccountProject(projectDetail.id) ?? projectDetail); } catch (error) { setNotice(error instanceof Error ? error.message : "Could not remove project document."); } }}><X size={12}/></button></div>)}</div></> : <><button className="project-create" onClick={() => void makeProject()}>+ New project</button><button className="project-unassigned" onClick={() => void selectProject(null)}>{activeProjectId ? "Move chat out of project" : "No project selected"}</button><div className="project-list">{projects.map((project) => <button key={project.id} className={activeProjectId === project.id ? "selected" : ""} onClick={() => void openProject(project)}><strong>{project.name}</strong><small>{project.description || "Open project details"}</small></button>)}</div>{!projects.length && <p>Sign in through Connect Browser to access account projects.</p>}</>}</section>}
      <label className="history-search"><Search size={14}/><input placeholder="Search conversations" value={search} onChange={(event) => setSearch(event.target.value)}/></label>
      <div className="history-label">Recent</div>
      <nav className="conversation-list">{filtered.map((item) => <div className={`conversation-row ${item.id === activeId ? "selected" : ""}`} key={item.id}><button onClick={() => chooseConversation(item.id)} title={item.title}>{item.title}</button><div className="row-actions"><button title="Rename" onClick={() => renameConversation(item)}><Pencil size={12}/></button><button title="Delete" onClick={() => deleteConversation(item)}><Trash2 size={12}/></button></div></div>)}</nav>
      <div className="sidebar-bottom"><button className="account-trigger" onClick={() => { setAccountOpen((open) => !open); setProjectsOpen(false); }} title="Account profile">{state?.paired ? profile?.name || state.accountEmail || "Ugronith account" : "Connect Ugronith"}</button><button className="quiet icon-only" title="Settings" onClick={() => void chrome.runtime.openOptionsPage()}><Settings2 size={16}/></button></div>
      {accountOpen && <section className="account-panel"><header><strong>Ugronith account</strong><button className="quiet icon-only" onClick={() => setAccountOpen(false)} aria-label="Close account"><X size={13}/></button></header>{state?.paired ? <><p>{profile?.name || "Connected account"}<br/>{profile?.email || state.accountEmail}</p>{profile?.developerModeEnabled === false && <small>Developer Mode is disabled in this account.</small>}<div><button onClick={() => void editProfileName()}>Edit name</button><button onClick={() => void chrome.runtime.openOptionsPage()}>Browser settings</button><button onClick={() => void disconnectAccount()}>Disconnect</button></div></> : <><p>Connect the extension using the approved Ugronith account flow.</p><button onClick={() => void connect()}>Connect account</button></>}</section>}
    </aside>
    {sidebar && <button className="sidebar-scrim" onClick={() => setSidebar(false)} aria-label="Close sidebar"/>}
    {pickerOpen && <div className="tab-picker-modal"><div className="tab-picker-dialog"><header><strong>Choose tabs to share</strong><button className="quiet icon-only" onClick={() => setPickerOpen(false)}><X size={15}/></button></header><div className="tab-picker-actions"><span>{selectedIds.length} selected · up to 8</span><button onClick={() => setSelectedIds(tabs.flatMap((tab) => tab.id === undefined ? [] : [tab.id]).slice(0, 8))}>Select all</button><button onClick={() => setSelectedIds([])}>Deselect all</button></div><div className="tab-picker-list">{tabs.map((tab) => <label key={tab.id}><input type="checkbox" checked={selectedIds.includes(tab.id!)} disabled={!selectedIds.includes(tab.id!) && selectedIds.length >= 8} onChange={() => setSelectedIds((current) => current.includes(tab.id!) ? current.filter((id) => id !== tab.id) : [...current, tab.id!])}/><span>{tab.title || tab.url}</span></label>)}</div><footer><button className="quiet" onClick={() => setPickerOpen(false)}>Cancel</button><button className="share-confirm" disabled={!selectedIds.length} onClick={() => void shareChosenTabs()}>Share tabs</button></footer></div></div>}
    <section className="chat-main">
      <header className="chat-header"><button className="quiet icon-only" onClick={() => setSidebar((value) => !value)} title="Conversation history"><Menu size={17}/></button><div className="model-control"><select value={model} onChange={(event) => { setModel(event.target.value); void chrome.storage.local.set({ chatModel: event.target.value }); }} aria-label="Model"><option value="ugronith">Ugronith</option><option value="ugronith-fast">Ugronith Fast</option><option value="ugronith-reasoning">Ugronith Reasoning</option><option value="ugronith-code">Ugronith Code</option></select><ChevronDown size={12}/></div><button className={`mode-button ${agentMode ? "active" : ""}`} onClick={() => { setAgentMode((mode) => !mode); if (!agentMode && !agentTools.length) void loadAgentTools(); }} title="Switch between normal chat and configured tool agent">{agentMode ? "Agent" : "Chat"}</button><button className={`mode-button ${developerModeEnabled ? "active" : ""}`} onClick={() => { if (profile?.developerModeEnabled) setDeveloperModeEnabled((enabled) => !enabled); else void chrome.tabs.create({ url: new URL("/settings", WEB_BASE_URL).toString() }); }} title={profile?.developerModeEnabled ? "Allow Ugronith Developer Mode for this chat" : "Enable Developer Mode in Ugronith account settings"}>Dev</button><span className="header-spacer"/><select className="theme-select" aria-label="Response style" value={responseStyle} onChange={(event) => { const value = event.target.value as "concise" | "balanced" | "detailed"; setResponseStyle(value); void chrome.storage.local.set({ chatResponseStyle: value }); }}><option value="concise">Brief</option><option value="balanced">Balanced</option><option value="detailed">Detailed</option></select><select className="theme-select" aria-label="Theme" value={themeMode} onChange={(event) => { const value = event.target.value as "system" | "light" | "dark"; setThemeMode(value); document.documentElement.dataset.extensionTheme = value; void chrome.storage.local.set({ chatTheme: value }); }}><option value="system">Auto</option><option value="light">Light</option><option value="dark">Dark</option></select><button className="quiet icon-only" onClick={startNew} title="New chat"><Plus size={17}/></button></header>
      {agentToolsOpen && <section className="agent-tools-panel"><header><div><strong>Available agent tools</strong><small>Only selected, backend configured MCP tools are exposed for this request.</small></div><button className="quiet icon-only" onClick={() => setAgentToolsOpen(false)} aria-label="Close agent tools"><X size={14}/></button></header>{agentToolsLoading ? <p>Loading configured tools…</p> : agentTools.length ? <div className="agent-tool-list">{agentTools.map((tool) => <label key={tool.id}><input type="checkbox" checked={selectedTools.includes(tool.id)} onChange={() => setSelectedTools((current) => current.includes(tool.id) ? current.filter((id) => id !== tool.id) : [...current, tool.id])}/><span><strong>{tool.name}</strong><small>{tool.description}</small></span><em>{tool.server}</em></label>)}</div> : <p>No MCP tools are configured by this Ugronith backend.</p>}<div className="plugin-settings"><div><strong>Connected tools</strong><button onClick={() => void addPlugin()}>Add MCP server</button></div>{plugins.map((plugin) => <label key={plugin.id}><input type="checkbox" checked={plugin.enabled} onChange={() => void togglePlugin(plugin.id)}/><span>{plugin.name}</span><button title={`Remove ${plugin.name}`} onClick={() => void removePlugin(plugin.id)}><X size={11}/></button></label>)}</div></section>}
      <div className="message-scroll" key={activeId}>
        {!active?.messages.length ? <div className="welcome"><div className="welcome-mark">U</div><h1>What can I help with?</h1><p>Ask a question, work with text, or bring in context from your current page.</p>{agentMode && <p className="agent-mode-note">Agent mode uses only selected tools configured by the Ugronith backend.</p>}{!state?.paired && <button className="connect-inline" onClick={() => void connect()}>Connect Ugronith account</button>}</div> : <div className="messages">{active.messages.map((message, index) => <article className={`message ${message.role}`} key={message.id}><div className="message-body">{message.role === "assistant" ? <><Markdown content={message.content || (message.streaming ? agentMode ? "Agent running…" : "Thinking…" : "")}/>{message.imageResults?.length ? <div className="image-results">{message.imageResults.map((image, imageIndex) => <a href={image.sourceUrl} target="_blank" rel="noreferrer" key={image.id ?? imageIndex} title={image.title}><img src={image.thumbnailUrl || image.imageUrl} alt={image.title} loading="lazy"/><span>{image.title}</span></a>)}</div> : null}{message.browserTask ? <div className="browser-task-card"><header><strong>Browser task · {message.browserTask.status}</strong>{(message.browserTask.status === "queued" || message.browserTask.status === "running") && <button onClick={() => void stopBrowserTask(message.id, message.browserTask!)}>Cancel</button>}</header>{message.browserTask.steps.map((step) => <div className="browser-task-step" key={step.index}><span>{step.index + 1}. {String(step.action.type ?? "Browser action").replaceAll("_", " ")}{typeof step.action.url === "string" ? ` · ${step.action.url}` : typeof step.action.query === "string" ? ` · ${step.action.query}` : ""}</span><small>{step.status.replaceAll("_", " ")}</small>{step.status === "waiting_approval" && <div><button onClick={() => void decideBrowserStep(message.id, message.browserTask!, step.index, false)}>Deny</button><button className="approve-action" onClick={() => void decideBrowserStep(message.id, message.browserTask!, step.index, true)}>Approve action</button></div>}{step.error && <small className="task-error">{step.error}</small>}</div>)}</div> : null}{agentMode && (message.streaming || message.toolEvents?.length) ? <div className="agent-run"><strong>{message.streaming ? "Agent working" : "Agent execution log"}</strong>{message.toolEvents?.map((event, eventIndex) => <details key={`${event.callId ?? event.name}-${eventIndex}`}><summary>Completed · {event.name}</summary><pre>{JSON.stringify(event.output, null, 2)}</pre></details>)}</div> : null}</> : <p className="user-text">{message.content.split(/\n\n### Attachment:/)[0].split(/\n\n### Browser context:/)[0]}</p>}{message.attachments?.length ? <div className="attachment-note"><FileUp size={12}/>{message.attachments.join(", ")}</div> : null}</div><div className="message-actions">{message.role === "user" ? <button title="Edit message" onClick={() => editMessage(message)}><Pencil size={13}/></button> : <><button title="Copy response" onClick={() => void navigator.clipboard.writeText(message.content)}><Copy size={13}/></button>{index === active.messages.length - 1 && !busy && <button title="Regenerate response" onClick={regenerate}><MoreHorizontal size={14}/></button>}</>}</div></article>)}</div>}
      </div>
      <div className="composer-area"><div className="context-indicator">{pageContext.length ? <><Globe2 size={11}/>{pageContext.length === 1 ? `${pageContext[0]?.selectionOnly ? "Selected text attached" : "Current page attached"} · ${pageContext[0]?.title}` : `${pageContext.length} pages attached`}</> : <><Globe2 size={11}/>No page context</>}</div>{(pageContext.length > 0 || files.length > 0) && <div className="context-strip">{pageContext.map((page, index) => <span key={`${page.tabId}-${index}`}><Globe2 size={12}/>{page.selectionOnly ? "Selection" : page.title}<button onClick={() => setPageContext((current) => current.filter((_, item) => item !== index))} aria-label={`Remove ${page.title} context`}><X size={12}/></button></span>)}{files.map((file, index) => <span key={`${file.name}-${index}`}><FileUp size={12}/>{file.name}<button onClick={() => setFiles((current) => current.filter((_, item) => item !== index))} aria-label={`Remove ${file.name}`}><X size={12}/></button></span>)}</div>}
        <form className="composer" onSubmit={(event) => { event.preventDefault(); void send(); }}><textarea ref={textarea} value={draft} onChange={(event) => { setDraft(event.target.value); const node = textarea.current; if (node) { node.style.height = "auto"; node.style.height = `${Math.min(node.scrollHeight, 130)}px`; } }} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder="Message Ugronith" rows={1}/><div className="composer-tools"><div className="tool-left"><button type="button" className="quiet icon-only" title="Attach text file" onClick={() => fileInput.current?.click()}><Plus size={17}/></button><input ref={fileInput} type="file" multiple accept=".txt,.md,.csv,.json,.html,.ts,.tsx,.js,.py,image/*" hidden onChange={(event) => { void handleFiles(event.target.files); event.target.value = ""; }}/><button type="button" className={`tool-chip ${webSearch ? "on" : ""}`} onClick={() => { setWebSearch((enabled) => { void chrome.storage.local.set({ chatWebSearch: !enabled }); return !enabled; }); }}><Search size={13}/> Search</button><button type="button" className={`tool-chip ${pageContext.length ? "on" : ""}`} onClick={() => void readPage(false)}><Globe2 size={13}/> Page</button><button type="button" className="tool-chip selection-chip" onClick={() => void readPage(true)}>Selection</button></div>{busy ? <button className="send-button stop" type="button" onClick={() => abortRef.current?.abort()} title="Stop generation"><Square size={12} fill="currentColor"/></button> : <button className="send-button" type="submit" disabled={!draft.trim()} title="Send"><ArrowUp size={17}/></button>}</div></form><p className="composer-foot">Ugronith can make mistakes. Check important information.</p>{notice && <button className="notice-line" onClick={() => setNotice("")}>{notice}<X size={12}/></button>}</div>
    </section>
  </main>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><ChatPopup/></React.StrictMode>);

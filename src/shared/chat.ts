export type ChatRole = "user" | "assistant";
export type AgentToolEvent = { type: "tool_result"; name: string; callId?: string; input?: unknown; output?: unknown };
export type ImageResult = { id?: string; title: string; imageUrl: string; sourceUrl: string; source: string; description: string; thumbnailUrl?: string };
export type BrowserTaskView = { taskId: string; objective: string; status: "queued" | "running" | "completed" | "failed" | "cancelled"; steps: Array<{ index: number; action: Record<string, unknown>; status: "queued" | "waiting_approval" | "running" | "complete" | "failed"; result?: unknown; error?: string }> };
export type ChatMessage = { id: string; role: ChatRole; content: string; createdAt: number; attachments?: string[]; streaming?: boolean; toolEvents?: AgentToolEvent[]; imageResults?: ImageResult[]; browserTask?: BrowserTaskView };
export type Conversation = { id: string; remoteId?: string; projectId?: string; title: string; messages: ChatMessage[]; createdAt: number; updatedAt: number };
export type Project = { id: string; name: string; description: string; instructions?: string; documents?: Array<{ id: string; name: string; content?: string }> };
export type AccountProfile = { id: string; name: string; email: string; avatar?: string | null; developerModeEnabled: boolean };

const STORAGE_KEY = "chatConversations";
const ACTIVE_KEY = "activeChatConversationId";

export async function loadConversations(): Promise<{ conversations: Conversation[]; activeId: string | null }> {
  const saved = await chrome.storage.local.get([STORAGE_KEY, ACTIVE_KEY]);
  const conversations = Array.isArray(saved[STORAGE_KEY]) ? (saved[STORAGE_KEY] as Conversation[]) : [];
  return { conversations, activeId: typeof saved[ACTIVE_KEY] === "string" ? saved[ACTIVE_KEY] : conversations[0]?.id ?? null };
}

export async function saveConversations(conversations: Conversation[], activeId: string | null) {
  await chrome.storage.local.set({ [STORAGE_KEY]: conversations, [ACTIVE_KEY]: activeId });
}

async function accountRequest(path: string, init: RequestInit = {}) {
  const saved = await chrome.storage.local.get("session");
  const session = saved.session as { token?: string; apiBaseUrl?: string } | undefined;
  if (!session?.token) return undefined;
  const base = (session.apiBaseUrl || API_BASE_URL).replace(/\/$/, "");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${session.token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${base}${path}`, { ...init, headers, cache: "no-store", signal: AbortSignal.timeout(15_000) });
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) throw new Error(typeof data?.message === "string" ? data.message : `Ugronith account API returned ${response.status}.`);
  return data ?? {};
}

export async function listAccountConversations() {
  const data = await accountRequest("/api/conversations");
  const entries = Array.isArray(data) ? data : Array.isArray(data?.conversations) ? data.conversations : Array.isArray(data?.items) ? data.items : Array.isArray(data?.data) ? data.data : [];
  return entries.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const item = value as Record<string, unknown>;
    if (typeof item.id !== "string" && typeof item.id !== "number") return [];
    return [{ remoteId: String(item.id), projectId: typeof item.projectId === "string" ? item.projectId : undefined, title: typeof item.title === "string" ? item.title : "New conversation", updatedAt: typeof item.updatedAt === "string" ? Date.parse(item.updatedAt) || Date.now() : Date.now(), createdAt: typeof item.createdAt === "string" ? Date.parse(item.createdAt) || Date.now() : Date.now() }];
  });
}

export async function loadAccountConversation(remoteId: string): Promise<ChatMessage[]> {
  const data = await accountRequest(`/api/conversations/${encodeURIComponent(remoteId)}/messages`);
  const entries = Array.isArray(data?.messages) ? data.messages : [];
  return entries.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const item = value as Record<string, unknown>;
    if ((item.role !== "user" && item.role !== "assistant") || typeof item.content !== "string") return [];
    return [{ id: String(item.id ?? crypto.randomUUID()), role: item.role, content: item.content, createdAt: typeof item.createdAt === "string" ? Date.parse(item.createdAt) || Date.now() : Date.now() } as ChatMessage];
  });
}

export async function createAccountConversation(title: string, messages: Array<Pick<ChatMessage, "role" | "content">>, projectId?: string) {
  const data = await accountRequest("/api/conversations", { method: "POST", body: JSON.stringify({ title: title.slice(0, 160) || "New conversation", messages, projectId }) });
  return typeof data?.id === "string" || typeof data?.id === "number" ? String(data.id) : undefined;
}

export async function updateAccountConversation(remoteId: string, title: string) {
  await accountRequest(`/api/conversations/${encodeURIComponent(remoteId)}`, { method: "PATCH", body: JSON.stringify({ title: title.slice(0, 160) }) });
}

export async function deleteAccountConversation(remoteId: string) {
  await accountRequest(`/api/conversations/${encodeURIComponent(remoteId)}`, { method: "DELETE" });
}

export async function moveAccountConversation(remoteId: string, projectId: string | null) {
  await accountRequest(`/api/conversations/${encodeURIComponent(remoteId)}/project`, { method: "PATCH", body: JSON.stringify({ projectId }) });
}

export async function listAccountProjects(): Promise<Project[]> {
  const data = await accountRequest("/api/projects");
  const entries = Array.isArray(data) ? data : [];
  return entries.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const item = value as Record<string, unknown>;
    if (typeof item.id !== "string" && typeof item.id !== "number") return [];
    return [{ id: String(item.id), name: typeof item.name === "string" ? item.name : "Project", description: typeof item.description === "string" ? item.description : "", instructions: typeof item.instructions === "string" ? item.instructions : "", documents: Array.isArray(item.documents) ? item.documents as Project["documents"] : [] }];
  });
}

export async function getAccountProject(projectId: string): Promise<Project | undefined> {
  const data = await accountRequest(`/api/projects/${encodeURIComponent(projectId)}`);
  return data && typeof data.id === "string" ? data as unknown as Project : undefined;
}

export async function createAccountProject(input: Pick<Project, "name" | "description" | "instructions">) {
  const data = await accountRequest("/api/projects", { method: "POST", body: JSON.stringify(input) });
  return data && typeof data.id === "string" ? data as unknown as Project : undefined;
}

export async function updateAccountProject(project: Project) {
  await accountRequest(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ name: project.name, description: project.description, instructions: project.instructions ?? "" }) });
}

export async function deleteAccountProject(projectId: string) {
  await accountRequest(`/api/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" });
}

export async function addAccountProjectDocument(projectId: string, name: string, content: string) {
  await accountRequest(`/api/projects/${encodeURIComponent(projectId)}/documents`, { method: "POST", body: JSON.stringify({ name, content }) });
}

export async function removeAccountProjectDocument(projectId: string, documentId: string) {
  await accountRequest(`/api/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(documentId)}`, { method: "DELETE" });
}

export async function getAccountProfile(): Promise<AccountProfile | undefined> {
  const data = await accountRequest("/api/auth/me");
  return data?.user && typeof data.user === "object" ? data.user as AccountProfile : undefined;
}

export async function updateAccountProfile(name: string) {
  const data = await accountRequest("/api/auth/profile", { method: "PATCH", body: JSON.stringify({ name: name.trim().slice(0, 100) }) });
  return data?.user && typeof data.user === "object" ? data.user as AccountProfile : undefined;
}

export async function decideBrowserTask(taskId: string, stepIndex: number, approved: boolean): Promise<BrowserTaskView> {
  const data = await accountRequest(`/api/developer/bridge/browser/tasks/${encodeURIComponent(taskId)}/approval`, { method: "POST", body: JSON.stringify({ stepIndex, approved }) });
  if (!data || typeof data.taskId !== "string") throw new Error("Could not update browser action approval.");
  return data as unknown as BrowserTaskView;
}

export async function cancelBrowserTask(taskId: string): Promise<BrowserTaskView> {
  const data = await accountRequest(`/api/developer/bridge/browser/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" });
  if (!data || typeof data.taskId !== "string") throw new Error("Could not cancel browser task.");
  return data as unknown as BrowserTaskView;
}

export async function streamChat(input: { messages: Array<Pick<ChatMessage, "role" | "content">>; model: string; webSearch: boolean; responseStyle?: "concise" | "balanced" | "detailed"; signal: AbortSignal; conversationId?: string; browserContext?: unknown; agentMode?: boolean; agentTools?: string[]; agentServers?: string[]; developerModeEnabled?: boolean; onToken?: (content: string) => void; onAgentEvent?: (event: AgentToolEvent) => void; onImageResults?: (results: ImageResult[]) => void; onBrowserTask?: (task: BrowserTaskView) => void }) {
  const saved = await chrome.storage.local.get("session");
  const session = saved.session as { token?: string } | undefined;
  const headers = new Headers({ "Content-Type": "application/json" });
  if (session?.token) headers.set("Authorization", `Bearer ${session.token}`);
  const response = await fetch(CHAT_ENDPOINT, {
    method: "POST",
    headers,
    cache: "no-store",
    signal: input.signal,
    body: JSON.stringify({ model: input.model, responseStyle: input.responseStyle ?? "balanced", webSearchMode: input.webSearch ? "manual" : "disabled", agentMode: input.agentMode === true, agentTools: input.agentMode ? input.agentTools : undefined, agentServers: input.agentMode ? input.agentServers : undefined, developerModeEnabled: input.developerModeEnabled === true, conversationId: input.conversationId, clientRequestId: crypto.randomUUID(), browserContext: input.browserContext, messages: input.messages }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { message?: unknown; error?: unknown } | null;
    throw new Error(typeof data?.message === "string" ? data.message : typeof data?.error === "string" ? data.error : `Chat service returned ${response.status}.`);
  }
  if (!response.body) throw new Error("The chat service did not return a response stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let output = "";
  const consume = (frame: string) => {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data || data === "[DONE]") return false;
    let event: { type?: string; content?: string; delta?: string; message?: string; name?: string; callId?: string; input?: unknown; output?: unknown; results?: unknown; task?: unknown };
    try { event = JSON.parse(data); } catch { return false; }
    if (event.type === "error") throw new Error(event.message ?? "Chat generation failed.");
    if (event.type === "tool_result" && event.name) input.onAgentEvent?.({ type: "tool_result", name: event.name, callId: event.callId, input: event.input, output: event.output });
    if (event.type === "image_results" && Array.isArray(event.results)) input.onImageResults?.(event.results.filter((item): item is ImageResult => Boolean(item && typeof item === "object" && typeof (item as ImageResult).title === "string" && typeof (item as ImageResult).imageUrl === "string" && typeof (item as ImageResult).sourceUrl === "string")));
    if (event.type === "browser_task" && event.task && typeof event.task === "object" && typeof (event.task as BrowserTaskView).taskId === "string") input.onBrowserTask?.(event.task as BrowserTaskView);
    if (event.type === "token") { const next = event.delta ?? event.content ?? ""; output += next; return true; }
    return false;
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) if (consume(frame)) input.onToken?.(output);
      if (done) break;
    }
    if (buffer.trim() && consume(buffer)) input.onToken?.(output);
    return output;
  } finally { reader.releaseLock(); }
}
import { API_BASE_URL, CHAT_ENDPOINT } from "./config";


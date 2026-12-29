const configuredApiBaseUrl = import.meta.env.VITE_UGRONITH_API_URL?.trim();

export const API_BASE_URL = configuredApiBaseUrl || "http://localhost:4000";
const configuredChatEndpoint = import.meta.env.VITE_UGRONITH_CHAT_ENDPOINT?.trim();
export const CHAT_ENDPOINT = configuredChatEndpoint ? configuredChatEndpoint.startsWith("/") ? `${API_BASE_URL.replace(/\/$/, "")}${configuredChatEndpoint}` : configuredChatEndpoint : `${API_BASE_URL.replace(/\/$/, "")}/api/chat`;
const configuredWebBaseUrl = import.meta.env.VITE_UGRONITH_WEB_URL?.trim();
export const WEB_BASE_URL = configuredWebBaseUrl || "http://localhost:3000";

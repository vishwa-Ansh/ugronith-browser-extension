const configuredApiBaseUrl = import.meta.env.VITE_UGRONITH_API_URL?.trim();

export const API_BASE_URL = configuredApiBaseUrl || "http://localhost:4000";
const configuredWebBaseUrl = import.meta.env.VITE_UGRONITH_WEB_URL?.trim();
export const WEB_BASE_URL = configuredWebBaseUrl || "http://localhost:3000";

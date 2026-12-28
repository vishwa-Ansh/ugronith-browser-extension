export type PermissionName = "pageReading" | "tabAccess" | "imageAccess" | "videoInspection" | "screenshots" | "navigation" | "interaction" | "downloads";

export type NativeRequest = {
  id: string;
  method: string;
  params?: Record<string, unknown>;
  sessionCredential?: string;
};

export type NativeResponse = {
  id?: string;
  ok?: boolean;
  result?: unknown;
  error?: { code: string; message: string };
  event?: string;
};

export type ExtensionState = {
  /** Legacy property name retained for popup compatibility; means backend session is live. */
  nativeConnected: boolean;
  nativeError?: string;
  paired: boolean;
  accountEmail?: string;
  lastConnectedAt?: number;
  authorizedOrigins: string[];
  allSitesAccess: boolean;
  permissions: Record<PermissionName, boolean>;
};

export type BrowserPageContext = {
  tabId: string;
  title: string;
  url: string;
  faviconUrl?: string;
  lastUpdatedAt?: string;
  text: string;
  selectedText: string;
  headings: string[];
  links: string[];
  tables: string[];
  codeSnippets: string[];
  metaDescription: string;
  permissionStatus?: "ready" | "loading" | "permission_unavailable" | "unsupported";
};

export type BrowserTaskAction =
  | { type: "navigate" | "open_link" | "create_tab"; url: string }
  | { type: "search"; query: string }
  | { type: "click" | "extract_results"; selector: string }
  | { type: "read"; selector: string; offset?: number; length?: number }
  | { type: "scroll"; direction: "up" | "down"; distance: number }
  | { type: "fill" | "select"; selector: string; value: string }
  | { type: "switch_tab"; tabId: string }
  | { type: "reload" | "screenshot" };

export const DEFAULT_PERMISSIONS: Record<PermissionName, boolean> = {
  pageReading: false,
  tabAccess: false,
  imageAccess: false,
  videoInspection: false,
  screenshots: false,
  navigation: false,
  interaction: false,
  downloads: false,
};

export function isNativeResponse(value: unknown): value is NativeResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (typeof record.id === "string" || typeof record.event === "string") &&
    (record.ok === undefined || typeof record.ok === "boolean") &&
    (record.error === undefined || (typeof record.error === "object" && record.error !== null));
}

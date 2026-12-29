# Ugronith side panel feature map

The extension is a standalone React/Vite Manifest V3 UI. Its toolbar action opens `popup.html` in Chrome's native side panel. It uses the existing Ugronith API and local Chrome storage; it does not embed the Next.js app. Web UI components depend on Next navigation, application auth, and web-specific styling/runtime, so the extension reuses the web product's dark/light visual language while keeping an extension-compatible entry point.

## Integrated web and extension capabilities

| Capability | Side panel implementation |
| --- | --- |
| Chat and model routing | Streaming requests use the configured Ugronith chat endpoint. The model alias, response style, web-search mode, project context, and selected browser context are sent to the existing backend. |
| Conversations | New, multiple, search, rename, delete, edit-last-user-message, regenerate, and stop. Chats persist locally; paired account chats sync through the authenticated conversations API. |
| Projects | List/create/delete projects, select or move a conversation, edit instructions, and add/remove text reference documents using existing project endpoints. |
| Account | Pair/disconnect, show profile, update profile name, and read the account's Developer Mode availability. Paired browser session credentials are accepted only as active browser bridge sessions by the backend auth guards. |
| Developer Mode browser tasks | When the account allows Developer Mode, requests can use the existing browser task path. Task steps and statuses are shown with approve/deny and cancel actions against the existing bridge endpoints. |
| Agent tools and MCP | Agent mode loads configured tools from `/api/chat/tools`, permits choosing tool IDs, and sends selected installed MCP server URLs to the chat backend. Real tool-result events are shown. This uses the backend's tool loop; it does not fabricate role-based agents. |
| Web search and image results | Search toggle maps to the chat API's web search mode. Image result events render linked image cards when the backend returns them. |
| Files | Reads up to five text/code attachments (up to 1 MB each) into chat text. Project documents use their account API. Image files are rejected with a clear notice because the current chat DTO accepts text content only. |
| Markdown | Renders headings, lists, links, tables, inline code, and fenced code with lightweight syntax coloring and copy controls. It is extension-local and does not bundle the web app's full `micromark`/`highlight.js` renderer. |
| Browser assistance | Preserves permission-gated current-page and selection extraction, tab sharing, extension runtime messaging, background service worker, browser actions, and context indicator. |
| Appearance | Auto, light, and dark themes persist in extension storage. |

## Website capabilities not available in this extension

| Web capability | Current boundary |
| --- | --- |
| Voice input and live voice | The website has a media/speech workflow, but there is no configured extension voice service or matching extension API flow. |
| Arbitrary image upload/vision chat | The chat backend contract accepts text messages and text attachments. Image search results are supported; uploaded image understanding is not. |
| Chat Lock vault and temporary chats | The web vault and temporary-chat behavior are tied to the web app's local/auth state and are not exposed through a shared extension contract. |
| Personalization and full settings | Account profile name and extension-local response/theme settings are available. Website personalization, provider settings, and account controls remain in the web app or the extension options page when the browser integration already supports them. |
| Other web workspaces | Hive, code/developer workspaces, Python runner, desktop workflows, billing, marketing, and help flows are separate web/desktop surfaces and have no compatible browser-extension API to integrate. |
| Full agent orchestration | General Agent Mode is the backend's actual MCP tool-calling loop. Planner/Research/Coding/Execution/Review agents, dependency graph, and multi-agent review are not exposed by the current chat API, so the extension does not present them as implemented. MCP tool calls also do not currently emit per-call approval events. Browser task approvals use the separate Developer Bridge workflow. |

## Verification

The extension's TypeScript check, production Vite build, and Node test suite are the checks used for this integration. Browser-only flows (Chrome side panel opening, OAuth pairing, live account API calls, and human approval interactions) still require running the unpacked extension in Chrome with a connected Ugronith backend account.

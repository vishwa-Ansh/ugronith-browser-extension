# Ugronith Browser Intelligence (UBI)

This is an independent Chrome Manifest V3 extension project. It uses a TypeScript background service worker and React popup/options pages. Its base permissions are limited to local settings, Native Messaging, and the temporary active-tab grant that Chrome provides when the user opens the extension. Tab enumeration, script injection, downloads, and website access are optional.

## Current implementation phase

The extension foundation is in place: pinned extension identity, permission controls, per-origin authorization, explicit active-page reading, Native Messaging connection/retry state, request IDs and timeouts, and manual disconnection. The extension expects the Native Messaging host name `com.ugronith.browser`.

The Electron Native Messaging host, Desktop pairing/settings surface, browser-tool relay into the existing chat orchestrator, and remaining browser capabilities are not implemented yet. Until those layers are built and installed, pairing and sending page content to Desktop cannot succeed. The extension reports that failure instead of pretending that data was delivered.

## Build and load

1. Install Node.js 20.19+ and run `npm install` in this directory.
2. Run `npm run typecheck`, `npm test`, and `npm run build`.
3. In Chrome, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and select this project's `dist` directory.
4. The Native Messaging host must be installed by Ugronith Desktop before pairing can connect.

The extension ID is pinned in `manifest.json`; the same ID must be present in every Native Messaging host allowlist. Never publish a replacement extension with a different key unless Desktop host registration is updated with it.

## Privacy model

- Page content is read only after the user grants Chrome access for the active website and explicitly chooses **Share page**.
- The extension does not enumerate history, read cookies, collect credentials, or automatically inspect tabs.
- Chrome grants and Ugronith feature toggles are separate checks. Either can block access.
- Content is limited to visible text and headings in the current implementation; media, automation, and download actions are not yet available.

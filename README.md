# Ugronith Browser Intelligence (UBI)

This is an independent Chrome Manifest V3 extension project. It uses a TypeScript background service worker and React popup/options pages. Its base permissions are limited to local settings, identity, alarms, and the temporary active-tab grant that Chrome provides when the user opens the extension. Tab enumeration, script injection, downloads, and website access are optional.

## Account connection

The extension uses the existing Ugronith account session. It creates a short-lived pairing request, opens the Ugronith Web approval page, and exchanges a one-use authorization code with PKCE. The extension never asks for or stores the account password. It stores its scoped browser session in extension storage and communicates directly with the Ugronith API over HTTPS.

Load this extension's `dist` directory in Chrome, open its popup, and choose **Connect to Ugronith**. No Desktop app or Native Messaging host is required. Set `VITE_UGRONITH_API_URL` and `VITE_UGRONITH_WEB_URL` when building for a deployed environment. The extension restores its session when Chrome restarts and sends a backend heartbeat. Disconnect in Web settings revokes browser sessions for the account.

Both Desktop and Web settings include **Browser Integration** to show setup instructions and account connection status. Developer Mode must be enabled for the account.

## Build and load

1. Install Node.js 20.19+ and run `npm install` in this directory.
2. Run `npm run typecheck`, `npm test`, and `npm run build`.
3. In Chrome, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and select this project's `dist` directory.
4. Choose **Connect to Ugronith** in the extension popup and approve the request in the account page.

The extension ID is pinned in `manifest.json`; the backend validates its origin and callback URL during pairing. Never publish a replacement extension with a different key unless the backend allowlist is updated with it.

## Page context sharing

Use **Share page** for the active tab, or highlight up to eight tabs in Chrome and choose **Share selected tabs**. You can grant Chrome access to all HTTP/HTTPS sites once in extension settings, or authorize origins individually. Shared page text, links, tables, code snippets, and metadata are kept by the active account session for 15 minutes and become available in Web and Desktop chat when browser context is enabled and the request is about those pages. Install/apply the backend browser-context migration before sharing.

After sharing, the extension synchronizes completed navigations, active-tab selection, and tab closure. It clears the old page text while a shared tab is loading and records when Chrome no longer grants access to a page. It does not continuously upload page contents.

## Browser tasks

With Developer Mode enabled, the backend can send a validated task to the paired extension. Enable **Browser Navigation** for navigation, search, tab switching, and reload. Enable **Browser Interaction** for scrolling and page controls. Enable **Page Reading** and authorize the current site before reading page content. Enable **Screenshots** before a visible-tab capture. The extension performs fixed Chrome operations, reports each result, and caches the most recent step result so a service-worker restart does not repeat a completed action. Every generic click pauses for confirmation in the Web or Desktop task card.

## Privacy model

- Page content is read only after the user grants Chrome access for each website and explicitly chooses **Share page** or **Share selected tabs**.
- The extension does not enumerate history, read cookies or authentication tokens, collect credentials, or inspect unshared tabs.
- Chrome grants and Ugronith feature toggles are separate checks. Either can block access.
- Page content is limited to visible text and selected page structure. Password and hidden input values are never read. No arbitrary page JavaScript is evaluated, and task plans cannot submit forms or perform purchases, payments, publishing, deletion, or account-setting changes.

# Ugronith Browser Intelligence (UBI)

This is an independent Chrome Manifest V3 extension project. It uses a TypeScript background service worker and React popup/options pages. Its base permissions are limited to local settings, Native Messaging, and the temporary active-tab grant that Chrome provides when the user opens the extension. Tab enumeration, script injection, downloads, and website access are optional.

## Account connection

The extension signs in with the same Ugronith account used in Web or Desktop. It does not use a pairing code. The password is sent only to the configured Ugronith API for sign-in and is cleared from the popup after a successful connection. The resulting session token is stored by the Desktop Native Messaging host using the operating system's encrypted storage.

Install a packaged Ugronith Desktop build first. On launch, Desktop registers the `com.ugronith.browser` Native Messaging host with Chrome. Then load this extension's `dist` directory in Chrome, open its popup, and sign in. The extension reconnects when Chrome or Desktop restarts. Signing out of the Ugronith account revokes the extension session; **Sign out** in the extension disconnects this browser.

Both Desktop and Web settings include **Browser Integration** to show setup instructions and account connection status. Developer Mode must be enabled for the account.

## Build and load

1. Install Node.js 20.19+ and run `npm install` in this directory.
2. Run `npm run typecheck`, `npm test`, and `npm run build`.
3. In Chrome, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and select this project's `dist` directory.
4. Start the installed Ugronith Desktop app, then sign in from the extension popup. The extension uses the API address set when it was built; users do not need to enter or reconnect an API origin.

The extension ID is pinned in `manifest.json`; the same ID must be present in every Native Messaging host allowlist. Never publish a replacement extension with a different key unless Desktop host registration is updated with it.

## Page context sharing

Use **Share page** for the active tab, or highlight up to eight tabs in Chrome and choose **Share selected tabs**. Each page must have an origin authorized in the extension. Shared page text, links, tables, code snippets, and metadata are kept by the active account session for 15 minutes and become available in Web and Desktop chat after the user attaches the context control above the composer. Install/apply the backend browser-context migration before sharing.

## Privacy model

- Page content is read only after the user grants Chrome access for each website and explicitly chooses **Share page** or **Share selected tabs**.
- The extension does not enumerate history, read cookies, collect credentials, or automatically inspect tabs.
- Chrome grants and Ugronith feature toggles are separate checks. Either can block access.
- Page content is limited to visible text and selected page structure. Browser navigation, clicking, typing, screenshots, vision, media access, and downloads are not available.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));

test("extension uses Manifest V3 and opens its independent chat UI in the side panel", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.service_worker, "background.js");
  assert.equal(manifest.action.default_popup, undefined);
  assert.equal(manifest.side_panel.default_path, "popup.html");
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.ok(manifest.options_page);
});

test("clicking the extension action opens the side panel", async () => {
  const background = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  assert.match(background, /setPanelBehavior\(\{ openPanelOnActionClick: true \}\)/);
});

test("broad browser permissions stay optional", () => {
  assert.deepEqual(manifest.permissions, ["storage", "activeTab", "alarms", "identity", "sidePanel"]);
  assert.ok(manifest.optional_permissions.includes("tabs"));
  assert.ok(manifest.optional_permissions.includes("scripting"));
  assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);
});

test("extension identity is pinned for backend origin validation", () => {
  assert.match(manifest.key, /^[A-Za-z0-9+/]+=*$/);
  assert.ok(manifest.key.length > 300);
});

test("background does not expose arbitrary JavaScript execution", async () => {
  const source = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /eval\s*\(|new Function\s*\(/);
  assert.match(source, /chrome\.scripting\.executeScript/);
  assert.match(source, /state\.authorizedOrigins\.includes\(url\.origin\)/);
});

test("multi-tab sharing reads only highlighted tabs and enforces an eight-tab limit", async () => {
  const source = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  assert.match(source, /chrome\.tabs\.query\(\{ currentWindow: true, highlighted: true \}\)/);
  assert.match(source, /tabs\.length > 8/);
  assert.match(source, /tabs\.map\(\(tab\) => readAuthorizedTab\(tab, state\)\)/);
});

test("tab picker shares a deduplicated selection in one backend collection", async () => {
  const background = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  const popup = await readFile(new URL("../src/popup/main.tsx", import.meta.url), "utf8");
  assert.match(popup, /Choose tabs/);
  assert.match(popup, /Select all/);
  assert.match(popup, /Deselect all/);
  assert.match(popup, /UBI_SHARE_TABS/);
  assert.match(background, /new Set\(requestedIds\)/);
  assert.match(background, /Promise\.allSettled/);
  assert.match(background, /shareId, activeTabId/);
});

test("shared tabs synchronize completed navigation, active selection, and closure events", async () => {
  const background = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  assert.match(background, /chrome\.tabs\.onUpdated\.addListener/);
  assert.match(background, /changeInfo\.status !== "complete"/);
  assert.match(background, /chrome\.tabs\.onActivated\.addListener/);
  assert.match(background, /chrome\.tabs\.onRemoved\.addListener/);
  assert.match(background, /sharedShareId/);
  assert.match(background, /snapshot\.shareId !== saved\.sharedShareId/);
});

test("browser tasks use fixed Chrome operations and enforce feature toggles", async () => {
  const background = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  assert.match(background, /async function executeBrowserAction/);
  assert.match(background, /Enable Browser Navigation/);
  assert.match(background, /Enable Browser Interaction/);
  assert.match(background, /Enable Page Reading/);
  assert.match(background, /browserTaskResult:/);
  assert.match(background, /chrome\.tabs\.captureVisibleTab/);
  assert.doesNotMatch(background, /eval\s*\(|new Function\s*\(/);
});

test("extension uses one configured API address without an editable origin field", async () => {
  const background = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  const options = await readFile(new URL("../src/options/main.tsx", import.meta.url), "utf8");
  assert.match(background, /API_BASE_URL/);
  assert.doesNotMatch(background, /UBI_SAVE_API_BASE/);
  assert.doesNotMatch(options, /Ugronith API origin|Save API address/);
});

test("account connection uses approved PKCE pairing and never submits a password", async () => {
  const background = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  const popup = await readFile(new URL("../src/popup/main.tsx", import.meta.url), "utf8");
  assert.match(background, /browser\/pairing\/start/);
  assert.match(background, /browser\/pairing\/exchange/);
  assert.match(background, /chrome\.identity\.launchWebAuthFlow/);
  assert.match(background, /pkceChallenge/);
  assert.doesNotMatch(background, /extension-session|UBI_SIGN_IN|body:\s*JSON\.stringify\(\{[^}]*password/);
  assert.doesNotMatch(popup, /type="password"|UBI_SIGN_IN/);
});

test("browser connection does not require Native Messaging", async () => {
  const background = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  assert.ok(!manifest.permissions.includes("nativeMessaging"));
  assert.doesNotMatch(background, /connectNative|sendNativeMessage|NATIVE_HOST/);
  assert.match(background, /browser\/heartbeat/);
  assert.match(background, /browser-context/);
});

test("browser-wide site access remains optional and requires an explicit Chrome prompt", async () => {
  const background = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  const options = await readFile(new URL("../src/options/main.tsx", import.meta.url), "utf8");
  assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);
  assert.match(options, /chrome\.permissions\.request\(\{ permissions: \["scripting"\], origins: broadOrigins \}\)/);
  assert.match(background, /state\.allSitesAccess/);
  assert.match(background, /UBI_SET_ALL_SITES_ACCESS/);
});

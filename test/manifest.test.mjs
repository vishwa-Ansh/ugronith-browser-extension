import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));

test("extension uses Manifest V3 and an independent service worker", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.service_worker, "background.js");
  assert.equal(manifest.action.default_popup, "popup.html");
  assert.ok(manifest.options_page);
});

test("broad browser permissions stay optional", () => {
  assert.deepEqual(manifest.permissions, ["storage", "nativeMessaging", "activeTab", "alarms"]);
  assert.ok(manifest.optional_permissions.includes("tabs"));
  assert.ok(manifest.optional_permissions.includes("scripting"));
  assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);
});

test("extension identity is pinned for the Native Messaging allowlist", () => {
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

test("extension uses one configured API address without an editable origin field", async () => {
  const background = await readFile(new URL("../src/background/index.ts", import.meta.url), "utf8");
  const options = await readFile(new URL("../src/options/main.tsx", import.meta.url), "utf8");
  assert.match(background, /API_BASE_URL/);
  assert.doesNotMatch(background, /UBI_SAVE_API_BASE/);
  assert.doesNotMatch(options, /Ugronith API origin|Save API address/);
});

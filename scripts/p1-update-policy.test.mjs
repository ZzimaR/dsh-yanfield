/** B3 Desktop update policy: O07-O10 plus preference persistence. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(process.cwd());
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p1-update-policy-"));
try {
  const outfile = path.join(dir, "update-policy.mjs");
  await build({
    stdin: {
      contents: [
        'export * from "./desktop/update-policy"',
        'export * from "./desktop/preferences"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "update-policy-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    logLevel: "silent",
  });
  const {
    DEFAULT_DESKTOP_UPDATE_PREFERENCES,
    createAutoUpdateScheduler,
    parseDesktopUpdatePreferences,
    performUpdateCheck,
    desktopPreferencesPath,
    readDesktopUpdatePreferences,
    writeDesktopUpdatePreferences,
  } = await import(pathToFileURL(outfile).href);

  assert.deepEqual(DEFAULT_DESKTOP_UPDATE_PREFERENCES, { autoCheckUpdates: false });
  assert.deepEqual(parseDesktopUpdatePreferences(null), { autoCheckUpdates: false });
  assert.deepEqual(parseDesktopUpdatePreferences({ autoCheckUpdates: "true" }), { autoCheckUpdates: false });
  assert.deepEqual(parseDesktopUpdatePreferences({ autoCheckUpdates: true }), { autoCheckUpdates: true });

  const timers = [];
  let checks = 0;
  const scheduler = createAutoUpdateScheduler({
    preferences: { autoCheckUpdates: false },
    packaged: true,
    isOnline: () => true,
    delayMs: 0,
    currentVersion: "0.2.1",
    check: async () => { checks += 1; return null; },
    setTimer: (callback, delayMs) => { timers.push({ callback, delayMs }); return timers.length; },
    clearTimer: () => undefined,
  });
  assert.equal(scheduler.armed, false);
  assert.equal(timers.length, 0);
  assert.equal(checks, 0);

  const offlineScheduler = createAutoUpdateScheduler({
    preferences: { autoCheckUpdates: true },
    packaged: true,
    isOnline: () => false,
    delayMs: 0,
    currentVersion: "0.2.1",
    check: async () => { checks += 1; return null; },
    setTimer: (callback, delayMs) => { timers.push({ callback, delayMs }); return timers.length; },
    clearTimer: () => undefined,
  });
  assert.equal(offlineScheduler.armed, false);
  assert.equal(timers.length, 0);
  assert.equal(checks, 0);

  const offlineManual = await performUpdateCheck({
    online: false,
    currentVersion: "0.2.1",
    check: async () => { checks += 1; return null; },
    timeoutMs: 5,
  });
  assert.deepEqual(offlineManual, { status: "offline", code: "UPDATE_OFFLINE" });
  assert.equal(checks, 0);

  const onlineManual = await performUpdateCheck({
    online: true,
    currentVersion: "0.2.1",
    check: async () => ({ updateInfo: { version: "0.3.0" } }),
    timeoutMs: 50,
  });
  assert.deepEqual(onlineManual, { status: "update-available", version: "0.3.0" });

  const latest = await performUpdateCheck({
    online: true,
    currentVersion: "0.2.1",
    check: async () => ({ updateInfo: { version: "0.2.1" } }),
    timeoutMs: 50,
  });
  assert.deepEqual(latest, { status: "up-to-date" });

  const timeout = await performUpdateCheck({
    online: true,
    currentVersion: "0.2.1",
    check: () => new Promise(() => undefined),
    timeoutMs: 5,
  });
  assert.deepEqual(timeout, { status: "error", code: "UPDATE_TIMEOUT" });

  const file = desktopPreferencesPath(dir);
  assert.deepEqual(readDesktopUpdatePreferences(file), { autoCheckUpdates: false });
  writeDesktopUpdatePreferences(file, { autoCheckUpdates: true });
  assert.deepEqual(readDesktopUpdatePreferences(file), { autoCheckUpdates: true });
  assert.equal(JSON.parse(await readFile(file, "utf8")).autoCheckUpdates, true);

  console.log("P1 update policy: ok");
} finally {
  await rm(dir, { recursive: true, force: true });
}

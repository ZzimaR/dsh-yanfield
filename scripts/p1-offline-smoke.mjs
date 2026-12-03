/** B3 runtime gate: render Standalone in Electron and reject any external request. */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import electronPath from "electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p1-offline-"));
const dbPath = path.join(dir, "offline.db");
const profile = path.join(dir, "electron-profile");
const server = spawn(process.execPath, [path.join(root, "dist/standalone/server.mjs")], {
  env: { ...process.env, YANFIELD_DB_PATH: dbPath, YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverOut = "";
let serverErr = "";
server.stdout.on("data", (chunk) => { serverOut += String(chunk); });
server.stderr.on("data", (chunk) => { serverErr += String(chunk); });

async function stop(child) {
  if (!child) return;
  child.kill();
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
  });
}

let browser;
let failed = true;
try {
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`standalone not ready\n${serverOut}\n${serverErr}`)), 30000);
    const check = () => {
      for (const line of serverOut.split(/\r?\n/)) {
        try {
          const parsed = JSON.parse(line);
          if (parsed.event === "yanfield-standalone-ready") { clearTimeout(timer); resolve(parsed.authUrl || parsed.url); return; }
        } catch { /* log line */ }
      }
    };
    server.stdout.on("data", check);
    check();
  });

  browser = spawn(electronPath, [path.join(root, "scripts/p1-offline-browser.cjs")], {
    env: { ...process.env, DEEPSEEK_API_KEY: "", YANFIELD_OFFLINE_URL: url, YANFIELD_OFFLINE_PROFILE: profile },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  browser.stdout.on("data", (chunk) => { stdout += String(chunk); });
  browser.stderr.on("data", (chunk) => { stderr += String(chunk); });
  const code = await new Promise((resolve) => {
    const timer = setTimeout(() => { browser.kill(); resolve(-1); }, 120000);
    browser.on("exit", (value) => { clearTimeout(timer); resolve(value ?? -1); });
  });
  let result = null;
  for (const line of stdout.split(/\r?\n/)) {
    try {
      const parsed = JSON.parse(line);
      if (parsed.event === "yanfield-offline-smoke") result = parsed;
    } catch { /* log line */ }
  }
  if (!result) console.error(stdout, stderr);
  assert.equal(code, 0, `offline browser smoke exited ${code}\n${stdout}\n${stderr}`);
  assert.ok(result, "missing offline smoke result");
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.externalRequests, []);
  assert.deepEqual(result.failedRequests, []);
  assert.deepEqual(result.pageErrors, []);
  for (const key of ["N06", "N07", "N08", "N09", "N10", "N11", "N12", "N13", "N14", "N15", "N16", "N17", "N18"]) {
    assert.equal(result.layoutChecks?.[key], true, `layout ${key} failed: ${JSON.stringify(result.layoutSamples)}`);
  }
  console.log("P1 offline runtime: ok (0 external requests, 0 failed requests, 0 page errors, layout N06–N18)");
  failed = false;
} catch (error) {
  console.error(error.stack ?? error.message);
} finally {
  await stop(browser);
  await stop(server);
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  process.exit(failed ? 1 : 0);
}

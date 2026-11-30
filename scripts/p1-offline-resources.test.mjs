/** B3 static offline-resource gate: O01-O06. */
import assert from "node:assert/strict";
import { BUSINESS_URL_ALLOWLIST, scanOfflineText } from "./offline-resources.mjs";

function rules(file, content) {
  return scanOfflineText(file, content).map((item) => item.rule);
}

assert.ok(rules("index.html", '<script src="https://cdn.example.com/a.js"></script>').includes("OFFLINE_HTML_EXTERNAL_RESOURCE"));
assert.ok(rules("index.html", '<link rel="stylesheet" href="//cdn.example.com/a.css">').includes("OFFLINE_HTML_EXTERNAL_RESOURCE"));
assert.ok(rules("index.html", '<link rel="preconnect" href="https://fonts.googleapis.com">').includes("OFFLINE_HTML_EXTERNAL_RESOURCE"));
assert.ok(rules("index.html", '<link rel="preconnect" href="https://fonts.googleapis.com">').includes("OFFLINE_BANNED_CDN_DOMAIN"));
assert.ok(rules("app.css", '@import url("https://cdn.example.com/a.css");').includes("OFFLINE_CSS_EXTERNAL_URL"));
assert.ok(rules("app.css", 'body { background: url("https://cdn.example.com/a.png"); }').includes("OFFLINE_CSS_EXTERNAL_URL"));
assert.deepEqual(rules("app.css", 'body { background: url("data:image/svg+xml,%3Csvg/%3E"); } .paper { background: url("./paper.png"); }'), []);
assert.ok(rules("app.js", 'const font = "https://fonts.gstatic.com/s/a.woff2";').includes("OFFLINE_BANNED_CDN_DOMAIN"));
assert.ok(rules("app.js", 'const css = "https://cdn.tailwindcss.com";').includes("OFFLINE_BANNED_CDN_DOMAIN"));
assert.ok(rules("app.js", 'const telemetry = "https://sentry.io/1";').includes("OFFLINE_BANNED_CDN_DOMAIN"));
assert.deepEqual(rules("app.js", 'const ns = "http://www.w3.org/2000/svg"; const local = "http://127.0.0.1:11434"; const api = "https://api.deepseek.com";'), []);
for (const entry of BUSINESS_URL_ALLOWLIST) assert.ok(entry.purpose.length > 10);
assert.deepEqual(rules("index.html", '<script src="/app.js"></script><link href="/app.css" rel="stylesheet">'), []);
assert.deepEqual(rules("app.css", '@import "./local.css"; body { background: url(/assets/paper.png); }'), []);

console.log("P1 offline resources: ok");

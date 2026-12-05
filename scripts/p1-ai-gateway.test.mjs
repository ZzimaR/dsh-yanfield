import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p1-ai-gateway-"));
try {
  const outfile = path.join(dir, "gateway.mjs");
  await build({
    stdin: {
      contents: [
        'export * from "@/lib/ai/provider"',
        'export * from "@/lib/ai/provider-probe"',
        'export * from "@/lib/ai/endpoint-policy"',
        'export * from "@/lib/ai/stream-protocol"',
        'export * from "@/lib/ai/async-timeouts"',
        'export * from "@/lib/client/api"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "gateway-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  });
  const {
    streamCompletion,
    openAiEndpointUrl,
    probeProvider,
    providerEndpointScope,
    providerTransportIssue,
    classifyProviderNetworkError,
    parseSseLine,
    isTerminalClientEvent,
    withStreamTimeouts,
    createRunDeadline,
    streamAiChat,
  } = await import(pathToFileURL(outfile).href);

  assert.equal(providerEndpointScope("http://127.0.0.1:11434/v1"), "local");
  assert.equal(providerEndpointScope("http://localhost:1234/v1"), "local");
  assert.equal(providerEndpointScope("https://api.deepseek.com"), "remote");
  assert.equal(providerTransportIssue("http://example.com/v1", "sk-live")?.code, "PROVIDER_INSECURE_HTTP", "non-loopback HTTP must block");
  assert.equal(providerTransportIssue("http://example.com/v1", ""), null);
  assert.equal(providerTransportIssue("https://example.com/v1", "sk-live"), null);
  assert.equal(providerTransportIssue("http://127.0.0.1:11434/v1", "sk-live"), null);
  assert.equal(classifyProviderNetworkError(Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }), "local").code, "AI_LOCAL_SERVICE_UNREACHABLE");
  assert.equal(classifyProviderNetworkError(Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } }), "remote").code, "AI_REMOTE_NETWORK_UNREACHABLE");

  assert.equal(parseSseLine("data: {\"x\":1}").kind, "data");
  assert.equal(parseSseLine(": heartbeat").kind, "control");
  assert.equal(parseSseLine("event: done").kind, "control");
  assert.equal(parseSseLine("not an sse field").kind, "malformed");
  assert.equal(isTerminalClientEvent({ type: "done" }), true);
  assert.equal(isTerminalClientEvent({ type: "delta" }), false);
  assert.equal(isTerminalClientEvent({ type: "error" }), true);

  async function* slow() {
    yield "first";
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const timed = withStreamTimeouts(slow(), { connectTimeoutMs: 20, idleTimeoutMs: 10, signal: undefined });
  const iterator = timed[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value, "first");
  await assert.rejects(iterator.next(), (error) => error.code === "AI_IDLE_TIMEOUT");

  const deadline = createRunDeadline(undefined, 10);
  assert.equal(deadline.timedOut(), false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(deadline.timedOut(), true);
  deadline.cleanup();

  const provider = {
    id: "prov_test", name: "gateway-test", kind: "deepseek", baseUrl: "https://example.com/v1",
    apiKey: "sk-canary", models: [], enabled: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  const originalFetch = globalThis.fetch;
  async function errorFrom(response) {
    globalThis.fetch = async () => response;
    try {
      for await (const _chunk of streamCompletion({ provider, model: "m", messages: [{ role: "user", content: "hi" }] })) { /* consume */ }
      return null;
    } catch (error) {
      return error;
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  const jsonError = await errorFrom(new Response('{"error":{"message":"bad key"}}', { status: 200, headers: { "content-type": "application/json" } }));
  assert.equal(jsonError?.childCode, "AI_HTTP_200_JSON_ERROR");
  const malformed = await errorFrom(new Response('not an sse field\n\n', { status: 200, headers: { "content-type": "text/event-stream" } }));
  assert.equal(malformed?.code, "AI_STREAM_MALFORMED");
  const truncated = await errorFrom(new Response('data: {"choices":[{"delta":{"content":"a"}}]}\n\ndata: {"choices":[{"delta":{"content":"b"}}]}\n\n', { status: 200, headers: { "content-type": "text/event-stream" } }));
  assert.equal(truncated?.code, "AI_STREAM_TRUNCATED");
  const empty = await errorFrom(new Response("data: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } }));
  assert.equal(empty?.code, "AI_STREAM_EMPTY_RESPONSE");
  const valid = await (async () => {
    globalThis.fetch = async () => new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200, headers: { "content-type": "text/event-stream" } });
    try {
      const chunks = [];
      for await (const chunk of streamCompletion({ provider, model: "m", messages: [{ role: "user", content: "hi" }] })) chunks.push(chunk);
      return chunks;
    } finally {
      globalThis.fetch = originalFetch;
    }
  })();
  assert.ok(valid.some((chunk) => chunk.type === "delta" && chunk.text === "ok"));

  globalThis.fetch = async () => new Response('data: {"type":"delta","text":"x"}\n\n', { status: 200, headers: { "content-type": "text/event-stream" } });
  try {
    await assert.rejects(
      streamAiChat({ novelId: "n", message: "hi" }, { onEvent: () => undefined }),
      (error) => error?.details?.code === "AI_STREAM_TRUNCATED",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
  globalThis.fetch = async () => new Response('data: {"type":"delta","text":"x"}\n\ndata: {"type":"done","usage":{}}\n\n', { status: 200, headers: { "content-type": "text/event-stream" } });
  try {
    await streamAiChat({ novelId: "n", message: "hi" }, { onEvent: () => undefined });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(openAiEndpointUrl({ ...provider, baseUrl: "https://api.deepseek.com" }, "embeddings"), "https://api.deepseek.com/v1/embeddings");
  assert.equal(openAiEndpointUrl({ ...provider, baseUrl: "https://api.deepseek.com/v1" }, "embeddings"), "https://api.deepseek.com/v1/embeddings");
  assert.equal(openAiEndpointUrl({ ...provider, baseUrl: "https://api.deepseek.com/v1/models" }, "models"), "https://api.deepseek.com/v1/models");

  const insecureProbe = await probeProvider({ ...provider, baseUrl: "http://example.com/v1" }, "m");
  assert.equal(insecureProbe.ok, false);
  assert.match(insecureProbe.message, /HTTPS/);

  let seenRedirectMode = "";
  globalThis.fetch = async (_url, init) => {
    seenRedirectMode = init?.redirect ?? "";
    return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  try {
    await probeProvider(provider, "m");
    assert.equal(seenRedirectMode, "error", "provider-probe must set redirect: error");
  } finally {
    globalThis.fetch = originalFetch;
  }

  let attempts429 = 0;
  globalThis.fetch = async () => {
    attempts429 += 1;
    if (attempts429 === 1) {
      return new Response("rate limited", { status: 429, headers: { "retry-after": "0" } });
    }
    return new Response('data: {"choices":[{"delta":{"content":"retried"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  };
  try {
    const retriedChunks = [];
    for await (const chunk of streamCompletion({ provider, model: "m", messages: [{ role: "user", content: "hi" }] })) {
      retriedChunks.push(chunk);
    }
    assert.equal(attempts429, 2, "transient 429 before first chunk should retry");
    assert.ok(retriedChunks.some((chunk) => chunk.type === "delta" && chunk.text === "retried"));
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("P1 AI gateway: ok");
} finally {
  await rm(dir, { recursive: true, force: true });
}

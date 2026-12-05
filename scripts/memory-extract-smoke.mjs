/**
 * Card P1-2 End-to-End API & Extraction Smoke Suite (against dist/standalone/server.mjs):
 * 1. Standalone auth protection (401 without token/cookie, 200 with x-yanfield-token + Sec-Fetch-Site)
 * 2. 150-char auto_switch throttle (BELOW_CHAR_THRESHOLD skips LLM; >=150 chars proceeds)
 * 3. Fact deduplication (reusing facts.id), misinformed confidence, and invalid reference sanitization warnings[]
 * 4. Concurrent extraction lock (409 ALREADY_EXTRACTING) and mid-flight edit guard (409 STALE_CONTENT_HASH)
 * 5. Malformed LLM output (1 repair retry -> 422 EXTRACTION_VALIDATION_FAILED -> safe fallback to dirty)
 * 6. Diff confirmation (POST /api/memory/diffs/[chapterId]) -> facts UUID, ledger/*.json flush, upstream_cascade
 * 7. Hooks CRUD (/api/memory/hooks) & FTS5/LIKE search (/api/memory/search)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-memory-p12-"));
const dbPath = path.join(dir, "yanfield.db");

// -----------------------------------------------------------------------------
// Mock OpenAI-compatible HTTP server (SSE streaming + programmable queue)
// -----------------------------------------------------------------------------
const mockQueue = [];
let mockCallCount = 0;

function sendSseCompletion(res, text) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const chunk1 = JSON.stringify({
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
  });
  const chunk2 = JSON.stringify({
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 },
  });
  res.write(`data: ${chunk1}\n\n`);
  res.write(`data: ${chunk2}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}

const mockServer = http.createServer(async (req, res) => {
  if (req.method === "POST" && req.url?.startsWith("/v1/chat/completions")) {
    mockCallCount += 1;
    for await (const _ of req) {
      /* drain */
    }
    const next = mockQueue.shift();
    if (!next) {
      sendSseCompletion(res, "{}");
      return;
    }
    const result = typeof next === "function" ? await next() : next;
    sendSseCompletion(res, typeof result === "string" ? result : JSON.stringify(result));
    return;
  }
  if (req.method === "GET" && req.url?.startsWith("/v1/models")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: "mock-extractor" }] }));
    return;
  }
  res.writeHead(404);
  res.end();
});

await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
const mockPort = mockServer.address().port;
const mockBaseUrl = `http://127.0.0.1:${mockPort}/v1`;

// -----------------------------------------------------------------------------
// Spawn standalone server
// -----------------------------------------------------------------------------
const serverPath = path.join(root, "dist", "standalone", "server.mjs");
assert.ok(existsSync(serverPath), "dist/standalone/server.mjs must exist (run build-standalone first)");

const proc = spawn(process.execPath, [serverPath], {
  cwd: root,
  env: {
    ...process.env,
    YANFIELD_DB_PATH: dbPath,
    YANFIELD_PORT: "0",
    YANFIELD_HOST: "127.0.0.1",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let baseUrl = "";
let token = "";

try {
  await new Promise((resolve, reject) => {
    let stdout = "";
    const timer = setTimeout(() => reject(new Error(`Standalone server startup timeout. stdout=${stdout}`)), 15000);
    proc.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.trim().startsWith("{")) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed.event === "yanfield-standalone-ready") {
            baseUrl = parsed.url;
            token = parsed.token;
            clearTimeout(timer);
            resolve();
          }
        } catch {
          /* keep waiting */
        }
      }
    });
    proc.stderr.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Standalone server exited early with code ${code}: ${stdout}`));
    });
  });

  async function api(routePath, init = {}) {
    const fullPath = routePath.startsWith("/yanfield/") ? routePath : `/yanfield${routePath}`;
    const headers = {
      "Content-Type": "application/json",
      "x-yanfield-token": token,
      Origin: baseUrl,
      "Sec-Fetch-Site": "same-origin",
      ...(init.headers ?? {}),
    };
    const res = await fetch(`${baseUrl}${fullPath}`, { ...init, headers });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json };
  }

  // 1. Auth check: unauthenticated request must return 401
  const unauthRes = await fetch(`${baseUrl}/yanfield/api/memory/snapshot?novelId=nov_x`);
  assert.equal(unauthRes.status, 401, "Unauthenticated /yanfield/api/memory/snapshot must return 401");

  // 2. Configure mock provider & settings
  const provRes = await api("/api/providers", {
    method: "POST",
    body: JSON.stringify({
      name: "Mock Extractor Provider",
      kind: "deepseek",
      baseUrl: mockBaseUrl,
      apiKey: "sk-mock-key",
      models: [{ id: "mock-extractor", label: "Mock Extractor", contextWindow: 32000 }],
      enabled: true,
    }),
  });
  assert.ok(provRes.status === 200 || provRes.status === 201, `Create provider failed: ${JSON.stringify(provRes.json)}`);
  const providerId = provRes.json.id;

  const settingsRes = await api("/api/settings", {
    method: "PATCH",
    body: JSON.stringify({
      models: {
        chat: { providerId, model: "mock-extractor" },
        prose: { providerId, model: "mock-extractor" },
      },
      memoryAutoExtractOnLeave: false,
      memoryAutoExtractMinCharDelta: 150,
    }),
  });
  assert.equal(settingsRes.status, 200);
  assert.equal(settingsRes.json.memoryAutoExtractOnLeave, false);
  assert.equal(settingsRes.json.memoryAutoExtractMinCharDelta, 150);

  // Create novel, 2 chapters, 2 character cards, and rebuild memory.db
  const novelRes = await api("/api/novels", {
    method: "POST",
    body: JSON.stringify({ title: "P1-2 抽取冒烟测试", genre: "悬疑", targetWords: 50000 }),
  });
  assert.ok(novelRes.status === 200 || novelRes.status === 201);
  const novelId = novelRes.json.id;

  const charLinRes = await api(`/api/characters`, {
    method: "POST",
    body: JSON.stringify({ novelId, name: "林墨", role: "protagonist", personality: "冷静", appearance: "黑衣", background: "捕快" }),
  });
  assert.ok(charLinRes.status === 200 || charLinRes.status === 201, `Create char1 failed: ${JSON.stringify(charLinRes)}`);
  const charLinId = charLinRes.json.id;

  const charShenRes = await api(`/api/characters`, {
    method: "POST",
    body: JSON.stringify({ novelId, name: "沈青", role: "supporting", personality: "深沉", appearance: "青衫", background: "师兄" }),
  });
  assert.ok(charShenRes.status === 200 || charShenRes.status === 201, `Create char2 failed: ${JSON.stringify(charShenRes)}`);
  const charShenId = charShenRes.json.id;

  const ch1Res = await api(`/api/chapters`, {
    method: "POST",
    body: JSON.stringify({ novelId, title: "第一章 夜探客栈", content: "<p>短正文。</p>" }),
  });
  assert.ok(ch1Res.status === 200 || ch1Res.status === 201, `Create ch1 failed: ${JSON.stringify(ch1Res)}`);
  const ch1Id = ch1Res.json.id;

  const ch2Res = await api(`/api/chapters`, {
    method: "POST",
    body: JSON.stringify({
      novelId,
      title: "第二章 赝品疑云",
      content: `<p>${"沈青在北境驿站散布假消息，让林墨误以为真虎符仍在客栈匾额后。".repeat(6)}</p>`,
    }),
  });
  assert.ok(ch2Res.status === 200 || ch2Res.status === 201, `Create ch2 failed: ${JSON.stringify(ch2Res)}`);
  const ch2Id = ch2Res.json.id;

  const rebuildRes = await api("/api/memory/rebuild", {
    method: "POST",
    body: JSON.stringify({ novelId }),
  });
  assert.equal(rebuildRes.status, 200, `Rebuild failed: ${JSON.stringify(rebuildRes.json)}`);

  // 3. Establish ch1 baseline via manual extract + confirm, then test 150-char auto_switch throttle
  mockQueue.push({
    time_cursor_delta: "第一章初",
    touched_entity_ids: [charLinId],
    entity_ops: [],
    new_facts: [],
    knowledge_edges: [],
    hook_ops: [],
    proposed_summary_200: "第一章初始基线摘要：林墨初至青云镇客栈，暂未发现异常线索。",
  });
  const baseExtRes = await api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch1Id, trigger: "manual" }),
  });
  assert.equal(baseExtRes.status, 200, `Baseline extract failed: ${JSON.stringify(baseExtRes.json)}`);
  const baseConfirm = await api(`/api/memory/diffs/${ch1Id}`, {
    method: "POST",
    body: JSON.stringify({
      novelId,
      diffId: baseExtRes.json.diffId,
      time_cursor_delta: baseExtRes.json.proposal.time_cursor_delta,
      touched_entity_ids: baseExtRes.json.proposal.touched_entity_ids,
      entity_ops: baseExtRes.json.proposal.entity_ops,
      new_facts: baseExtRes.json.proposal.new_facts,
      knowledge_edges: baseExtRes.json.proposal.knowledge_edges,
      hook_ops: baseExtRes.json.proposal.hook_ops,
      summary_200: baseExtRes.json.proposal.proposed_summary_200,
    }),
  });
  assert.equal(baseConfirm.status, 200);

  const patchSmallRes = await api(`/api/chapters/${ch1Id}`, {
    method: "PATCH",
    body: JSON.stringify({ content: "<p>短正文。林墨走进客栈喝了一杯茶。</p>" }),
  });
  assert.equal(patchSmallRes.status, 200);
  assert.equal(patchSmallRes.json.memoryExtractionHint?.shouldRun, false);
  assert.equal(patchSmallRes.json.memoryExtractionHint?.reason, "BELOW_CHAR_THRESHOLD");

  const callsBeforeSkip = mockCallCount;
  const skipExtractRes = await api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch1Id, trigger: "auto_switch" }),
  });
  assert.equal(skipExtractRes.status, 200);
  assert.equal(skipExtractRes.json.skipped, true);
  assert.equal(skipExtractRes.json.reason, "BELOW_CHAR_THRESHOLD");
  assert.equal(mockCallCount, callsBeforeSkip, "Skipped auto_switch must NOT call LLM");

  // Edit ch1 >= 150 chars
  const longBody1 = "林墨在青云镇客栈二楼天字号房暗中查探，发现匾额之后藏着半枚青铜虎符与一封密信，右臂旧伤隐隐作痛。".repeat(4);
  const patchBigRes = await api(`/api/chapters/${ch1Id}`, {
    method: "PATCH",
    body: JSON.stringify({ content: `<p>${longBody1}</p>` }),
  });
  assert.equal(patchBigRes.status, 200);
  assert.equal(patchBigRes.json.memoryExtractionHint?.shouldRun, true);

  // 4. Extract ch1 (with invalid entity_id for sanitization check + NEW_FACT_1 + plant hook)
  mockQueue.push({
    time_cursor_delta: "第一章末 · 亥时",
    touched_entity_ids: [charLinId, "char_ghost_invalid"],
    entity_ops: [
      { op: "set", entity_id: charLinId, field: "location", new_value: "青云镇客栈天字号房", evidence: "林墨在青云镇客栈二楼天字号房" },
      { op: "set", entity_id: "char_ghost_invalid", field: "location", new_value: "虚空", evidence: "幻觉" },
    ],
    new_facts: [
      { temp_key: "NEW_FACT_1", summary: "客栈匾额后藏有半枚青铜虎符与密信", is_secret: true },
    ],
    knowledge_edges: [
      {
        character_id: charLinId,
        fact_ref: "NEW_FACT_1",
        source_type: "document",
        confidence: "certain",
        source_entity_id: null,
        evidence_excerpt: "发现匾额之后藏着半枚青铜虎符与一封密信",
      },
      {
        character_id: "char_ghost_invalid",
        fact_ref: "NEW_FACT_1",
        source_type: "witnessed",
        confidence: "certain",
        evidence_excerpt: "幻觉角色",
      },
    ],
    hook_ops: [
      {
        op: "plant",
        title: "半枚青铜虎符归属",
        description: "林墨在客栈匾额后发现半枚青铜虎符，另一半下落不明",
        expected_payoff_seq: 5,
        priority: "high",
        entity_ids: [charLinId, "char_ghost_invalid"],
      },
    ],
    proposed_summary_200: "第一章摘要：林墨夜探青云镇客栈天字号房，在匾额后发现半枚青铜虎符与密信，右臂旧伤隐隐作痛。",
  });

  const ext1Res = await api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch1Id, trigger: "auto_switch" }),
  });
  assert.equal(ext1Res.status, 200, `Extract ch1 failed: ${JSON.stringify(ext1Res.json)}`);
  assert.equal(ext1Res.json.skipped, false);
  assert.equal(ext1Res.json.state, "pending_review");
  assert.ok(ext1Res.json.warnings.length >= 2, "Sanitizer should warn about dropped invalid entity refs");

  // GET diff for review
  const getDiff1 = await api(`/api/memory/diffs/${ch1Id}?novelId=${encodeURIComponent(novelId)}`);
  assert.equal(getDiff1.status, 200);
  assert.equal(getDiff1.json.diff?.id, ext1Res.json.diffId);
  assert.equal(getDiff1.json.diff?.isStale, false);

  // Confirm ch1 diff -> writes real UUID fact + ledger/*.json
  const confirm1 = await api(`/api/memory/diffs/${ch1Id}`, {
    method: "POST",
    body: JSON.stringify({
      novelId,
      diffId: ext1Res.json.diffId,
      time_cursor_delta: ext1Res.json.proposal.time_cursor_delta,
      touched_entity_ids: ext1Res.json.proposal.touched_entity_ids,
      entity_ops: ext1Res.json.proposal.entity_ops,
      new_facts: ext1Res.json.proposal.new_facts,
      knowledge_edges: ext1Res.json.proposal.knowledge_edges,
      hook_ops: ext1Res.json.proposal.hook_ops,
      summary_200: ext1Res.json.proposal.proposed_summary_200,
    }),
  });
  assert.equal(confirm1.status, 200, `Confirm ch1 failed: ${JSON.stringify(confirm1.json)}`);
  const realFactId = confirm1.json.createdFactMap.NEW_FACT_1;
  assert.ok(realFactId && realFactId.startsWith("fact_"), "NEW_FACT_1 must resolve to persisted fact UUID");

  // Verify ledger/*.json exists on disk (facts, diffs, summaries)
  const factsLedgerPath = path.join(dir, "books", novelId, "ledger", "facts.json");
  const summariesLedgerPath = path.join(dir, "books", novelId, "ledger", "summaries.json");
  const ch1DiffLedgerPath = path.join(dir, "books", novelId, "ledger", "diffs", `${ch1Id}.json`);
  assert.ok(existsSync(factsLedgerPath), "ledger/facts.json must be flushed after confirm");
  assert.ok(existsSync(summariesLedgerPath), "ledger/summaries.json must be flushed after confirm");
  assert.ok(existsSync(ch1DiffLedgerPath), "ledger/diffs/<ch1Id>.json must be flushed after confirm");
  const ledgerRaw = await readFile(ch1DiffLedgerPath, "utf8");
  assert.ok(ledgerRaw.includes("青云镇客栈天字号房"));
  const summariesRaw = await readFile(summariesLedgerPath, "utf8");
  assert.ok(summariesRaw.includes("第一章摘要：林墨夜探青云镇客栈天字号房"), "summaries.json must persist chapter_summary_200");

  // Extract ch2 reusing realFactId + misinformed edge
  mockQueue.push({
    time_cursor_delta: "第二章末 · 子时",
    touched_entity_ids: [charShenId],
    entity_ops: [
      { op: "set", entity_id: charShenId, field: "location", new_value: "北境驿站", evidence: "沈青在北境驿站散布假消息" },
    ],
    new_facts: [],
    knowledge_edges: [
      {
        character_id: charShenId,
        fact_ref: realFactId,
        source_type: "heard",
        confidence: "misinformed",
        source_entity_id: charLinId,
        evidence_excerpt: "沈青误信了假消息",
      },
    ],
    hook_ops: [],
    proposed_summary_200: "第二章摘要：沈青在北境驿站散布假消息，林墨与沈青对虎符的认知出现偏差。",
  });
  const ext2Res = await api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch2Id, trigger: "manual" }),
  });
  assert.equal(ext2Res.status, 200);
  const confirm2 = await api(`/api/memory/diffs/${ch2Id}`, {
    method: "POST",
    body: JSON.stringify({
      novelId,
      diffId: ext2Res.json.diffId,
      time_cursor_delta: ext2Res.json.proposal.time_cursor_delta,
      touched_entity_ids: ext2Res.json.proposal.touched_entity_ids,
      entity_ops: ext2Res.json.proposal.entity_ops,
      new_facts: ext2Res.json.proposal.new_facts,
      knowledge_edges: ext2Res.json.proposal.knowledge_edges,
      hook_ops: ext2Res.json.proposal.hook_ops,
      summary_200: ext2Res.json.proposal.proposed_summary_200,
    }),
  });
  assert.equal(confirm2.status, 200);

  // 5. Concurrent lock (409 ALREADY_EXTRACTING) & mid-flight stale hash (409 STALE_CONTENT_HASH)
  let releaseSlowLlm;
  const slowGate = new Promise((resolve) => {
    releaseSlowLlm = resolve;
  });
  let notifySlowStarted;
  const slowStarted = new Promise((resolve) => {
    notifySlowStarted = resolve;
  });

  mockQueue.push(async () => {
    notifySlowStarted();
    await slowGate;
    return {
      time_cursor_delta: null,
      touched_entity_ids: [],
      entity_ops: [],
      new_facts: [],
      knowledge_edges: [],
      hook_ops: [],
      proposed_summary_200: "第二章更新摘要：测试并发锁与正文哈希守卫的完整流程。",
    };
  });

  // Edit ch2 so it transitions from verified -> dirty before re-extracting
  const dirtyCh2Res = await api(`/api/chapters/${ch2Id}`, {
    method: "PATCH",
    body: JSON.stringify({ content: "<p>第二章修订版：沈青在北境驿站继续散布假消息，准备测试并发锁。</p>" }),
  });
  assert.equal(dirtyCh2Res.status, 200);

  const slowPromise = api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch2Id, trigger: "manual" }),
  });
  await Promise.race([
    slowStarted,
    slowPromise.then((r) => {
      throw new Error(`slowPromise finished before mock LLM started: ${JSON.stringify(r)}`);
    }),
  ]);

  const concurrentRes = await api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch2Id, trigger: "manual" }),
  });
  assert.equal(concurrentRes.status, 409);
  assert.equal(concurrentRes.json.error?.code, "ALREADY_EXTRACTING");

  // Mutate ch2 content while extracting -> must fail with 409 STALE_CONTENT_HASH
  await api(`/api/chapters/${ch2Id}`, {
    method: "PATCH",
    body: JSON.stringify({ content: "<p>第二章正文在抽取中途被作者改写，内容已完全变化，足以触发哈希守卫。</p>" }),
  });
  releaseSlowLlm();
  const slowResult = await slowPromise;
  assert.equal(slowResult.status, 409);
  assert.equal(slowResult.json.error?.code, "STALE_CONTENT_HASH");

  // 6. Malformed LLM output (2 attempts -> 422 EXTRACTION_VALIDATION_FAILED -> safe fallback to dirty)
  mockQueue.push("NOT VALID JSON AT ALL");
  mockQueue.push("{ \"broken\": true }");
  const badExtRes = await api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch2Id, trigger: "manual" }),
  });
  assert.equal(badExtRes.status, 422);
  assert.equal(badExtRes.json.error?.code, "EXTRACTION_VALIDATION_FAILED");

  const snapAfterBad = await api(`/api/memory/snapshot?novelId=${encodeURIComponent(novelId)}`);
  assert.equal(snapAfterBad.status, 200);
  const ch2Snap = snapAfterBad.json.chapters.find((c) => c.id === ch2Id);
  assert.equal(ch2Snap?.state, "dirty", "Failed extraction must safely roll chapter back to dirty");

  // 6b. Dangling reference check (422 DANGLING_REFERENCE, never 500) & expectedContentHash 409 + DELETE reject
  mockQueue.push({
    time_cursor_delta: null,
    touched_entity_ids: [charShenId],
    entity_ops: [],
    new_facts: [{ temp_key: "NEW_FACT_1", summary: "沈青暗中藏起伪造的驿站印信", is_secret: true }],
    knowledge_edges: [
      {
        character_id: charShenId,
        fact_ref: "NEW_FACT_1",
        source_type: "witnessed",
        confidence: "certain",
        evidence_excerpt: "沈青暗中藏起印信",
      },
    ],
    hook_ops: [],
    proposed_summary_200: "第二章测试摘要：用于验证悬空引用拦截、双Hash校验与驳回回退逻辑。",
  });
  const extDangle = await api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch2Id, trigger: "manual" }),
  });
  assert.equal(extDangle.status, 200);
  const danglingRes = await api(`/api/memory/diffs/${ch2Id}`, {
    method: "POST",
    body: JSON.stringify({
      novelId,
      diffId: extDangle.json.diffId,
      entity_ops: [],
      new_facts: [], // Author unchecked NEW_FACT_1 while keeping edge referencing NEW_FACT_1
      knowledge_edges: extDangle.json.proposal.knowledge_edges,
      hook_ops: [],
      summary_200: extDangle.json.proposal.proposed_summary_200,
    }),
  });
  assert.equal(danglingRes.status, 422);
  assert.equal(danglingRes.json.error?.code, "DANGLING_REFERENCE");

  const rejectRes = await api(`/api/memory/diffs/${ch2Id}?novelId=${encodeURIComponent(novelId)}`, {
    method: "DELETE",
  });
  assert.equal(rejectRes.status, 200);
  assert.equal(rejectRes.json.state, "dirty");

  // Re-extract ch2 and test expectedContentHash mismatch commits dirty + throws 409 STALE_CONTENT_HASH
  mockQueue.push({
    time_cursor_delta: null,
    touched_entity_ids: [],
    entity_ops: [],
    new_facts: [],
    knowledge_edges: [],
    hook_ops: [],
    proposed_summary_200: "第二章再次抽取摘要：用于验证 expectedContentHash 不匹配时先提交 dirty 再抛 409。",
  });
  const extStaleClient = await api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch2Id, trigger: "manual" }),
  });
  assert.equal(extStaleClient.status, 200);
  const staleConfirmRes = await api(`/api/memory/diffs/${ch2Id}`, {
    method: "POST",
    body: JSON.stringify({
      novelId,
      diffId: extStaleClient.json.diffId,
      expectedContentHash: "outdated_client_hash_000",
      entity_ops: [],
      new_facts: [],
      knowledge_edges: [],
      hook_ops: [],
      summary_200: extStaleClient.json.proposal.proposed_summary_200,
    }),
  });
  assert.equal(staleConfirmRes.status, 409);
  assert.equal(staleConfirmRes.json.error?.code, "STALE_CONTENT_HASH");
  const snapAfterStale = await api(`/api/memory/snapshot?novelId=${encodeURIComponent(novelId)}`);
  assert.equal(snapAfterStale.json.chapters.find((c) => c.id === ch2Id)?.state, "dirty");

  // 6c. Edit & save chapter while diff is open (pre-rejects diff on save) -> confirm still returns 409 STALE_CONTENT_HASH (not 404);
  // and re-submitting an already verified diffId returns 409 INVALID_STATE_TRANSITION.
  mockQueue.push({
    time_cursor_delta: null,
    touched_entity_ids: [],
    entity_ops: [],
    new_facts: [],
    knowledge_edges: [],
    hook_ops: [],
    proposed_summary_200: "第二章审阅期改稿测试摘要：正文保存后再点确认应返回 409 STALE_CONTENT_HASH。",
  });
  const extEditDuringReview = await api("/api/memory/extract", {
    method: "POST",
    body: JSON.stringify({ novelId, chapterId: ch2Id, trigger: "manual" }),
  });
  assert.equal(extEditDuringReview.status, 200);
  await api(`/api/chapters/${ch2Id}`, {
    method: "PATCH",
    body: JSON.stringify({ content: "<p>第二章正文在审阅卡片打开期间被作者保存改写，应触发 409 STALE_CONTENT_HASH。</p>" }),
  });
  const staleAfterSaveRes = await api(`/api/memory/diffs/${ch2Id}`, {
    method: "POST",
    body: JSON.stringify({
      novelId,
      diffId: extEditDuringReview.json.diffId,
      entity_ops: [],
      new_facts: [],
      knowledge_edges: [],
      hook_ops: [],
      summary_200: extEditDuringReview.json.proposal.proposed_summary_200,
    }),
  });
  assert.equal(staleAfterSaveRes.status, 409);
  assert.equal(staleAfterSaveRes.json.error?.code, "STALE_CONTENT_HASH");

  const dupVerifiedRes = await api(`/api/memory/diffs/${ch1Id}`, {
    method: "POST",
    body: JSON.stringify({
      novelId,
      diffId: ext1Res.json.diffId,
      entity_ops: [],
      new_facts: [],
      knowledge_edges: [],
      hook_ops: [],
      summary_200: "重复提交已 verified 提案应被状态冲突拒绝。",
    }),
  });
  assert.equal(dupVerifiedRes.status, 409);
  assert.equal(dupVerifiedRes.json.error?.code, "INVALID_STATE_TRANSITION");

  // 7. Hooks CRUD & Search API
  const createHookRes = await api("/api/memory/hooks", {
    method: "POST",
    body: JSON.stringify({
      novelId,
      title: "手动伏笔：暗桩暗号",
      description: "林墨在驿站墙角留下三道刻痕作为暗桩暗号",
      plantedChapterId: ch1Id,
      priority: "normal",
      entityIds: [charLinId],
    }),
  });
  assert.equal(createHookRes.status, 201);
  const createdHookId = createHookRes.json.hook.id;

  const listHooksRes = await api(`/api/memory/hooks?novelId=${encodeURIComponent(novelId)}&state=open`);
  assert.equal(listHooksRes.status, 200);
  assert.ok(listHooksRes.json.hooks.some((h) => h.id === createdHookId));

  const patchHookRes = await api("/api/memory/hooks", {
    method: "PATCH",
    body: JSON.stringify({ novelId, hookId: createdHookId, state: "closed", closedChapterId: ch2Id }),
  });
  assert.equal(patchHookRes.status, 200);
  assert.equal(patchHookRes.json.hook.state, "closed");

  const search2Char = await api(`/api/memory/search?novelId=${encodeURIComponent(novelId)}&q=${encodeURIComponent("虎符")}`);
  assert.equal(search2Char.status, 200);
  assert.ok(search2Char.json.chapters.length >= 1);
  assert.ok(search2Char.json.facts.length >= 1);

  const search3Char = await api(`/api/memory/search?novelId=${encodeURIComponent(novelId)}&q=${encodeURIComponent("青云镇")}`);
  assert.equal(search3Char.status, 200);
  assert.ok(search3Char.json.chapters.length >= 1);

  console.log("P1-2 memory-extract-smoke.mjs: ALL 7 ASSERTION GROUPS PASSED");
} finally {
  proc.kill();
  mockServer.closeAllConnections?.();
  mockServer.close();
  await new Promise((r) => setTimeout(r, 200));
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

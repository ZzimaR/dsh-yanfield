/** L2 热梗 API/数据库烟测：CRUD、去重、订阅、梗包、手动计次。 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-l2-meme-"));
let server;

async function startServer() {
  const child = spawn(process.execPath, [path.join(root, "dist/standalone/server.mjs")], {
    env: { ...process.env, YANFIELD_DB_PATH: path.join(dir, "meme.db"), YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += String(chunk) });
  child.stderr.on("data", (chunk) => { stderr += String(chunk) });
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server not ready\n${stdout}\n${stderr}`)), 30000);
    const check = () => {
      for (const line of stdout.split(/\r?\n/)) {
        try {
          const parsed = JSON.parse(line);
          if (parsed.event === "yanfield-standalone-ready") { clearTimeout(timer); resolve(parsed); return }
        } catch {}
      }
    };
    child.stdout.on("data", check);
    check();
  });
  return { child, base: `${ready.url}/yanfield/api`, token: ready.token };
}

async function stopServer(handle) {
  if (!handle) return;
  handle.child.kill();
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000);
    handle.child.once("exit", () => { clearTimeout(timer); resolve() });
  });
}

async function json(route, method = "GET", body) {
  const response = await fetch(server.base + route, {
    method,
    headers: { "x-yanfield-token": server.token, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let value = text;
  try { value = JSON.parse(text) } catch {}
  return { status: response.status, value, text };
}

try {
  server = await startServer();
  const novel = await json("/novels", "POST", { title: "热梗烟测" });
  assert.equal(novel.status, 201, novel.text);
  const chapter = await json("/chapters", "POST", { novelId: novel.value.id, title: "第一章", content: "<p>他笑了。</p>" });
  assert.equal(chapter.status, 201, chapter.text);

  const created = await json("/memes", "POST", {
    novelId: novel.value.id, phrase: " 绝了！ ", category: "反讽", tags: ["短句"],
    tone: "冷", intensity: "light", adaptation: "adapted", cooldownDays: 7, source: "读稿笔记",
  });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.value.normalizedPhrase, "绝了");
  assert.equal(created.value.phrase, "绝了！");

  const duplicate = await json("/memes", "POST", { novelId: novel.value.id, phrase: "绝了" });
  assert.equal(duplicate.value.id, created.value.id, "同一范围规范化重复应返回已有梗");

  const listed = await json(`/memes?novelId=${encodeURIComponent(novel.value.id)}`);
  assert.equal(listed.status, 200, listed.text);
  assert.equal(listed.value.items.length, 1);
  assert.equal(listed.value.items[0].lastUsedAt, null);

  const sub = await json("/memes/subscriptions", "PUT", { novelId: novel.value.id, category: "反讽", enabled: true });
  assert.equal(sub.status, 200, sub.text);
  const subs = await json(`/memes/subscriptions?novelId=${encodeURIComponent(novel.value.id)}`);
  assert.equal(subs.value.items[0].enabled, true);

  const used = await json(`/memes/${created.value.id}/use`, "POST", { novelId: novel.value.id, chapterId: chapter.value.id });
  assert.equal(used.status, 201, used.text);
  assert.equal(used.value.source, "manual");
  assert.equal(used.value.mode, "direct");
  assert.equal(used.value.chapterNum, 1);

  const afterUse = await json(`/memes?novelId=${encodeURIComponent(novel.value.id)}`);
  assert.equal(afterUse.value.items[0].usageCount, 1);
  assert.ok(afterUse.value.items[0].lastUsedAt);

  const pack = await json(`/memes/pack?scope=book&novelId=${encodeURIComponent(novel.value.id)}`);
  assert.equal(pack.status, 200, pack.text);
  assert.equal(pack.value.format, "yanfield-memes");
  assert.equal(pack.value.memes.length, 1);
  assert.equal(pack.value.memes[0].phrase, "绝了！");

  const skip = await json("/memes/pack", "POST", { novelId: novel.value.id, pack: pack.value, strategy: "skip" });
  assert.equal(skip.status, 200, skip.text);
  assert.deepEqual(skip.value, { created: 0, updated: 0, deleted: 0 });

  const badSource = await json("/memes", "POST", { novelId: novel.value.id, phrase: "链接梗", source: "https://example.com" });
  assert.equal(badSource.status, 400, "梗来源不能是 URL");

  const globalPack = await json("/memes/pack?scope=library");
  assert.equal(globalPack.status, 200, globalPack.text);
  assert.equal(globalPack.value.scope, "library");

  // AI usage: only applyChanges records; undo removes.
  const aiMeme = await json("/memes", "POST", { novelId: novel.value.id, phrase: "AI专用梗", category: "测试" });
  assert.equal(aiMeme.status, 201, aiMeme.text);
  const now = new Date().toISOString();
  const agentRun = {
    id: "agent_meme_smoke", novelId: novel.value.id, chapterId: chapter.value.id, request: "热梗烟测",
    status: "ready", summary: "", error: "", steps: [],
    changes: [{
      id: "change_meme_smoke", kind: "chapter", targetId: chapter.value.id, title: chapter.value.title,
      reason: "smoke", before: chapter.value, after: { content: `${chapter.value.content}<p>AI专用梗</p>` }, state: "pending",
    }],
    references: [], usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, latencyMs: 0 },
    model: "", provider: "", preview: "", createdAt: now, updatedAt: now,
    requestContext: { memes: { ids: [aiMeme.value.id], intensity: "medium", adaptation: "direct" } },
  };
  const db = new DatabaseSync(path.join(dir, "meme.db"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("INSERT INTO agent_runs (id,novel_id,data,created_at) VALUES (?,?,?,?)")
      .run(agentRun.id, agentRun.novelId, JSON.stringify(agentRun), now);
  } finally {
    db.close();
  }
  const applied = await json(`/ai/agent/${agentRun.id}/apply`, "POST", { novelId: novel.value.id, selections: [{ id: "change_meme_smoke" }] });
  assert.equal(applied.status, 200, applied.text);
  const afterApply = (await json(`/memes?novelId=${encodeURIComponent(novel.value.id)}`)).value.items
    .find((item) => item.id === aiMeme.value.id);
  assert.equal(afterApply.usageCount, 1, "AI usage must be recorded on apply");
  const undone = await json(`/ai/agent/${agentRun.id}/apply`, "POST", { novelId: novel.value.id, op: "undo" });
  assert.equal(undone.status, 200, undone.text);
  const afterUndo = (await json(`/memes?novelId=${encodeURIComponent(novel.value.id)}`)).value.items
    .find((item) => item.id === aiMeme.value.id);
  assert.equal(afterUndo.usageCount, 0, "undo must remove AI usage");

  console.log("[yanfield] L2 meme smoke ok (CRUD, normalized dedupe, subscriptions, pack, manual usage, AI apply/undo usage)");
} finally {
  await stopServer(server);
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}

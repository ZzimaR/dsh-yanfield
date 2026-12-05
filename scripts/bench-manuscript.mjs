/**
 * Large Manuscript Benchmark (220 chapters, ~660k CJK characters).
 * Seeds an isolated temporary SQLite database and asserts regression ceilings
 * across tree metadata loads, FTS/LIKE search, context assembly, RAG chunking,
 * and encrypted .yanfield snapshot roundtrips.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-bench-manuscript-"));
process.env.YANFIELD_DB_PATH = path.join(dir, "bench.db");
process.env.YANFIELD_IN_DSH = "0";
delete process.env.YANFIELD_SECRET_KEY;

let closeDatabase;

try {
  const outfile = path.join(dir, "bench-bundle.mjs");
  const nextStub = path.join(dir, "next-server.mjs");
  await writeFile(nextStub, "export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) };\n");

  await build({
    stdin: {
      contents: [
        'export * from "@/lib/types"',
        'export * from "@/lib/repo"',
        'export { configureSecretStore } from "@/lib/secrets/store"',
        'export { getDb, closeDatabase, tx } from "@/lib/db"',
        'export { chunkText } from "@/lib/ai/rag"',
        'export { assembleContext } from "@/lib/ai/context"',
        'export { createChapterLock } from "@/lib/locks/repo"',
        'export { createSnapshot } from "@/lib/db/backup"',
        'export { encodeBackupAsync, decodeBackupAsync } from "@/lib/db/backup-file"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "bench-manuscript-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield"), "next/server": nextStub },
    logLevel: "silent",
  });

  const mod = await import(pathToFileURL(outfile).href);
  closeDatabase = mod.closeDatabase;
  mod.configureSecretStore({ dataDir: dir, desktop: false });
  mod.getDb();

  const baseParagraph =
    "风雪压低了城北的檐角，沈青拎着那盏油纸灯走过青石长街，袖中玄铁令发出轻微震颤。远处的更鼓敲过三响，驿道马蹄声穿过薄雾，带着两淮盐运旧案的腥气与密档残片。"; // ~80 chars
  const chapterBodyHtml = `<p>${baseParagraph.repeat(38)}</p>`; // ~3,040 CJK chars

  let novelId = "";
  const chapters = [];
  const tSeedStart = performance.now();
  mod.tx(() => {
    const novel = mod.createNovel({
      title: "雪夜长卷",
      genre: "悬疑",
      wordGoal: 1_000_000,
      targetChapters: 220,
      synopsis: "十卷两百二十章长篇大书稿性能基线样本。",
    });
    novelId = novel.id;

    const volumes = [];
    for (let v = 0; v < 10; v++) {
      volumes.push(mod.createVolume(novelId, { title: `第 ${v + 1} 卷`, orderIndex: v }));
    }

    for (let c = 0; c < 220; c++) {
      const vol = volumes[Math.floor(c / 22)];
      const anchor = c === 139 ? "玄铁古镜藏于地窖深处。" : "";
      const lockLine = c < 20 ? `第${c + 1}章不可改金句：寒梅映雪映孤灯。` : "";
      const ch = mod.createChapter(
        novelId,
        {
          volumeId: vol.id,
          orderIndex: c % 22,
          title: `第 ${c + 1} 章 长卷测试`,
          content: `${chapterBodyHtml}<p>${anchor}${lockLine}</p>`,
        },
        { trackWriting: false },
      );
      chapters.push(ch);
      if (c < 20) {
        mod.createChapterLock({
          novelId,
          chapterId: ch.id,
          quote: `第${c + 1}章不可改金句：寒梅映雪映孤灯。`,
        });
      }
    }

    for (let i = 0; i < 40; i++) {
      mod.createCharacter(novelId, {
        name: `角色${i + 1}`,
        role: i === 0 ? "protagonist" : "supporting",
        identity: `长卷人物第${i + 1}号`,
        currentState: "仍在调查城北旧案。",
        aiVisible: true,
      });
    }
    for (let i = 0; i < 30; i++) {
      mod.createWorld(novelId, {
        title: `设定条目${i + 1}`,
        importance: i < 5 ? "high" : "medium",
        summary: "关涉十卷势力与规制的基准条款。",
        aiVisible: true,
      });
    }
    for (let i = 0; i < 30; i++) {
      mod.createForeshadow(novelId, {
        title: `伏笔${i + 1}`,
        description: "与玄铁令及两淮密档相关的前情线索。",
        plantedChapterId: chapters[i]?.id ?? null,
        status: "planted",
      });
    }
  });
  const seedMs = performance.now() - tSeedStart;

  const tTreeStart = performance.now();
  const tree = mod.getNovelTree(novelId, false);
  const treeMs = performance.now() - tTreeStart;
  assert.equal(tree?.volumes.length, 10);

  const tListStart = performance.now();
  const metaList = mod.listChapters(novelId, false);
  const listMs = performance.now() - tListStart;
  assert.equal(metaList.length, 220);
  const totalChars = chapters.reduce((sum, ch) => sum + ch.wordCount, 0);

  const tSearchStart = performance.now();
  const ftsHits = mod.search("玄铁古镜", novelId);
  const likeHits = mod.search("古镜", novelId);
  const searchMs = performance.now() - tSearchStart;
  assert.equal(ftsHits.length >= 1, true);
  assert.equal(likeHits.length >= 1, true);

  const targetChapter = chapters[199]; // #200
  const tAssembleStart = performance.now();
  const ctx = mod.assembleContext({
    novelId,
    chapterId: targetChapter.id,
    config: { ...mod.DEFAULT_CONTEXT_CONFIG, contextBudget: 6000 },
    selection: "沈青收好玄铁令，推开沉重的木门。",
  });
  const assembleMs = performance.now() - tAssembleStart;
  assert.equal(ctx.chapterIndex, 200);
  assert.equal(ctx.tokens <= 6000, true);

  const tChunkStart = performance.now();
  let totalChunks = 0;
  for (const ch of chapters) {
    totalChunks += mod.chunkText(ch.content.replace(/<[^>]+>/g, " "), 900, 120).length;
  }
  const chunkMs = performance.now() - tChunkStart;
  assert.equal(totalChunks >= 660, true);

  const tBackupStart = performance.now();
  const snap = await mod.createSnapshot([novelId], false, {});
  const encryptedBuf = await mod.encodeBackupAsync(snap, "bench-passphrase");
  const decoded = await mod.decodeBackupAsync(encryptedBuf, "bench-passphrase");
  const backupMs = performance.now() - tBackupStart;
  assert.equal(decoded.encrypted, true);

  const report = {
    chapters: chapters.length,
    totalWords: totalChars,
    totalChunks,
    seedMs: Math.round(seedMs),
    treeMs: Math.round(treeMs),
    listMs: Math.round(listMs),
    searchMs: Math.round(searchMs),
    assembleMs: Math.round(assembleMs),
    chunkMs: Math.round(chunkMs),
    backupRoundtripMs: Math.round(backupMs),
    encryptedBackupBytes: encryptedBuf.length,
  };

  console.log(`Manuscript 220-chapter benchmark: ${JSON.stringify(report)}`);

  assert.equal(listMs < 500, true, `listChapters(false) exceeded 500ms: ${listMs}ms`);
  assert.equal(treeMs < 500, true, `getNovelTree(false) exceeded 500ms: ${treeMs}ms`);
  assert.equal(searchMs < 1000, true, `search() exceeded 1000ms: ${searchMs}ms`);
  assert.equal(assembleMs < 1500, true, `assembleContext() exceeded 1500ms: ${assembleMs}ms`);
  assert.equal(chunkMs < 2000, true, `chunkText() 220 chapters exceeded 2000ms: ${chunkMs}ms`);
  assert.equal(backupMs < 10000, true, `encrypted backup roundtrip exceeded 10000ms: ${backupMs}ms`);
} finally {
  closeDatabase?.();
  await rm(dir, { recursive: true, force: true });
}

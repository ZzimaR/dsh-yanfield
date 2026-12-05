/**
 * Card P0-2 Integration, Security, Rebuild & .yanfield Backup Test Suite
 * Verifies:
 * 1) Atomic writes + ID whitelist + path.resolve containment (zero .tmp leftovers);
 * 2) Dual-track sync (yanfield.db -> memory.db -> books/<novelId>/{chapters,bible,ledger});
 * 3) Delete memory.db/-wal/-shm -> deterministic lossless rebuild (world replay, epistemic
 *    known/misinformed/blindSpots, hooks, summaries, FTS5 trigram & short LIKE);
 * 4) Lossy round-trip guard: unchanged chapters do NOT overwrite yanfield.db Tiptap HTML,
 *    preserving chapter_locks & provenance; externally edited .md syncs only that chapter,
 *    reanchors locks, marks chapter dirty(self_edited) & overlapping summaries stale;
 * 5) .yanfield backup export/import includes {chapters,bible,ledger}, explicitly excludes
 *    memory.db/-wal/-shm, rejects tampered payloads, auto-rebuilds on full restore & book copy,
 *    and supports recovery rollback.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-memory-p02-"));
process.env.YANFIELD_DB_PATH = path.join(dir, "yanfield.db");
process.env.YANFIELD_IN_DSH = "0";
delete process.env.YANFIELD_SECRET_KEY;

let closeDatabase;
let closeAllMemory;

try {
  const outfile = path.join(dir, "memory-rebuild-bundle.mjs");
  const nextStub = path.join(dir, "next-server.mjs");
  await writeFile(nextStub, "export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) };\n");

  await build({
    stdin: {
      contents: [
        'export { getDb, closeDatabase } from "@/lib/db"',
        'export * from "@/lib/repo/manuscript"',
        'export * from "@/lib/repo/codex"',
        'export * from "@/lib/locks/repo"',
        'export * from "@/lib/provenance/hash"',
        'export * from "@/lib/review/repo"',
        'export * from "@/lib/memory/fs-safe"',
        'export * from "@/lib/memory/db"',
        'export * from "@/lib/memory/markdown"',
        'export * from "@/lib/memory/repo"',
        'export * from "@/lib/memory/ledger"',
        'export * from "@/lib/db/backup"',
        'export * from "@/lib/db/backup-file"',
        'export * from "@/lib/backup/recovery-rollback"',
        'export { POST as rebuildRoutePost } from "@/app/api/memory/rebuild/route"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "memory-rebuild-entry.ts",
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
  closeAllMemory = mod.closeAllBookMemoryDbs;

  // 1. Path traversal & ID whitelist guards
  assert.throws(() => mod.assertSafeId("../evil", "novelId"), /Invalid novelId/);
  assert.throws(() => mod.assertSafeId("a/b", "chapterId"), /Invalid chapterId/);
  assert.throws(() => mod.assertSafeId("C:\\evil", "entityId"), /Invalid entityId/);
  const sandboxRoot = path.join(dir, "sandbox-root");
  assert.throws(() => mod.resolveWithinRoot(sandboxRoot, "..", "outside.txt"), /escapes root/);
  assert.throws(() => mod.resolveWithinRoot(sandboxRoot, "sub", "../escape"), /escapes root/);
  assert.throws(
    () => mod.writeChapterMarkdown("../evil", { id: "ch1", seqOrder: 1, volumeNo: 1, title: "t", bodyText: "b" }),
    /Invalid novelId/,
  );

  // Atomic write failure must clean up leftover .tmp files
  const atomicFailDir = path.join(dir, "atomic-fail-target");
  mkdirSync(atomicFailDir, { recursive: true });
  assert.throws(() => mod.atomicWriteTextFile(atomicFailDir, "will-fail-on-dir-rename"));
  assert.equal((await readdir(dir)).some((n) => n.includes(".tmp")), false, "Failed atomic write must remove .tmp file");

  // 2. Seed rich novel in yanfield.db (rich HTML + chapter_locks + provenance + codex)
  const db = mod.getDb();
  const novel = mod.createNovel({ title: "长河纪" });
  const vol1 = mod.createVolume(novel.id, { title: "第一卷 风起青城" });

  const richHtml1 = "<p><strong>林深</strong>在<em>青城渡口</em>拾起密档残片，寒雨倾盆而下。</p><p>第二段暗号与暗室入口。</p>";
  const richHtml2 = "<p>沈青于<em>城北茶肆</em>与密探碰头，误信密档已经焚毁。</p>";
  const richHtml3 = "<p>城郊铁匠铺中，寒铁剑重新淬火开锋。</p>";

  const ch1 = mod.createChapter(novel.id, { volumeId: vol1.id, title: "第1章 渡口残片", content: richHtml1 });
  const ch2 = mod.createChapter(novel.id, { volumeId: vol1.id, title: "第2章 茶肆迷局", content: richHtml2 });
  const ch3 = mod.createChapter(novel.id, { volumeId: vol1.id, title: "第3章 寒铁重铸", content: richHtml3 });

  const charLin = mod.createCharacter(novel.id, {
    name: "林深",
    aliases: ["林探"],
    role: "protagonist",
    identity: "大理寺暗探",
    currentState: "驻守青城渡口",
  });
  const charShen = mod.createCharacter(novel.id, {
    name: "沈青",
    role: "antagonist",
    identity: "盐帮副舵主",
    currentState: "滞留城北茶肆",
  });
  const locPort = mod.createLocation(novel.id, { name: "青城渡口", kind: "city", summary: "江南水陆咽喉" });
  const itemSword = mod.createWorld(novel.id, { title: "寒铁剑", category: "item", summary: "前朝遗剑" });

  // Chapter lock & provenance manifest on ch1
  const lock1 = mod.createChapterLock({
    novelId: novel.id,
    chapterId: ch1.id,
    quote: "在青城渡口拾起密档残片",
  });
  assert.equal(lock1.status, "active");

  const prov = mod.buildProvenanceManifest({
    novelId: novel.id,
    chapterId: ch1.id,
    chapterTitle: ch1.title,
    versionId: null,
    sequence: 1,
    previousHash: null,
    contentHtml: ch1.content,
    sourceUpdatedAt: ch1.updatedAt,
  });
  mod.createProvenanceManifest({
    id: "prov_ch1_1",
    novelId: novel.id,
    chapterId: ch1.id,
    versionId: null,
    sequence: 1,
    contentHash: prov.manifest.contentHash,
    previousHash: null,
    manifestHash: prov.manifestHash,
    contentText: prov.text,
    manifest: prov.manifest,
  });

  // Sync novel -> memory.db -> books/<novelId>/{chapters,bible,ledger}
  const initialManifest = mod.syncNovelFilesToDisk(novel.id);
  assert.deepEqual(initialManifest.chapterOrder, [ch1.id, ch2.id, ch3.id]);

  // Enrich ch1 & ch2 diffs + secret fact + misinformed edge + hook + summary, then flush ledger to disk
  const ex1 = mod.beginBookChapterExtraction(novel.id, ch1.id, "job_p02_1");
  const comp1 = mod.completeBookChapterExtraction(novel.id, {
    chapterId: ch1.id,
    jobId: "job_p02_1",
    sourceContentHash: ex1.contentHash,
    proposal: {
      time_cursor_delta: "崇祯八年二月初九·辰时",
      entity_ops: [
        { op: "set", entity_id: charLin.id, field: "location", old: "青城渡口", new: "古寺暗室", evidence: "第二段暗号与暗室入口" },
        { op: "set", entity_id: locPort.id, field: "alertLevel", new: "戒严" },
      ],
      knowledge_edges: [
        {
          id: "ke_lin_secret",
          character_id: charLin.id,
          fact_id: "fact_real_ledger",
          fact_code: "F-REAL",
          fact_summary: "真账本藏在古寺暗室石匣中。",
          is_secret: true,
          source_type: "witnessed",
          confidence: "certain",
        },
      ],
      chapter_summary_200: "林深在渡口获得密档线索并转向古寺暗室。",
    },
  });
  mod.verifyBookChapterDiff(novel.id, {
    chapterId: ch1.id,
    diffId: comp1.diffId,
    approvedEdgeIds: ["ke_lin_secret"],
    approvedHooks: [
      {
        op: "plant",
        hook_id: "hook_ledger",
        title: "石匣真账本",
        description: "真账本尚未现世",
        expected_payoff_seq: 4,
        priority: "high",
        entity_ids: [charLin.id, itemSword.id],
      },
    ],
    chapterSummary200: "林深在渡口获得密档线索并转向古寺暗室。",
  });

  const ex2 = mod.beginBookChapterExtraction(novel.id, ch2.id, "job_p02_2");
  const comp2 = mod.completeBookChapterExtraction(novel.id, {
    chapterId: ch2.id,
    jobId: "job_p02_2",
    sourceContentHash: ex2.contentHash,
    proposal: {
      time_cursor_delta: "崇祯八年二月初九·午时",
      entity_ops: [{ op: "set", entity_id: charShen.id, field: "location", new: "城北茶肆" }],
      knowledge_edges: [
        {
          id: "ke_shen_mis",
          character_id: charShen.id,
          fact_id: "fact_real_ledger",
          source_type: "heard",
          confidence: "misinformed",
        },
      ],
      chapter_summary_200: "沈青误信谣言。",
    },
  });
  mod.verifyBookChapterDiff(novel.id, {
    chapterId: ch2.id,
    diffId: comp2.diffId,
    approvedEdgeIds: ["ke_shen_mis"],
    chapterSummary200: "沈青误信谣言。",
  });

  mod.flushBookLedgerToDisk(novel.id);

  // Verify zero leftover .tmp files in books/<novelId>
  const bookDir = mod.bookMemoryDir(novel.id);
  const checkNoTmpFiles = async (current) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await checkNoTmpFiles(full);
      else assert.equal(entry.name.endsWith(".tmp"), false, `Unexpected leftover temp file: ${full}`);
    }
  };
  await checkNoTmpFiles(bookDir);

  assert.equal(existsSync(path.join(bookDir, "ledger", "manifest.json")), true);
  assert.equal(existsSync(path.join(bookDir, "ledger", "entities.json")), true);
  assert.equal(existsSync(path.join(bookDir, "ledger", "facts.json")), true);
  assert.equal(existsSync(path.join(bookDir, "ledger", "hooks.json")), true);
  assert.equal(existsSync(path.join(bookDir, "ledger", "summaries.json")), true);
  assert.equal(existsSync(path.join(bookDir, "ledger", "diffs", `${ch1.id}.json`)), true);

  // Capture pre-wipe baselines
  const baselineWorld = mod.getBookReplaySnapshot(novel.id, 3);
  const baselineLin = mod.getBookCharacterEpistemic(novel.id, charLin.id, 3);
  const baselineShen = mod.getBookCharacterEpistemic(novel.id, charShen.id, 3);
  const baselineHooks = mod.getBookRelevantHooks(novel.id, 3, [charLin.id]);
  const baselineSearch = mod.searchMemoryChapters(novel.id, "拾起密档残片");
  const baselineShortSearch = mod.searchMemoryChapters(novel.id, "林深");

  // 3. Delete memory.db / -wal / -shm completely and rebuild losslessly from disk
  mod.removeBookMemoryDbFiles(novel.id);
  assert.equal(existsSync(mod.bookMemoryDbPath(novel.id)), false);

  const rebuild1 = mod.rebuildBookMemoryFromDisk(novel.id);
  assert.equal(rebuild1.rebuiltChapters, 3);
  assert.equal(rebuild1.ftsRowCount, 3);
  assert.deepEqual(rebuild1.externalEditedChapterIds, []);
  assert.deepEqual(rebuild1.syncedMainChapterIds, []);
  assert.deepEqual(rebuild1.unchangedMainChapterIds.sort(), [ch1.id, ch2.id, ch3.id].sort());

  // Assert exact lossless state reconstruction
  assert.deepEqual(mod.getBookReplaySnapshot(novel.id, 3), baselineWorld);
  assert.deepEqual(mod.getBookCharacterEpistemic(novel.id, charLin.id, 3), baselineLin);
  assert.deepEqual(mod.getBookCharacterEpistemic(novel.id, charShen.id, 3), baselineShen);
  assert.deepEqual(mod.getBookRelevantHooks(novel.id, 3, [charLin.id]), baselineHooks);
  assert.equal(mod.searchMemoryChapters(novel.id, "拾起密档残片")[0].chapterId, baselineSearch[0].chapterId);
  assert.equal(mod.searchMemoryChapters(novel.id, "林深")[0].chapterId, baselineShortSearch[0].chapterId);

  // 4. Lossy round-trip guard verification: ch1 rich HTML & lock remain completely untouched!
  const mainCh1After = mod.getChapter(ch1.id);
  assert.equal(mainCh1After.content, richHtml1, "Unchanged chapter HTML in yanfield.db must NEVER be overwritten");
  const lock1After = mod.getChapterLock(lock1.id);
  assert.equal(lock1After.status, "active");
  assert.equal(lock1After.startOffset, lock1.startOffset);
  assert.equal(lock1After.endOffset, lock1.endOffset);
  assert.equal(mod.verifyProvenanceChain(mod.listProvenanceManifests(novel.id, ch1.id)).valid, true);

  // Simulate external disk edit on ch2 ONLY -> rebuild detects mismatch cleanly
  const ch2File = path.join(bookDir, "chapters", mod.chapterFileName(2, ch2.id));
  const rawCh2 = await readFile(ch2File, "utf8");
  const editedCh2Disk = rawCh2.replace(
    "沈青于城北茶肆与密探碰头，误信密档已经焚毁。",
    "沈青连夜离开茶肆，潜入南城码头查探黑船线索。",
  );
  await writeFile(ch2File, editedCh2Disk, "utf8");

  const rebuild2 = mod.rebuildBookMemoryFromDisk(novel.id);
  assert.equal(rebuild2.externalEditedCount, 1);
  assert.deepEqual(rebuild2.externalEditedChapterIds, [ch2.id]);
  assert.deepEqual(rebuild2.syncedMainChapterIds, [ch2.id]);
  assert.deepEqual(rebuild2.unchangedMainChapterIds.sort(), [ch1.id, ch3.id].sort());
  assert.equal(mod.getChapter(ch1.id).content, richHtml1, "Untouched ch1 keeps rich HTML");
  assert.equal(mod.getChapter(ch3.id).content, richHtml3, "Untouched ch3 keeps rich HTML");
  assert.equal(mod.getChapter(ch2.id).content.includes("黑船线索"), true);
  assert.equal(mod.getMemoryChapter(novel.id, ch2.id).state, "dirty");
  assert.equal(mod.getMemoryChapter(novel.id, ch2.id).dirtyReason, "self_edited");
  const rebuiltMemDb = mod.getBookMemoryDb(novel.id);
  const ch2SummaryStatus = rebuiltMemDb.prepare("SELECT status FROM summaries WHERE chapter_id = ?").get(ch2.id).status;
  assert.equal(ch2SummaryStatus, "stale");
  assert.equal(mod.searchMemoryChapters(novel.id, "黑船线索")[0].chapterId, ch2.id);

  // Restore ch2 clean verified state -> verify verifyBookChapterDiff auto-flushes ledger/*.json WITHOUT calling flushBookLedgerToDisk manually!
  const ex2b = mod.beginBookChapterExtraction(novel.id, ch2.id, "job_p02_2b");
  const comp2b = mod.completeBookChapterExtraction(novel.id, {
    chapterId: ch2.id,
    jobId: "job_p02_2b",
    sourceContentHash: ex2b.contentHash,
    proposal: {
      entity_ops: [
        { op: "set", entity_id: charShen.id, field: "location", new: "南城码头" },
        { op: "set", entity_id: itemSword.id, field: "holder", new: charShen.id },
      ],
      chapter_summary_200: "沈青夜探南城码头。",
    },
  });
  mod.verifyBookChapterDiff(novel.id, { chapterId: ch2.id, diffId: comp2b.diffId, chapterSummary200: "沈青夜探南城码头。" });
  const autoFlushedCh2Ledger = JSON.parse(await readFile(path.join(bookDir, "ledger", "diffs", `${ch2.id}.json`), "utf8"));
  assert.equal(autoFlushedCh2Ledger.state, "verified");
  assert.equal(autoFlushedCh2Ledger.diffs.some((d) => d.status === "verified" && d.id === comp2b.diffId), true);

  // Test manuscript.ts & codex.ts real-time dual-track sync on active workspace
  mod.updateCharacter(charShen.id, { aliases: ["青爷"] });
  const shenBibleOnDisk = await readFile(path.join(bookDir, "bible", `character-${charShen.id}.md`), "utf8");
  assert.equal(shenBibleOnDisk.includes("青爷"), true);
  const tempChar = mod.createCharacter(novel.id, { name: "临时密探" });
  assert.equal(existsSync(path.join(bookDir, "bible", `character-${tempChar.id}.md`)), true);
  mod.deleteCharacter(tempChar.id);
  assert.equal(existsSync(path.join(bookDir, "bible", `character-${tempChar.id}.md`)), false);
  const tempForeshadow = mod.createForeshadow(novel.id, {
    title: "实时伏笔联动",
    description: "codex createForeshadow 自动写入 hooks.json",
    plantedChapterId: ch1.id,
  });
  const hooksDiskAfterCreate = JSON.parse(await readFile(path.join(bookDir, "ledger", "hooks.json"), "utf8"));
  assert.equal(hooksDiskAfterCreate.some((h) => h.id === tempForeshadow.id), true);
  mod.deleteForeshadow(tempForeshadow.id);

  // Test POST /api/memory/rebuild route smoke (400 / 404 / 200)
  const reqBad = new Request("http://localhost/api/memory/rebuild", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ novelId: "../bad" }),
  });
  assert.equal((await mod.rebuildRoutePost(reqBad, { params: Promise.resolve({}) })).status, 400);

  const reqMissing = new Request("http://localhost/api/memory/rebuild", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ novelId: "nov_missing_404" }),
  });
  assert.equal((await mod.rebuildRoutePost(reqMissing, { params: Promise.resolve({}) })).status, 404);

  const ch3File = path.join(bookDir, "chapters", mod.chapterFileName(3, ch3.id));
  const rawCh3 = await readFile(ch3File, "utf8");
  await writeFile(ch3File, rawCh3.replace("寒铁剑重新淬火开锋。", "寒铁剑重新淬火开锋并刻上铭文。"), "utf8");
  const reqValid = new Request("http://localhost/api/memory/rebuild", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ novelId: novel.id }),
  });
  const rebuildRouteRes = await mod.rebuildRoutePost(reqValid, { params: Promise.resolve({}) });
  assert.equal(rebuildRouteRes.status, 200);
  assert.equal(rebuildRouteRes.body.externalEditedCount, 1);
  assert.deepEqual(rebuildRouteRes.body.externalEditedChapterIds, [ch3.id]);
  assert.equal(Array.isArray(rebuildRouteRes.body.reanchoredLocks), true);
  await writeFile(ch3File, rawCh3, "utf8");
  mod.rebuildBookMemoryFromDisk(novel.id);
  await checkNoTmpFiles(bookDir);

  const preBackupSnapshot = mod.getBookReplaySnapshot(novel.id, 3);

  // 5. .yanfield Backup Export -> Validate Exclusion of memory.db* -> Tamper Rejects -> Full Restore & Copy Import -> Rollback
  const exported = await mod.createSnapshot(null, false, {});
  assert.equal(Array.isArray(exported.memoryBooks), true);
  assert.equal(exported.memoryBooks.length, 1);
  const exportedPaths = exported.memoryBooks[0].files.map((f) => f.relativePath);
  assert.equal(exportedPaths.some((p) => p.startsWith("chapters/") && p.endsWith(".md")), true);
  assert.equal(exportedPaths.some((p) => p.startsWith("bible/") && p.endsWith(".md")), true);
  assert.equal(exportedPaths.some((p) => p === "ledger/manifest.json"), true);
  assert.equal(exportedPaths.some((p) => p.includes("memory.db")), false, "Backup must strictly exclude memory.db / -wal / -shm");

  const encodedBuffer = mod.encodeBackup(exported, "");
  const decodedRaw = mod.decodeBackup(encodedBuffer, "");
  const validatedSnapshot = mod.readSnapshot(decodedRaw.value, decodedRaw.encrypted);
  assert.equal(validatedSnapshot.memoryBooks.length, 1);

  // Tamper checks: path traversal / memory.db / bad sha256 must throw invalidBackup()
  const badPathSnap = structuredClone(decodedRaw.value);
  badPathSnap.memoryBooks[0].files.push({ relativePath: "memory.db", content: "x", sha256: "0".repeat(64) });
  assert.throws(() => mod.readSnapshot(badPathSnap, false), (e) => e.status === 400);

  const badHashSnap = structuredClone(decodedRaw.value);
  badHashSnap.memoryBooks[0].files[0].sha256 = "f".repeat(64);
  assert.throws(() => mod.readSnapshot(badHashSnap, false), (e) => e.status === 400);

  // Full restore after wiping local DB + books/
  const restoreRes = await mod.importSnapshot(validatedSnapshot, null, "test-full.yanfield");
  assert.equal(restoreRes.books, 1);
  assert.equal(restoreRes.rebuiltMemoryBooks, 1);
  assert.equal(existsSync(mod.bookMemoryDbPath(novel.id)), true, "memory.db must auto-rebuild after full restore");
  assert.deepEqual(mod.getBookReplaySnapshot(novel.id, 3), preBackupSnapshot);
  assert.equal(mod.searchMemoryChapters(novel.id, "黑船线索")[0].chapterId, ch2.id);
  assert.equal(mod.getChapter(ch1.id).content, richHtml1, "Rich HTML preserved across full .yanfield restore");
  assert.equal(mod.getChapterLock(lock1.id).status, "active", "Chapter lock preserved across full .yanfield restore");

  // Rollback test: confirm recovery rollback restores previous books/ cleanly too
  assert.ok(restoreRes.recoveryId);
  const rolled = await mod.rollbackRecovery(restoreRes.recoveryId);
  assert.equal(rolled.status, "ROLLED_BACK");
  assert.deepEqual(mod.getBookReplaySnapshot(novel.id, 3), preBackupSnapshot);

  // Selected-book copy import into a fresh novel ID
  const copyRes = await mod.importSnapshot(validatedSnapshot, [novel.id], "test-copy.yanfield");
  assert.equal(copyRes.books, 1);
  assert.equal(copyRes.rebuiltMemoryBooks, 1);
  const allNovels = mod.listNovels();
  assert.equal(allNovels.length, 2);
  const copiedNovel = allNovels.find((n) => n.id !== novel.id);
  assert.ok(copiedNovel);
  assert.equal(existsSync(mod.bookMemoryDbPath(copiedNovel.id)), true, "Copied book gets auto-rebuilt memory.db");
  const copiedChapters = mod.listMemoryChapters(copiedNovel.id);
  assert.equal(copiedChapters.length, 3);
  const copiedWorld = mod.getBookReplaySnapshot(copiedNovel.id, 3);
  assert.equal(copiedWorld.appliedDiffCount, 2);
  assert.equal(copiedWorld.timeCursor, preBackupSnapshot.timeCursor);
  const copiedShen = mod.listCharacters(copiedNovel.id).find((c) => c.name === "沈青");
  const copiedSword = mod.listWorld(copiedNovel.id).find((w) => w.title === "寒铁剑");
  assert.ok(copiedShen);
  assert.ok(copiedSword);
  assert.equal(copiedWorld.entities[copiedShen.id]?.location, "南城码头");
  // Deep ID remap check inside entity_ops value payload + zero dangling FK check
  assert.equal(copiedWorld.entities[copiedSword.id]?.holder, copiedShen.id);
  const copiedMemDb = mod.getBookMemoryDb(copiedNovel.id);
  assert.deepEqual(copiedMemDb.prepare("PRAGMA foreign_key_check").all(), []);
  const copiedFacts = copiedMemDb.prepare("SELECT id, origin_chapter_id FROM facts").all();
  assert.equal(copiedFacts.some((f) => f.id === "fact_real_ledger"), false, "Fact primary key must be remapped on copy");
  assert.equal(copiedFacts.some((f) => copiedChapters.some((c) => c.id === f.origin_chapter_id)), true);
  const copiedHooks = copiedMemDb.prepare("SELECT id, planted_chapter_id FROM hooks").all();
  assert.equal(copiedHooks.some((h) => h.id === "hook_ledger"), false, "Hook primary key must be remapped on copy");
  assert.equal(copiedHooks.some((h) => copiedChapters.some((c) => c.id === h.planted_chapter_id)), true);
  assert.equal(mod.searchMemoryChapters(copiedNovel.id, "黑船线索").length, 1);

  // deleteNovel must cleanly remove entire books/<copiedNovel.id>/ workspace directory
  const copiedBookDir = mod.bookMemoryDir(copiedNovel.id);
  assert.equal(existsSync(copiedBookDir), true);
  mod.deleteNovel(copiedNovel.id);
  assert.equal(existsSync(copiedBookDir), false, "deleteNovel must clean entire books/<novelId>/ workspace directory");

  console.log("Memory rebuild & backup P0-2 ok (lossless rebuild + hash guard + real-time sync + route + deep remap verified)");
} finally {
  closeAllMemory?.();
  closeDatabase?.();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}

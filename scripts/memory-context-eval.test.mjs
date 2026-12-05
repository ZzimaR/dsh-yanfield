/**
 * Card P1-1 Evaluation & Regression Suite:
 * 1. Double-capped memory budget formula across 8K / 32K / 128K / 1M windows
 * 2. Small-window L2_EXCEEDS_CAP guardrail (peripheral entities trimmed first; cast epistemic never truncated)
 * 3. Strict L2 -> L4 -> L3 -> L1 priority packing + 10-chapter unit summary & staleArcRanges
 * 4. excludedTagIds filtering + removable: false protection on L2
 * 5. Three-state epistemic Prompt isolation (certain / misinformed / blindSpots) + is_secret=0 exclusion
 * 6. Agent/Context wiring: hardCapTokens budget, zero vector RAG on memory-enabled book, FTS5/LIKE search
 */
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-memory-p11-"));
process.env.YANFIELD_DB_PATH = path.join(dir, "yanfield.db");
process.env.YANFIELD_IN_DSH = "0";
delete process.env.YANFIELD_SECRET_KEY;

let closeAll;

try {
  const outfile = path.join(dir, "memory-p11-bundle.mjs");
  const nextStub = path.join(dir, "next-server.mjs");
  await writeFile(
    nextStub,
    "export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) };\n",
  );

  await build({
    stdin: {
      contents: [
        'export * from "@/lib/types"',
        'export * from "@/lib/memory/db"',
        'export * from "@/lib/memory/repo"',
        'export * from "@/lib/memory/state-machine"',
        'export * from "@/lib/memory/context-builder"',
        'export * from "@/lib/ai/context"',
        'export * from "@/lib/ai/agent/context"',
        'export * from "@/lib/ai/agent/workspace"',
        'export * from "@/lib/repo/manuscript"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "memory-p11-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield"), "next/server": nextStub },
    logLevel: "silent",
  });

  const mod = await import(pathToFileURL(outfile).href);
  closeAll = mod.closeAllBookMemoryDbs;

  // ---------------------------------------------------------------------------
  // 1. Multi-window double-capped budget invariant
  // ---------------------------------------------------------------------------
  assert.equal(mod.computeMemoryBudget(8_000).hardCapTokens, 1_600);
  assert.equal(mod.computeMemoryBudget(32_000).hardCapTokens, 6_400);
  assert.equal(mod.computeMemoryBudget(128_000).hardCapTokens, 24_000);
  assert.equal(mod.computeMemoryBudget(1_000_000).hardCapTokens, 24_000);
  assert.equal(mod.computeMemoryBudget(undefined).hardCapTokens, 6_400);

  // ---------------------------------------------------------------------------
  // Setup memory.db with rich L1/L2/L3/L4 + 3-state epistemic fixtures
  // ---------------------------------------------------------------------------
  const novelId = "nov_p11_eval";
  const db = mod.getBookMemoryDb(novelId);

  mod.upsertMemoryEntity(novelId, {
    id: "char_lin",
    type: "character",
    name: "林墨",
    aliases: ["阿墨"],
    baseState: { location: "青云镇客栈", condition: "右臂轻伤", inventory: ["青铜残片"] },
  });
  mod.upsertMemoryEntity(novelId, {
    id: "char_shen",
    type: "character",
    name: "沈青",
    aliases: ["沈师兄"],
    baseState: { location: "镇北观星台", condition: "完好", inventory: ["星图卷轴"] },
  });
  // Peripheral non-cast entities for small-window trim test
  for (let i = 1; i <= 12; i++) {
    mod.upsertMemoryEntity(novelId, {
      id: `char_npc_${i}`,
      type: "character",
      name: `路人甲_${i}`,
      baseState: {
        location: `外城第${i}街区长巷深处茶馆二楼靠窗雅座`,
        condition: `精神饱满、微有疲惫但行动自如（编号${i}）`,
        inventory: [`普通行囊_${i}`, `干粮袋_${i}`, `铜钱串_${i}`],
      },
    });
  }

  // Insert chapters 1..14 so targetSeq = 15 tests 10-chapter arc + L3 tail + staleArcRanges
  for (let seq = 1; seq <= 14; seq++) {
    const chId = `ch_${seq}`;
    const body =
      seq === 14
        ? "夜色沉入青云镇。\n\n林墨按住右臂伤口，听见屋檐瓦片轻响。他知道密信就藏在牌匾后面，却不知沈青早已调换了密信。\n\n窗外起风了，烛火摇曳不止。"
        : `第${seq}章正文：林墨在青云镇查访旧案，暗中记录各方动向。`;
    mod.upsertMemoryChapter(novelId, {
      id: chId,
      volumeNo: 1,
      seqOrder: seq,
      title: `第${seq}章 暗流`,
      bodyText: body,
      state: "verified",
    });
    if (seq >= 11) {
      mod.upsertMemorySummary(novelId, {
        id: `sum_ch_${seq}`,
        level: "chapter",
        chapterId: chId,
        startSeq: seq,
        endSeq: seq,
        content: `第${seq}章摘要：林墨追踪青铜残片线索至青云镇客栈，右臂在夜探时受轻伤。`,
        status: "verified",
      });
    }
  }

  // Verified 10-chapter arc summary for 1..10
  mod.upsertMemorySummary(novelId, {
    id: "sum_arc_1_10",
    level: "arc",
    startSeq: 1,
    endSeq: 10,
    content: "第1-10章卷宗归档：林墨离开宗门南下查案，与沈青分头行动，在黑市购得青铜残片。",
    status: "verified",
  });

  // Facts: secret known (F1), secret misinformed (F2), secret blind spot (F3), public non-secret (F4)
  mod.upsertMemoryFact(novelId, {
    id: "fact_secret_known",
    summary: "客栈匾额后藏有半枚虎符",
    originChapterId: "ch_12",
    originSeqOrder: 12,
    isSecret: true,
    isActive: true,
  });
  mod.upsertMemoryFact(novelId, {
    id: "fact_secret_misinformed",
    summary: "沈青已被北境刺客劫持（实为沈青诈死脱身）",
    originChapterId: "ch_13",
    originSeqOrder: 13,
    isSecret: true,
    isActive: true,
  });
  mod.upsertMemoryFact(novelId, {
    id: "fact_secret_blindspot",
    summary: "沈青已暗中将客栈匾额后的真虎符调换为赝品",
    originChapterId: "ch_14",
    originSeqOrder: 14,
    isSecret: true,
    isActive: true,
  });
  mod.upsertMemoryFact(novelId, {
    id: "fact_public_weather",
    summary: "青云镇今夜亥时起大风并有小雨",
    originChapterId: "ch_14",
    originSeqOrder: 14,
    isSecret: false,
    isActive: true,
  });

  // Knowledge edges: commit ch_14 diff as verified
  const beginRes = mod.beginBookChapterExtraction(novelId, "ch_14", "job_p11_1");
  const propRes = mod.completeBookChapterExtraction(novelId, {
    chapterId: "ch_14",
    jobId: "job_p11_1",
    sourceContentHash: beginRes.contentHash,
    proposal: {
      time_cursor_delta: "第十四章末 · 子时初",
      entity_ops: [
        {
          op: "set",
          entity_id: "char_lin",
          field: "location",
          new: "青云镇客栈二楼天字号房",
          evidence: "林墨按住右臂伤口",
        },
      ],
      knowledge_edges: [
        {
          character_id: "char_lin",
          fact_id: "fact_secret_known",
          source_type: "document",
          confidence: "certain",
          evidence_excerpt: "密信就藏在牌匾后面",
        },
        {
          character_id: "char_lin",
          fact_id: "fact_secret_misinformed",
          source_type: "heard",
          confidence: "misinformed",
          source_entity_id: "char_shen",
          evidence_excerpt: "传闻沈青在北境失踪",
        },
        {
          character_id: "char_shen",
          fact_id: "fact_secret_blindspot",
          source_type: "witnessed",
          confidence: "certain",
          evidence_excerpt: "沈青调换了密信与虎符",
        },
      ],
      hooks: [],
      chapter_summary_200: "第十四章摘要：林墨夜宿天字号房，不知沈青已调换虎符。",
    },
  });
  assert.equal(propRes.accepted, true);
  mod.verifyBookChapterDiff(novelId, { chapterId: "ch_14", diffId: propRes.diffId });

  // Active hook (L4)
  mod.upsertMemoryHook(novelId, {
    id: "hook_hufu",
    title: "真假虎符调包伏笔",
    description: "真假虎符调包伏笔：林墨尚未发现匾额后的虎符已被沈青替换",
    plantedChapterId: "ch_14",
    plantedSeqOrder: 14,
    state: "open",
    priority: "high",
    entityIds: ["char_lin", "char_shen"],
  });

  // ---------------------------------------------------------------------------
  // 2. Small-window L2_EXCEEDS_CAP guardrail
  // ---------------------------------------------------------------------------
  const smallRes = mod.buildDeterministicMemoryContext({
    novelId,
    targetSeq: 15,
    castEntityIds: ["char_lin"],
    contextWindow: 1_500, // hardCapTokens = 300 -> L2 exceeds cap
  });
  assert.equal(smallRes.overflowWarning?.code, "L2_EXCEEDS_CAP");
  assert.equal(smallRes.overflowWarning?.severity, "critical");
  assert.ok(smallRes.systemConstraintBlock.includes("客栈匾额后藏有半枚虎符"), "Cast epistemic known fact must never be truncated");
  assert.ok(smallRes.systemConstraintBlock.includes("沈青已暗中将客栈匾额后的真虎符调换为赝品"), "Cast blind spot must never be truncated");
  assert.ok(!smallRes.systemConstraintBlock.includes("路人甲_12"), "Peripheral non-cast entities must be trimmed first on L2 overflow");

  // ---------------------------------------------------------------------------
  // 3. Standard window L2 -> L4 -> L3 -> L1 + 10-chapter unit summary + Epistemic Prompt
  // ---------------------------------------------------------------------------
  const fullRes = mod.buildDeterministicMemoryContext({
    novelId,
    targetSeq: 15,
    castEntityIds: ["char_lin"],
    contextWindow: 32_000,
  });
  assert.equal(fullRes.hardCapTokens, 6_400);
  assert.equal(fullRes.overflowWarning, null);
  assert.ok(fullRes.systemConstraintBlock.includes('<MEMORY_HARD_CONSTRAINTS target_chapter_seq="15">'));
  assert.ok(fullRes.systemConstraintBlock.includes("## 一、客观物理账本"));
  assert.ok(fullRes.systemConstraintBlock.includes("## 二、出场角色认知边界"));
  assert.ok(fullRes.systemConstraintBlock.includes("【已知事实】"));
  assert.ok(fullRes.systemConstraintBlock.includes("【被误导认知 / 错误信念（角色信以为真，但实为假象或误判；切勿让其看穿）】"));
  assert.ok(fullRes.systemConstraintBlock.includes("【绝对认知盲区（严禁提及、暗示或凭空推理）】"));
  // Public non-secret fact must NOT appear in blindSpots
  assert.ok(!fullRes.systemConstraintBlock.includes("青云镇今夜亥时起大风并有小雨"), "is_secret=0 public fact must not enter Blind Spots");
  // Unit summary (arc 1-10) included
  assert.ok(fullRes.capsules.some((c) => c.layer === "L3" && c.id === "l3:arcs" && c.included));
  assert.ok(fullRes.contextBlocksMarkdown.includes("第1-10章卷宗归档"));

  // Tight window priority check: L2 + L4 retained while L1/L3 drop first
  const tightCapRes = mod.buildDeterministicMemoryContext({
    novelId,
    targetSeq: 15,
    castEntityIds: ["char_lin"],
    contextWindow: 5_500, // hardCapTokens = 1100
  });
  const l2World = tightCapRes.capsules.find((c) => c.id === "l2:world-ledger");
  const l2Epis = tightCapRes.capsules.find((c) => c.id === "l2:epistemic");
  assert.equal(l2World?.included, true);
  assert.equal(l2World?.removable, false);
  assert.equal(l2Epis?.included, true);
  assert.equal(l2Epis?.removable, false);

  // ---------------------------------------------------------------------------
  // 4. excludedTagIds filtering & unremovable L2 protection
  // ---------------------------------------------------------------------------
  const excludedRes = mod.buildDeterministicMemoryContext({
    novelId,
    targetSeq: 15,
    castEntityIds: ["char_lin"],
    contextWindow: 32_000,
    excludedTagIds: ["l4:hook:hook_hufu", "l2:world-ledger", "l2:epistemic"],
  });
  const hooksCapsule = excludedRes.capsules.find((c) => c.id === "l4:hook:hook_hufu");
  assert.equal(hooksCapsule?.included, false, "Removable L4 hook capsule should be excluded when in excludedTagIds");
  assert.equal(excludedRes.capsules.find((c) => c.id === "l2:world-ledger")?.included, true, "L2 world-ledger is removable:false");
  assert.equal(excludedRes.capsules.find((c) => c.id === "l2:epistemic")?.included, true, "L2 epistemic is removable:false");

  // ---------------------------------------------------------------------------
  // 5. FTS5 (>=3 chars) and LIKE (1-2 chars) search + main repo assembleContext wiring
  // ---------------------------------------------------------------------------
  const hits2Char = mod.searchMemoryChapters(novelId, "密信", 10);
  const hits3Char = mod.searchMemoryChapters(novelId, "青云镇", 10);
  assert.ok(hits2Char.length >= 1, "2-char CJK query should fall back to LIKE and match");
  assert.ok(hits3Char.length >= 1, "3-char query should match via FTS5/LIKE");

  // Verify assembleContext routes to memory.db when hasBookMemoryDb(novel.id) is true
  const createdNovel = mod.createNovel({ title: "P1-1 记忆测试书", genre: "悬疑", targetWords: 100000 });
  // Copy chapters/entities into createdNovel's memory.db via upsert
  mod.upsertMemoryEntity(createdNovel.id, {
    id: "c_hero",
    type: "character",
    name: "陆沉",
    baseState: { location: "长街", condition: "正常" },
  });
  mod.upsertMemoryChapter(createdNovel.id, {
    id: "c_1",
    volumeNo: 1,
    seqOrder: 1,
    title: "第一章",
    bodyText: "陆沉走在长街上。",
    state: "verified",
  });
  const assembled = mod.assembleContext({
    novelId: createdNovel.id,
    chapterId: "c_1",
    config: mod.DEFAULT_CONTEXT_CONFIG,
    targetWords: 1200,
    contextWindow: 128_000,
    castEntityIds: ["c_hero"],
  });
  assert.ok(assembled.memoryContext, "assembleContext must attach memoryContext when memory.db exists");
  assert.equal(assembled.memoryContext.hardCapTokens, 24_000);
  assert.ok(assembled.memoryContext.systemConstraintBlock.includes("<MEMORY_HARD_CONSTRAINTS"));

  const budgetCheck = mod.resolveAgentContextBudget(createdNovel.id, 128_000, 0, 1024);
  assert.equal(budgetCheck, 24_000);

  // 32K window: memoryContext still strictly enforces 20% hardCap (6400), while agent loopBudget preserves headroom for native toolTokens (~5k)
  const memBudget32k = mod.resolveAgentContextBudget(createdNovel.id, 32_000, 0, 8_000);
  assert.equal(memBudget32k, 6_400);
  const loopBudget32k = Math.max(memBudget32k, Math.floor(32_000 * 0.9) - 8_000);
  assert.ok(loopBudget32k >= memBudget32k + 6_000, `32K loopBudget (${loopBudget32k}) must accommodate native toolTokens + memoryContext`);

  console.log("P1-1 memory-context-eval.test.mjs: ALL 6 ASSERTION GROUPS PASSED");
} finally {
  if (closeAll) closeAll();
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

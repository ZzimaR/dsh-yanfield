/**
 * Offline AI/RAG Golden Eval Suite (20 deterministic golden cases).
 * Exercises chunkText, spoiler visibility filtering, context budget trimming,
 * and local RAG indexing/retrieval/staleness via an in-process mock embeddings server.
 */
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-eval-ai-rag-"));
process.env.YANFIELD_DB_PATH = path.join(dir, "eval.db");
process.env.YANFIELD_IN_DSH = "0";
delete process.env.YANFIELD_SECRET_KEY;

/** Deterministic character 2/3-gram feature hashing into a sparse L2-normalized vector. */
function embedTextDeterministic(text, dim = 1024) {
  const vec = new Float64Array(dim);
  const clean = String(text ?? "").replace(/[\s，。！？、《》：；“”]/g, "");
  for (let i = 0; i < clean.length; i++) {
    const h1 = (clean.charCodeAt(i) * 2654435761) >>> 0;
    vec[h1 % dim] += 0.25;
    if (i + 1 < clean.length) {
      const h2 = ((clean.charCodeAt(i) * 131 + clean.charCodeAt(i + 1)) * 2246822519) >>> 0;
      vec[h2 % dim] += 2.0;
    }
    if (i + 2 < clean.length) {
      const h3 = ((clean.charCodeAt(i) * 16777619 + clean.charCodeAt(i + 1) * 131 + clean.charCodeAt(i + 2)) * 3266489917) >>> 0;
      vec[h3 % dim] += 3.5;
    }
  }
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
  const denom = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Number((v / denom).toFixed(6)));
}

let closeDatabase;
let server;

try {
  const outfile = path.join(dir, "eval-bundle.mjs");
  const nextStub = path.join(dir, "next-server.mjs");
  await writeFile(nextStub, "export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) };\n");

  await build({
    stdin: {
      contents: [
        'export * from "@/lib/types"',
        'export * from "@/lib/repo"',
        'export { configureSecretStore } from "@/lib/secrets/store"',
        'export { getDb, closeDatabase } from "@/lib/db"',
        'export { chunkText, rebuildNovelIndex, searchRag, formatRagContext } from "@/lib/ai/rag"',
        'export { assembleContext, filterAiVisible, isAiVisibleAtChapter, trimContextSections } from "@/lib/ai/context"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "eval-ai-rag-entry.ts",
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

  server = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/v1/embeddings") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const inputs = Array.isArray(body.input) ? body.input : [String(body.input ?? "")];
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({
        object: "list",
        model: body.model ?? "mock-embed-v1",
        data: inputs.map((text, index) => ({
          object: "embedding",
          index,
          embedding: embedTextDeterministic(text),
        })),
      }));
      return;
    }
    res.statusCode = 404;
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}/v1`;

  let passed = 0;
  const cases = [];
  async function golden(id, label, fn) {
    await fn();
    passed += 1;
    cases.push({ id, label });
  }

  // ---- Group A: chunkText (5 cases) ----
  await golden("G01", "chunkText ignores empty or whitespace-only text", () => {
    assert.deepEqual(mod.chunkText("   \n\r\t  "), []);
  });

  await golden("G02", "chunkText strips carriage returns cleanly", () => {
    const out = mod.chunkText("第一行。\r\n第二行。\r\n", 900, 120);
    assert.equal(out.length, 1);
    assert.equal(out[0].includes("\r"), false);
  });

  await golden("G03", "chunkText returns a single chunk when shorter than max", () => {
    const text = "少年提灯走进雨巷，青石板泛着冷光。";
    assert.deepEqual(mod.chunkText(text, 200, 30), [text]);
  });

  await golden("G04", "chunkText aligns cuts to Chinese sentence punctuation when > 55% window", () => {
    const head = "甲".repeat(65) + "。";
    const tail = "乙".repeat(60) + "。";
    const out = mod.chunkText(head + tail, 100, 10);
    assert.equal(out[0].endsWith("。"), true);
    assert.equal(out[0].startsWith("甲"), true);
  });

  await golden("G05", "chunkText preserves sliding overlap across adjacent chunks", () => {
    const sentence = "沈青在暗巷里清点玄铁令牌与密信。";
    const text = sentence.repeat(12);
    const out = mod.chunkText(text, 80, 20);
    assert.equal(out.length >= 3, true);
    const tail = out[0].slice(-8);
    assert.equal(out[1].includes(tail.trim()), true);
  });

  // ---- Group B: Context assembly & visibility guards (5 cases) ----
  const novel = mod.createNovel({
    title: "沧溟剑录",
    genre: "仙侠",
    pov: "第三人称有限视角",
    styleGuide: "克制凝练，少用现代口语。",
    forbiddenWords: ["系统", "面板"],
  });
  const vol = mod.createVolume(novel.id, { title: "第一卷 寒潮起" });

  const chapterSpecs = [
    { title: "第一章 玄铁铸剑", query: "炉火淬炼寒山玄铁剑锋的铭文", body: "铁匠铺内火舌吞吐，老师傅挥锤锻打寒山玄铁剑胚，剑脊刻满镇魂铭文。" },
    { title: "第二章 北海冰阵", query: "北海冰原九宫玄冰阵的阵眼寒气", body: "北海冰原风雪如刀，九宫玄冰阵的阵眼藏在冰渊底部，寒气锁住海脉。" },
    { title: "第三章 药王解毒", query: "药王谷青囊散如何化解蚀骨蛊毒", body: "药王谷长老煎制青囊散草药，以银针逼出侵入经脉的蚀骨蛊毒。" },
    { title: "第四章 星象密图", query: "钦天监浑天仪观测到的紫微星移", body: "钦天监高台铜制浑天仪夜半转动，星象司徒记录紫微星偏离北斗的密图。" },
    { title: "第五章 江南盐账", query: "两淮盐运司暗中销毁的私盐账册", body: "江南运河码头夜雾迷蒙，巡盐御史在船舱暗格里查获两淮私盐密账。" },
    { title: "第六章 古刹残碑", query: "栖霞古刹后山石碑上的前朝篆字", body: "栖霞古刹暴雨冲塌泥墙，露出半截刻着前朝太祖密诏的青石残碑。" },
    { title: "第七章 边关烽火", query: "朔风口驿站八百里加急军报暗号", body: "朔风口边关烽燧狼烟骤起，驿卒策马递送盖有三枚火漆印的加急军报。" },
    { title: "第八章 黑市拍品", query: "鬼市地下拍卖会压轴的龙鳞残甲", body: "地下鬼市灯光幽暗，蒙面拍卖师掀开红绸，展示残破却坚不可摧的龙鳞甲。" },
    { title: "第九章 书院考场", query: "白鹿书院秋闱贡院糊名誊录规矩", body: "白鹿书院秋闱开考，贡院号舍严格执行糊名誊录与朱笔校勘旧例。" },
    { title: "第十章 东海沉船", query: "东海珊瑚礁海域打捞出的明代宝船", body: "东海渔民随水鬼潜入珊瑚礁峡谷，在沉没宝船货舱里找到青花瓷密匣。" },
  ];

  const createdChapters = chapterSpecs.map((spec, idx) =>
    mod.createChapter(novel.id, {
      volumeId: vol.id,
      orderIndex: idx,
      title: spec.title,
      content: `<p>${spec.body.repeat(3)}</p>`,
    }),
  );

  mod.saveNovelOutline(novel.id, {
    premise: "寒门少年追查灭门线索却揭开前朝海禁旧案。",
    theme: "因果与坚守",
    mainPlot: "十桩奇案串联成海陆密档。",
  });

  const cOpen = mod.createCharacter(novel.id, {
    name: "沈青",
    role: "protagonist",
    identity: "大理寺微末录事",
    aiVisible: true,
    revealAtChapter: null,
  });
  const cHidden = mod.createCharacter(novel.id, {
    name: "幕后黑手",
    role: "antagonist",
    identity: "暗桩统领",
    aiVisible: false,
    revealAtChapter: null,
  });
  const cSpoilerCh7 = mod.createCharacter(novel.id, {
    name: "陆沉舟",
    role: "supporting",
    identity: "隐藏身份的前朝皇叔",
    aiVisible: true,
    revealAtChapter: 7,
  });

  const wRule = mod.createWorld(novel.id, {
    title: "火漆密诏规制",
    importance: "high",
    summary: "三枚火漆印只用于调动边军重骑。",
    aiVisible: true,
  });
  mod.createForeshadow(novel.id, {
    title: "沉船青花匣",
    description: "第二章提到过海商曾遗失青花瓷盒。",
    plantedChapterId: createdChapters[1].id,
    payoffChapterId: createdChapters[9].id,
    status: "planted",
  });

  await golden("G06", "filterAiVisible excludes cards with aiVisible=false", () => {
    const visible = mod.filterAiVisible([cOpen, cHidden, cSpoilerCh7]);
    assert.deepEqual(visible.map((c) => c.name), ["沈青", "陆沉舟"]);
  });

  await golden("G07", "isAiVisibleAtChapter enforces chapter reveal boundaries & explicit refs", () => {
    assert.equal(mod.isAiVisibleAtChapter(cSpoilerCh7, 3, false), false);
    assert.equal(mod.isAiVisibleAtChapter(cSpoilerCh7, 7, false), true);
    assert.equal(mod.isAiVisibleAtChapter(cSpoilerCh7, 3, true), true);
    assert.equal(mod.isAiVisibleAtChapter(cHidden, 10, true), false);
  });

  await golden("G08", "assembleContext preserves work-info first ordering and hides spoilers at chapter 3", () => {
    const assembled = mod.assembleContext({
      novelId: novel.id,
      chapterId: createdChapters[2].id, // 1-based chapter 3
      config: { ...mod.DEFAULT_CONTEXT_CONFIG, contextBudget: 0 },
      selection: "她指尖摩挲着微凉的青囊药瓶。",
      mentions: [{ type: "world", id: wRule.id, label: wRule.title }],
    });
    assert.equal(assembled.sections[0].id, "work-info");
    assert.equal(assembled.chapterIndex, 3);
    assert.equal(assembled.text.includes("沈青"), true);
    assert.equal(assembled.text.includes("陆沉舟"), false, "chapter 7 spoiler must not leak at chapter 3");
    assert.equal(assembled.text.includes("幕后黑手"), false);
    assert.equal(assembled.text.includes("selection") || assembled.text.includes("选中片段"), true);
  });

  await golden("G09", "trimContextSections drops low-priority sections before high-priority selection", () => {
    const sections = [
      { id: "work-info", label: "作品信息", text: "作品《沧溟剑录》", tokens: 20, included: true, truncated: false, priority: 91 },
      { id: "foreshadows", label: "伏笔清单", text: "一".repeat(400), tokens: 300, included: true, truncated: false, priority: 10 },
      { id: "world", label: "世界观设定", text: "二".repeat(400), tokens: 300, included: true, truncated: false, priority: 20 },
      { id: "selection", label: "选中片段", text: "关键选区正文。", tokens: 20, included: true, truncated: false, priority: 100 },
    ];
    const res = mod.trimContextSections(sections, 80);
    assert.equal(res.dropped.includes("foreshadows"), true);
    assert.equal(sections.find((s) => s.id === "selection").included, true);
  });

  await golden("G10", "trimContextSections marks truncated sections when oversized text exceeds budget", () => {
    const sections = [
      { id: "work-info", label: "作品信息", text: "标题", tokens: 10, included: true, truncated: false, priority: 91 },
      { id: "selection", label: "选中片段", text: "正文细节。".repeat(300), tokens: 1500, included: true, truncated: false, priority: 100 },
    ];
    const res = mod.trimContextSections(sections, 120);
    const sel = sections.find((s) => s.id === "selection");
    assert.equal(res.tokens <= 120, true);
    assert.equal(sel.included, true);
    assert.equal(sel.truncated, true);
    assert.equal(sel.text.includes("已按上下文预算截断"), true);
  });

  // ---- Group C: Local RAG Indexing, Recall Eval, Timeline/Staleness Guards (10 cases) ----
  const ragProv = mod.createProvider({
    name: "Local Mock Embedder",
    kind: "deepseek",
    baseUrl,
    apiKey: "sk-local-mock-rag-key",
    models: [{ id: "mock-embed-v1", label: "Mock Embed v1" }],
  });
  mod.saveSettings({
    rag: { enabled: true, providerId: ragProv.id, model: "mock-embed-v1", topK: 3 },
  });

  await golden("G11", "rebuildNovelIndex indexes all 10 chapters without skips", async () => {
    const out = await mod.rebuildNovelIndex(novel.id);
    assert.equal(out.indexedChapters, 10);
    assert.equal(out.skippedChapters, 0);
    assert.equal(out.status.chunks >= 10, true);
  });

  let top3Hits = 0;
  for (let qIdx = 0; qIdx < 6; qIdx++) {
    const spec = chapterSpecs[qIdx];
    const expectedChapterId = createdChapters[qIdx].id;
    await golden(`G${12 + qIdx}`, `RAG retrieval query #${qIdx + 1} (${spec.title}) hits expected chapter in Top-3`, async () => {
      const matches = await mod.searchRag(novel.id, spec.query);
      assert.equal(matches.length >= 1, true);
      if (matches.slice(0, 3).some((m) => m.chapterId === expectedChapterId)) top3Hits += 1;
      assert.equal(matches[0].chapterId, expectedChapterId, `Expected Top-1 ${spec.title}, got ${matches[0]?.chapterTitle}`);
    });
  }

  await golden("G18", "RAG overall Top-3 recall across all 10 domain queries >= 90%", async () => {
    for (let qIdx = 6; qIdx < 10; qIdx++) {
      const matches = await mod.searchRag(novel.id, chapterSpecs[qIdx].query);
      if (matches.slice(0, 3).some((m) => m.chapterId === createdChapters[qIdx].id)) top3Hits += 1;
    }
    const recall = top3Hits / 10;
    assert.equal(recall >= 0.9, true, `Expected Top-3 recall >= 0.9, got ${recall}`);
  });

  await golden("G19", "searchRag excludes future chapters beyond active chapterId (no spoiler leakage)", async () => {
    const matches = await mod.searchRag(novel.id, chapterSpecs[9].query, createdChapters[4].id);
    assert.equal(matches.some((m) => m.chapterId === createdChapters[9].id), false);
    assert.equal(matches.some((m) => m.chapterId === createdChapters[7].id), false);
  });

  await golden("G20", "searchRag drops stale edited chapter chunks and formatRagContext formats references", async () => {
    const targetChapter = createdChapters[0];
    mod.updateChapter(targetChapter.id, { content: "<p>全新重写的第一章内容，与旧铁匠铺无关。</p>" });
    const afterEdit = await mod.searchRag(novel.id, chapterSpecs[0].query);
    assert.equal(afterEdit.some((m) => m.chapterId === targetChapter.id), false, "stale chapter vectors must be ignored");

    const freshMatches = await mod.searchRag(novel.id, chapterSpecs[1].query);
    const formatted = mod.formatRagContext(freshMatches);
    assert.equal(formatted.includes("参考资料"), true);
    assert.equal(formatted.includes("《第二章 北海冰阵》"), true);
    assert.equal(mod.formatRagContext([]), "");
  });

  assert.equal(passed, 20);
  console.log(`AI/RAG golden eval: ${passed}/20 passed (RAG Top-3 recall: ${(top3Hits / 10) * 100}%)`);
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  closeDatabase?.();
  await rm(dir, { recursive: true, force: true });
}

import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-l2-meme-"));
try {
  const outfile = path.join(dir, "memes.mjs");
  await build({
    stdin: {
      contents: [
        'export * from "@/lib/memes/phrase"',
        'export * from "@/lib/memes/cooldown"',
        'export * from "@/lib/memes/pack"',
        'export * from "@/lib/memes/prompt"',
        'export * from "@/lib/memes/trigger"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "l2-meme-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  });
  const {
    normalizeMemePhrase,
    memeScopeKey,
    memeCooldownRemainingDays,
    filterCoolingMemes,
    detectMemeTrigger,
    shouldOpenMemePicker,
    parseMemePack,
    serializeMemePack,
    mergeMemePack,
    buildMemePromptSection,
    filterMemeLockConflicts,
  } = await import(pathToFileURL(outfile).href);

  // M01: phrase normalization.
  assert.equal(normalizeMemePhrase("  Ｈｅｌｌｏ   WORLD！ "), "hello world");
  assert.equal(normalizeMemePhrase("“绝了。”"), "绝了");
  assert.equal(normalizeMemePhrase("不是……而是"), "不是......而是");
  assert.equal(normalizeMemePhrase("？？？"), "");
  assert.equal(memeScopeKey(null, "绝了"), "\u0000绝了");
  assert.equal(memeScopeKey("n1", "绝了"), "n1\u0000绝了");

  // M02: cooldown window.
  const now = "2026-12-02T00:00:00.000Z";
  assert.equal(memeCooldownRemainingDays({ id: "a", cooldownDays: 14, lastUsedAt: "2026-12-01T00:00:00.000Z" }, now), 13);
  assert.equal(memeCooldownRemainingDays({ id: "b", cooldownDays: 14, lastUsedAt: "2026-11-01T00:00:00.000Z" }, now), 0);
  assert.equal(memeCooldownRemainingDays({ id: "c", cooldownDays: 14, lastUsedAt: null }, now), 0);
  assert.equal(memeCooldownRemainingDays({ id: "d", cooldownDays: 0, lastUsedAt: "2026-12-01T23:00:00.000Z" }, now), 0);
  assert.deepEqual(filterCoolingMemes([
    { id: "a", cooldownDays: 14, lastUsedAt: "2026-12-01T00:00:00.000Z" },
    { id: "b", cooldownDays: 14, lastUsedAt: "2026-11-01T00:00:00.000Z" },
  ], now).map((item) => item.id), ["b"]);

  // M03: `/梗` trigger.
  assert.deepEqual(detectMemeTrigger("前文 /梗"), { start: 3, end: 5, query: "" });
  assert.deepEqual(detectMemeTrigger("前文 /梗 反转"), null);
  assert.deepEqual(detectMemeTrigger("前文 /梗反转"), { start: 3, end: 7, query: "反转" });
  assert.equal(detectMemeTrigger("没有触发"), null);
  assert.equal(shouldOpenMemePicker("/梗", true), null);
  assert.deepEqual(shouldOpenMemePicker("/梗", false), { start: 0, end: 2, query: "" });

  // M04: pack validation and limits.
  const good = serializeMemePack({
    scope: "book",
    novelId: "n1",
    memes: [
      { phrase: "绝了", category: "反讽", tags: ["短句"], tone: "冷", intensity: "light", adaptation: "adapted", cooldownDays: 7, source: "读稿笔记" },
      { phrase: " 绷不住了 ", category: "网络", tags: [], tone: "热", intensity: "medium", adaptation: "auto", cooldownDays: 3, source: "" },
    ],
  });
  const parsed = parseMemePack(good);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.pack.memes.length, 2);
  assert.equal(parsed.pack.memes[0].phrase, "绝了");
  assert.equal(parsed.pack.scope, "book");
  assert.equal(parsed.pack.novelId, "n1");
  assert.equal(serializeMemePack({ scope: "library", memes: [] }).novelId, null);

  const badVersion = { ...good, version: 2 };
  assert.ok(parseMemePack(badVersion).errors.some((message) => message.includes("version")));
  const badUrl = serializeMemePack({ scope: "book", novelId: "n1", memes: [{ phrase: "链接梗", source: "https://example.com" }] });
  assert.ok(parseMemePack(badUrl).errors.some((message) => message.includes("URL")));
  const duplicate = serializeMemePack({ scope: "library", memes: [{ phrase: "绝了" }, { phrase: " 绝了。" }] });
  assert.ok(parseMemePack(duplicate).errors.some((message) => message.includes("重复")));
  const tooLong = serializeMemePack({ scope: "library", memes: [{ phrase: "长".repeat(121) }] });
  assert.ok(parseMemePack(tooLong).errors.length > 0);

  // M05: pack merge strategies.
  const existing = [
    { id: "m1", novelId: "n1", normalizedPhrase: "绝了" },
    { id: "m2", novelId: "n1", normalizedPhrase: "旧梗" },
  ];
  const incoming = serializeMemePack({ scope: "book", novelId: "n1", memes: [{ phrase: "绝了", tone: "新" }, { phrase: "新梗" }] });
  const skip = mergeMemePack({ existing, pack: incoming, novelId: "n1", strategy: "skip" });
  assert.deepEqual(skip.create.map((item) => item.phrase), ["新梗"]);
  assert.deepEqual(skip.update, []);
  assert.deepEqual(skip.deleteIds, []);
  const update = mergeMemePack({ existing, pack: incoming, novelId: "n1", strategy: "update" });
  assert.deepEqual(update.update.map((item) => item.id), ["m1"]);
  const replace = mergeMemePack({ existing, pack: incoming, novelId: "n1", strategy: "replace" });
  assert.deepEqual(replace.deleteIds, ["m2"]);

  // M06: prompt assembly.
  const candidates = [
    { id: "m1", phrase: "绝了", category: "反讽", tone: "冷", intensity: "light", adaptation: "direct", enabled: true },
    { id: "m2", phrase: "绷不住了", category: "网络", tone: "热", intensity: "medium", adaptation: "adapted", enabled: true },
    { id: "m3", phrase: "锁住的金句", category: "测试", tone: "", intensity: "medium", adaptation: "auto", enabled: true },
    { id: "m4", phrase: "停用梗", category: "测试", tone: "", intensity: "medium", adaptation: "auto", enabled: false },
  ];
  const prompt = buildMemePromptSection({
    candidates,
    intensity: "medium",
    adaptation: "auto",
    character: { name: "周晚", identity: "摆渡人", speechStyle: "短句、少解释" },
    lockQuotes: ["锁住的金句"],
    budgetChars: 2400,
  });
  assert.ok(prompt.text.includes("[MEME REFERENCES — REFERENCE ONLY]"));
  assert.ok(prompt.text.includes("周晚"));
  assert.ok(prompt.text.includes("绝了"));
  assert.ok(!prompt.usedIds.includes("m3"));
  assert.ok(!prompt.text.includes("短语：锁住的金句"));
  assert.deepEqual(prompt.usedIds, ["m1", "m2"]);
  assert.ok(prompt.skipped.some((item) => item.reason === "lock-conflict"));
  assert.ok(prompt.skipped.some((item) => item.reason === "disabled"));

  const one = buildMemePromptSection({ candidates, intensity: "light", adaptation: "direct", lockQuotes: [], budgetChars: 2400 });
  assert.deepEqual(one.usedIds, ["m1"]);
  assert.ok(one.text.includes("原梗直用"));
  const tight = buildMemePromptSection({ candidates, intensity: "heavy", adaptation: "auto", lockQuotes: [], budgetChars: 120 });
  assert.equal(tight.text, "");
  assert.ok(tight.skipped.some((item) => item.reason === "budget"));
  assert.deepEqual(filterMemeLockConflicts(candidates, ["锁住的金句"]).map((item) => item.id), ["m1", "m2", "m4"]);

  console.log("L2 meme primitives: ok");
} finally {
  await rm(dir, { recursive: true, force: true });
}

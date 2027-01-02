import assert from "node:assert/strict"
import { build } from "esbuild"
import { fileURLToPath } from "node:url"

const bundle = await build({
  entryPoints: [fileURLToPath(new URL("../src/yanfield/lib/archive-trace.ts", import.meta.url))],
  bundle: true, platform: "browser", format: "esm", write: false,
})
const { traceChapters } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"))

const chapters = [
  { id: "b", title: "Before", updatedAt: "v1", content: "<p>乔把钥匙递给了<em>宋</em>。</p>" },
  { id: "a", title: "After", updatedAt: "v2", content: "<p>宋攥着钥匙。</p><p>钥匙在哪？</p>" },
  { id: "c", title: "Missing", updatedAt: "v3", content: "<p>钥匙还在吗？</p>" },
]
const archives = new Map([
  ["a", {
    orderIndex: 1, status: "stale", generatedBy: "ai",
    characterStates: [{ name: "宋", state: "躲藏", changes: "离家" }],
    ledger: [{ name: "钥匙", delta: "遗失", balance: "不明", note: "河底" }, { name: "零钱", balance: 0 }],
    timeline: [{ storyTime: "次日", event: "失踪" }],
  }],
  ["b", {
    orderIndex: 2, status: "fresh", generatedBy: "manual",
    characterStates: [{ name: "宋", state: "在家" }],
    ledger: [{ name: "钥匙", delta: "乔交给宋", balance: "宋", note: "乔把钥匙递给了宋。" }],
    timeline: [{ storyTime: "夜里", event: "交接" }],
  }],
  ["removed", { ledger: [{ name: "钥匙" }] }],
])
const search = (kind, query = "", limit = 30) => traceChapters(chapters, archives, kind, query, limit)
const objects = search("ledger", " 钥匙 ").items
assert.deepEqual(objects.map(row => row.chapter.id), ["b", "a"])
assert.deepEqual(objects.map(row => row.state), ["宋", "不明"])
assert.deepEqual(objects.map(row => row.evidence), ["verbatim", "mention"])
assert.equal(objects[0].source.quote, "乔把钥匙递给了宋。")
assert.equal(objects[1].source.quote, "钥匙")
assert.equal(objects[1].source.updatedAt, "v2")
assert.equal(objects[1].archive.status, "stale")
assert.equal(objects[1].archive.generatedBy, "ai")
assert.equal(search("ledger", "宋").items.length, 1)
assert.equal(search("ledger", "0").items[0].evidence, "missing")
assert.deepEqual(search("character", "宋").items.map(row => row.state), ["在家", "躲藏"])
assert.deepEqual(search("timeline").items.map(row => row.name), ["夜里", "次日"])
assert.equal(search("prose", "  ").items.length, 0)
assert.equal(search("prose", "钥匙", 3).more, true)
const prose = search("prose", "钥匙", 4)
assert.equal(prose.more, false)
assert.deepEqual(prose.items.map(row => [row.chapter.id, row.source.occurrence]), [["b", 0], ["a", 0], ["a", 1], ["c", 0]])
assert.equal(prose.items[2].source.before, "宋攥着钥匙。\n")
assert.equal(search("all", "钥匙").items.length, 6)
assert.equal(search("all", "absent").items.length, 0)

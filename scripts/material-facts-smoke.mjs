import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const result = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/yanfield/lib/ai/agent/", import.meta.url)),
    contents: 'export * from "./material-facts"; export { stageFields } from "./changes"; export { prepareMaterial } from "./materials"',
  },
  bundle: true, platform: "node", format: "esm", write: false,
})
const { stateExceptions, citationProblem, checkNoteAddition, stageFields, prepareMaterial } =
  await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"))

assert.deepEqual(stateExceptions("她走回去。桌上并没有碗。人散了。"), ["桌上并没有碗。\n人散了。"])
assert.deepEqual(stateExceptions("They left. It was already empty."), ["It was already empty."])
assert.equal(stateExceptions("从未见过。根本没去过。尚未动身。").length, 2)
assert.deepEqual(stateExceptions("她从门口走过。"), [])

const question = "“茶是她泡的？”他问。"
const answer = "“不是。”她摇头。"
assert.match(citationProblem("她泡了茶。", [question]), /问句/)
assert.match(citationProblem("The hall was open.", ['"Was the hall open?" she asked.']), /问句/)
assert.equal(citationProblem("他问茶是谁泡的。", [question]), undefined)
assert.equal(citationProblem("她否认泡茶。", [question, answer]), undefined)
const exchange = ["他关上窗。", "茶还温着。", "“她自己泡茶的？”我问。"]
assert.match(citationProblem("屋里暖和，他说她自己泡茶了。", exchange), /问句/)
assert.equal(citationProblem("他说她自己泡茶了。", [...exchange, "“嗯。”"]), undefined)
assert.equal(citationProblem("他说她自己泡茶了。", [...exchange, "他点头。"]), undefined)
assert.equal(citationProblem("她自己泡茶了。", [...exchange, "她自己泡茶，还煮了饭。"]), undefined)
assert.equal(citationProblem("他关上窗，问她是否自己泡茶。", exchange), undefined)
assert.equal(citationProblem("茶还温着。", exchange), undefined)
const witness = ['"Eli called the doctor?" she asked.', "She took a seat."]
assert.match(citationProblem("Eli called the doctor.", witness), /问句/)
assert.equal(citationProblem("Eli called the doctor.", [...witness, '"Yes," he replied.']), undefined)
assert.match(citationProblem("她答：“我没泡茶。”", [question, answer]), /直接引语/)
assert.equal(citationProblem("她答：“不是。”", [question, answer]), undefined)
assert.match(citationProblem("At 14:22", ["At 14:23, a bell rang."]), /时刻/)
assert.equal(citationProblem("07:31 起飞", ["7：31 起飞。"]), undefined)

const sourceId = "chapter"
const text = [question, answer, "蒸汽从壶嘴里钻出来。"].join("\n")
const evidence = (field, quote) => ({ field, sourceId, quote })
const fields = { title: "茶", description: "她泡了茶。", notes: "水热着。" }
const card = { kind: "foreshadow", fields, evidence: [
  evidence("description", question), evidence("notes", "蒸汽从壶嘴里钻出来。"),
] }
const auto = prepareMaterial(card, [{ id: sourceId, title: "一", text, candidate: false }], [])
assert.deepEqual(auto.fields, { title: "茶", notes: "水热着。" })
assert.deepEqual(auto.evidence.map(e => e.field), ["notes"])

const run = { request: "按原文建卡", changes: [] }
const workspace = {
  observed: new Map([["chapter:chapter", { content: text }]]),
  permitted() {}, mentioned: () => false, cards: () => [], pendingProse() {}, readContains: (_, quote) => text.includes(quote),
  candidate: (kind, id) => run.changes.find(c => c.kind === kind && c.id === id),
}
assert.throws(() => stageFields(card, run, workspace), /问句/)
assert.equal(run.changes.length, 0)
const note = stageFields({ ...card, fields: { ...fields, description: "她否认泡茶。" },
  evidence: [...card.evidence, evidence("description", answer)] }, run, workspace)
assert.equal(note.evidence.length, 3)
workspace.observed.set("foreshadow:" + note.id, note.after)
const update = value => stageFields({ id: note.id, kind: card.kind, fields: value }, run, workspace)
assert.equal(update({ description: "她否认泡茶。" }).evidence.length, 3)
assert.deepEqual(update({ description: "新设定" }).evidence.map(e => e.field), ["notes"])
note.evidence[0].candidate = true
assert.equal(update({ notes: "水热着。另一项安排。" }).evidence[0].candidate, true)
assert.throws(() => update({ notes: "改了。" }), /待审正文/)
assert.equal(note.after.notes, "水热着。另一项安排。")

assert.throws(() => checkNoteAddition("每项加一句", "旧事。", "新事。"), /原备注/)
assert.throws(() => checkNoteAddition("Add to the notes", "Old.", "New."), /原备注/)
checkNoteAddition("每项加一句", "旧事。", "旧事。新事。")
checkNoteAddition("每项加一句，备注改为另一段", "旧事。", "新事。")
console.log("[dsh-yanfield] material evidence, revisions and note retention OK")

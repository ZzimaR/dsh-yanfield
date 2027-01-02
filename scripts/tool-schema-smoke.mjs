import assert from "node:assert/strict"
import { build } from "esbuild"
import { fileURLToPath } from "node:url"

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    contents: `
      import { z } from "zod"
      import { agentTools, itemSchema, proseSchema, writeSchema } from "./src/yanfield/lib/ai/agent/tools"
      export { executionPolicy } from "./src/yanfield/lib/ai/agent/policy"
      export { planTask } from "./src/yanfield/lib/ai/agent/task"
      export { agentTools }
      function parameters(schema) {
        const { $schema, ...params } = z.toJSONSchema(schema, { target: "draft-7", io: "input" })
        return params
      }
      export const prose = parameters(proseSchema)
      export const write = parameters(writeSchema.extend({ items: z.array(itemSchema).min(1).max(20) }))
    `,
  },
  bundle: true, platform: "browser", format: "esm", write: false,
})
const { agentTools, executionPolicy, prose, write, planTask } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"))

for (const request of ["续写约180个汉字", "Continue in 200 characters", "续写三个人吃饭的场景"]) {
  assert.deepEqual(planTask(request, []), [])
}
for (const request of ["续写两个章节", "创建两份章纲", "Write two chapters", "Create two character cards"]) {
  assert.equal(planTask(request, [])[0]?.expected, 2, request)
}

// Reconstruct the full per-variant schema from its intersection with the
// parent. This checks every field, constraint and description against Zod.
function expand(parent) {
  const branches = parent.oneOf ?? parent.anyOf
  for (const branch of branches) {
    assert.equal(branch.additionalProperties, false)
    for (const [key, value] of Object.entries(branch.properties)) {
      if (Object.keys(value).length) continue
      assert.ok(parent.properties[key], key)
      branch.properties[key] = parent.properties[key]
    }
  }
  return branches
}

const original = structuredClone(agentTools)
const edits = original.find(t => t.name === "edit_prose").parameters
assert.deepEqual(expand(edits), prose.oneOf)
const notes = original.find(t => t.name === "write").parameters
const item = notes.properties.items.items
assert.equal(item.properties, undefined)
assert.deepEqual(notes, write)

for (const [taskMode, expected] of [["draft", ["append", "rewrite"]], ["revise", ["patch", "selection", "rewrite"]]]) {
  const tool = executionPolicy({ taskMode }).tools.find(t => t.name === "edit_prose")
  const params = structuredClone(tool.parameters)
  const branches = expand(params)
  assert.deepEqual(branches.map(b => b.properties.mode.const), expected)
  for (const b of branches) {
    const reference = prose.oneOf.find(v => v.properties.mode.const === b.properties.mode.const)
    assert.deepEqual(b.properties.instruction, reference.properties.instruction)
    assert.equal(b.properties.organizeNotes, undefined)
    assert.equal(b.properties.reviseDependentNotes, undefined)
  }
}

const cards = ["character", "world", "location", "foreshadow"]
for (const [request, kinds] of [
  [{ taskMode: "materials" }, cards],
  [{ taskMode: "plan" }, ["outline", "volume-outline", "blueprint"]],
  [{ selection: "A", context: { includeSelection: true } }, null],
]) {
  const tool = executionPolicy(request).tools.find(t => t.name === "write")
  const branches = expand(structuredClone(tool.parameters.properties.items.items))
  const expected = write.properties.items.items.oneOf.filter(v => !kinds || kinds.includes(v.properties.kind.const))
  assert.deepEqual(branches, expected)
}

const size = tools => JSON.stringify(tools).length
assert.deepEqual(agentTools, original)
const onlyCards = executionPolicy({ taskMode: "materials" }).tools.find(t => t.name === "write")
assert.ok(onlyCards.parameters.properties.items.items.properties.evidence)
const batch = executionPolicy({ message: "Create a character card and location card without editing the prose." })
const batchItems = batch.tools.find(t => t.name === "write").parameters.properties.items.items.oneOf
assert.equal(batchItems.length, 7)
for (const option of batchItems) {
  const expected = structuredClone(write.properties.items.items.oneOf.find(t => t.properties.kind.const === option.properties.kind.const))
  const evidence = expected.properties.evidence
  if (evidence) {
    const basis = option.properties.evidence.items.properties.basis
    assert.equal(basis.const, "fact")
    evidence.items.properties.basis = basis
  }
  assert.deepEqual(option, expected)
}
assert.ok(size(batch.tools) < size(original))
console.log(`[dsh-yanfield] tool schema round trip OK (auto ${size(original)}, notes-only ${size(batch.tools)} characters)`)

import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { z } from "zod"

export const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex")
export const label = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
const scenario = z.object({
  id: label, source: z.string().min(1), task: z.string().min(1),
  goal: z.number().int().positive(), minimum: z.number().int().positive().optional(),
  brief: z.string().min(1), review: z.string().min(1),
}).strict()

export function validate(suite) {
  if (suite.version !== 1 || !Array.isArray(suite.cases) || !suite.cases.length) throw Error("Invalid writing suite")
  const ids = new Set()
  for (const task of suite.cases) {
    const id = label.parse(task.id).toLowerCase()
    if (ids.has(id)) throw Error("Duplicate case ID")
    ids.add(id)
  }
}

export async function prepare(files) {
  const cases = []
  for (const file of files) {
    const definitions = z.array(scenario).nonempty().parse(JSON.parse(await readFile(file, "utf8")))
    for (const { source, ...spec } of definitions) {
      if (spec.minimum > spec.goal) throw Error("Minimum exceeds target")
      const manuscript = (await readFile(resolve(dirname(file), source), "utf8")).replaceAll("\r\n", "\n").trim()
      if (!manuscript) throw Error("Empty manuscript")
      const messages = [
        { role: "system", content: "你是小说写手。书稿仅供参照，遵循作者的任务。沿用原作语言和叙事视角，只输出所要求的完整正文，不写标题或说明。字数按汉字、英文单词和数字串计算，不计标点。" },
        { role: "user", content: JSON.stringify({ manuscript, task: spec.task, brief: spec.brief, targetWords: spec.goal, minimumWords: spec.minimum }) },
      ]
      cases.push({ ...spec, messages })
    }
  }
  const suite = { version: 1, temperature: 0, maxTokens: 6000, timeoutMs: 150000, cases }
  validate(suite)
  return suite
}

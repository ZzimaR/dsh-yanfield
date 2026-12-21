import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { digest, label, validate } from "./suite.mjs"

export const root = join(".tmp-test", "eval", "writing")
export const pathFor = id => join(root, label.parse(id))
export const load = async file => JSON.parse(await readFile(file, "utf8"))
export const save = (file, data) => writeFile(file, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 })

export async function run(id, suite, provider, repeats, base = root) {
  validate(suite)
  const dir = join(base, label.parse(id))
  await mkdir(base, { recursive: true })
  await mkdir(dir)
  const manifest = { fingerprint: digest(suite), suite, provider: provider.identity, repeats, started: new Date().toISOString() }
  await save(join(dir, "manifest.json"), manifest)
  let failed = false
  for (let sample = 1; sample <= repeats; sample++) {
    for (const task of suite.cases) {
      const start = performance.now()
      let result
      try {
        result = await provider.generate(task.messages, suite)
      } catch (error) {
        const failure = error.name === "TimeoutError" ? "timeout" : Number.isInteger(error.status) ? "HTTP " + error.status : "request"
        result = { failure, text: "" }
      }
      const ok = result.finish === "stop" && !!result.text.trim()
      failed ||= !ok
      const row = { caseId: task.id, sample, durationMs: Math.round(performance.now() - start), ...result, ok }
      await save(join(dir, task.id + "." + sample + ".json"), row)
      console.log(task.id, sample, ok ? "complete" : result.failure ?? "incomplete", row.durationMs + "ms")
    }
  }
  return !failed
}

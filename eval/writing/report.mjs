import { build } from "esbuild"
import { join } from "node:path"
import { digest, label, validate } from "./suite.mjs"
import { load, root } from "./run.mjs"

// Use the editor's word count, including its treatment of mixed-language prose.
const bundle = await build({
  stdin: { contents: 'export { countWords } from "./src/yanfield/lib/ui/cn.ts"', resolveDir: process.cwd() },
  platform: "node", format: "esm", bundle: true, write: false,
})
const { countWords } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"))

export function measure(task, row) {
  const text = row.text.trim()
  const words = countWords(text)
  const complete = !row.failure && row.finish === "stop" && words > 0
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const seen = new Set()
  const original = JSON.parse(task.messages[1].content).manuscript
  const sourceLines = new Set(original.split(/\r?\n/).map(line => line.trim()))
  let copied = 0
  let repeated = 0
  for (const line of lines) {
    if (sourceLines.has(line)) copied += countWords(line)
    if (seen.has(line)) repeated += countWords(line)
    seen.add(line)
  }
  return {
    ...row, words, complete,
    inRange: complete && Math.abs(words - task.goal) <= task.goal * 0.15 && words >= (task.minimum ?? 0),
    floorMet: task.minimum == null ? null : complete && words >= task.minimum,
    sourceShare: complete ? copied / words : null,
    repeatedShare: complete ? repeated / words : null,
    deviation: complete ? Math.abs(words - task.goal) / task.goal : null,
  }
}

export async function readRuns(ids, base = root) {
  const runs = []
  if (new Set(ids.map(id => id.toLowerCase())).size !== ids.length) throw Error("Duplicate run ID")
  for (const id of ids) {
    const dir = join(base, label.parse(id))
    const manifest = await load(join(dir, "manifest.json"))
    const { suite, fingerprint, repeats } = manifest
    validate(suite)
    if (digest(suite) !== fingerprint || !Number.isInteger(repeats) || repeats < 1 || repeats > 10 ||
        (runs.length && (runs[0].fingerprint !== fingerprint || runs[0].repeats !== repeats))) {
      throw Error("Incompatible benchmark inputs or repeat counts")
    }
    const rows = []
    for (const task of suite.cases) {
      for (let sample = 1; sample <= repeats; sample++) {
        const file = join(dir, label.parse(task.id) + "." + sample + ".json")
        const result = await load(file).catch(error => {
          if (error.code !== "ENOENT") throw error
          return { caseId: task.id, sample, failure: "missing", text: "" }
        })
        if (result.caseId !== task.id || result.sample !== sample) throw Error("Mismatched sample")
        rows.push(measure(task, result))
      }
    }
    runs.push({ ...manifest, id, rows })
  }
  return runs
}

function mean(rows, key) {
  const values = rows.map(row => row[key]).filter(Number.isFinite)
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
}
function percent(n) {
  return n === null ? "—" : (n * 100).toFixed(1) + "%"
}
function total(rows, key) {
  return rows.every(r => Number.isFinite(r[key])) ? rows.reduce((n, r) => n + r[key], 0) : "—"
}

export function render(runs) {
  const lines = ["# Writing benchmark v1", "", "Input fingerprint " + runs[0].fingerprint, "",
    "Complete means a normal stop with nonempty prose. In range allows ±15% and respects the minimum. Failed samples count against both rates.", "",
    "|Run|Model|Case|Words by sample|Complete|In range|Minimum met|Mean abs. deviation|Repeated lines|Source lines|Time (ms)|Input tokens|Output tokens|",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
  for (const run of runs) {
    for (const task of [...run.suite.cases, null]) {
      const rows = run.rows.filter(row => !task || row.caseId === task.id)
      const fraction = key => rows.filter(row => row[key]).length + "/" + rows.length
      const floors = rows.filter(r => r.floorMet !== null)
      const lengths = task ? rows.map(r => r.complete ? r.words : r.failure ?? "incomplete").join(", ") : "—"
      lines.push("|" + [run.id, run.provider.model, task ? task.id + " (" + task.goal + ")" : "Total",
        lengths, fraction("complete"), fraction("inRange"),
        floors.length ? floors.filter(r => r.floorMet).length + "/" + floors.length : "—",
        percent(mean(rows, "deviation")), percent(mean(rows, "repeatedShare")), percent(mean(rows, "sourceShare")),
        total(rows, "durationMs"), total(rows, "input"), total(rows, "output")].join("|") + "|")
    }
  }
  return lines.join("\n")
}

export async function report(ids) {
  const runs = await readRuns(ids)
  console.log(render(runs))
  if (runs.some(run => run.rows.some(r => !r.complete))) process.exitCode = 1
}

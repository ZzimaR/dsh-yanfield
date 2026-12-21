import { randomInt } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { readRuns } from "./report.mjs"
import { load, pathFor, save } from "./run.mjs"

const axes = ["brief", "continuity", "character", "prose"]

// The reviewer receives only the packet subdirectory, never the run mapping.
export async function blind(name, ids) {
  const runs = await readRuns(ids)
  const dir = pathFor(name)
  await mkdir(dir)
  const packet = join(dir, "packet")
  await mkdir(packet)
  const key = {}
  const ratings = {}
  for (const task of runs[0].suite.cases) {
    const candidates = runs.flatMap(run => run.rows
      .filter(row => row.caseId === task.id && row.complete)
      .map(({ sample, text }) => ({ sample, text, run: run.id })))
    let body = "# " + task.id + "\n\n" + task.messages[0].content + "\n\n" + task.task + " · " + task.goal +
      (task.minimum ? " (min " + task.minimum + ")" : "") + "\n\n" + task.brief + "\n\n" + task.review +
      "\n\n" + JSON.parse(task.messages[1].content).manuscript
    while (candidates.length) {
      const [{ sample, text, run }] = candidates.splice(randomInt(candidates.length), 1)
      const code = task.id + "." + (candidates.length + 1)
      key[code] = { run, sample, task: task.id }
      ratings[code] = Object.fromEntries([...axes.map(axis => [axis, null]), ["notes", ""]])
      body += "\n\n---\n\n# " + code + "\n\n" + text
    }
    await writeFile(join(packet, task.id + ".md"), body, { flag: "wx" })
  }
  await save(join(dir, "key.json"), key)
  await save(join(packet, "ratings.json"), ratings)
}

export async function reveal(name) {
  const dir = pathFor(name)
  const key = await load(join(dir, "key.json"))
  const scores = await load(join(dir, "packet", "ratings.json"))
  const groups = new Map()
  for (const [code, { run }] of Object.entries(key)) {
    const row = scores[code]
    if (!axes.every(axis => Number.isInteger(row?.[axis]) && row[axis] >= 1 && row[axis] <= 5)) {
      throw Error("Expected ratings from 1 to 5 for " + code)
    }
    if (!groups.has(run)) groups.set(run, [])
    groups.get(run).push(row)
  }
  return [...groups].map(([run, rows]) => ({
    run, samples: rows.length,
    ...Object.fromEntries(axes.map(axis => [axis, rows.reduce((n, r) => n + r[axis], 0) / rows.length])),
  }))
}

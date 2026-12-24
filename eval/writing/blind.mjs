import assert from "node:assert/strict"
import { label } from "./suite.mjs"
import { randomInt } from "node:crypto"
import { dirname, join } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
import { readRuns } from "./report.mjs"
import { load, pathFor, save } from "./run.mjs"

const axes = ["brief", "continuity", "character", "prose"]

// The reviewer receives only the packet subdirectory, never the run mapping.
export async function blind(name, ids) {
  const runs = await readRuns(ids)
  await writePacket(name, runs[0].suite.cases.map(task => {
    const candidates = runs.flatMap(run => run.rows
      .filter(row => row.caseId === task.id && row.complete)
      .map(({ sample, text }) => ({ sample, text, run: run.id })))
    const body = "# " + task.id + "\n\n" + task.messages[0].content + "\n\n" + task.task + " · " + task.goal +
      (task.minimum ? " (min " + task.minimum + ")" : "") + "\n\n" + task.brief + "\n\n" + task.review +
      "\n\n" + JSON.parse(task.messages[1].content).manuscript
    return { id: task.id, body, candidates }
  }))
}

// Compare end-to-end creative runs, including the planner and tools.
// Keep the scoring questions and run identities out of the generation prompts.
export async function agentBlind(name, files) {
  const runs = await Promise.all(files.map(file => load(file)))
  const plain = text => text.replace(/<\/p>/gi, "\n").replace(/<[^>]*>/g, "").trim()
  const source = ({ book, task, model, prompt, chapters, titles }) => ({ book, task, model, prompt, chapters, titles })
  const reference = runs[0].map(source)
  assert.ok(reference.length && new Set(reference.map(row => row.book.toLowerCase())).size === reference.length)
  for (const run of runs) assert.deepEqual(run.map(source), reference, "Unmatched books, prompts, or models")
  const cases = reference.map(({ book, task, prompt, chapters, titles }, i) => {
    assert.ok(task === "continue" && prompt && chapters.length && titles?.length === chapters.length, "Missing creative inputs")
    const manuscript = chapters.map((html, j) => titles[j] + "\n" + plain(html)).join("\n\n")
    const candidates = runs.map((rows, j) => {
      const row = rows[i]
      const draft = row.drafts?.[0]
      assert.ok(row.status === "ready" && !row.incomplete && row.changes === 1 && plain(draft?.content ?? ""),
        "Incomplete sample: " + files[j] + " / " + book)
      return { run: files[j], sample: 1, text: draft.title + "\n\n" + plain(draft.content) }
    })
    const rubric = "Check the brief and trace completed transfers in order. Read for the narrator’s own voice. What would be lost by cutting a pause or moving a reaction to another story? Does a detail change a choice? Cite passages and distinguish unanswered questions from contradictions."
    return { id: label.parse(book), body: [prompt, rubric, manuscript].join("\n\n"), candidates }
  })
  await writePacket(name, cases)
}

async function writePacket(name, cases) {
  const dir = pathFor(name)
  await mkdir(dirname(dir), { recursive: true })
  await mkdir(dir)
  const packet = join(dir, "packet")
  await mkdir(packet)
  const key = {}
  const ratings = {}
  for (let { id, body, candidates } of cases) {
    while (candidates.length) {
      const [{ sample, text, run }] = candidates.splice(randomInt(candidates.length), 1)
      const code = id + "." + (candidates.length + 1)
      key[code] = { run, sample, task: id }
      ratings[code] = Object.fromEntries([...axes.map(axis => [axis, null]), ["notes", ""]])
      body += "\n\n---\n\n# " + code + "\n\n" + text
    }
    await writeFile(join(packet, id + ".md"), body, { flag: "wx" })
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

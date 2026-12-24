import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { prepare } from "./suite.mjs"
import { load, root, run } from "./run.mjs"
import { readRuns, render } from "./report.mjs"
import { blind, reveal, agentBlind } from "./blind.mjs"
import { connect } from "./provider.mjs"

const home = await mkdtemp(join(tmpdir(), "writing-eval-"))
const cwd = process.cwd()
try {
  process.chdir(home)
  const input = { id: "tide", task: "Continue", source: "book.txt", goal: 4, minimum: 3,
    brief: "Follow the tide", review: "Private review question" }
  await writeFile("book.txt", "Tide falls.\r\n船归")
  await writeFile("suite.json", JSON.stringify([input]))
  const suite = await prepare(["suite.json"])
  await assert.rejects(prepare(["suite.json", "suite.json"]), /Duplicate/)
  await writeFile("book.txt", "Later edit")
  let calls = 0
  const provider = {
    identity: { model: "local" },
    async generate(messages) {
      calls++
      assert.match(messages[1].content, /Tide falls/)
      assert.doesNotMatch(JSON.stringify(messages), /Private review question/)
      return { text: "船归\n船归", finish: "stop", input: 11, output: 3 }
    },
  }
  assert.ok(await run("a", suite, provider, 2))
  await assert.rejects(run("a", suite, provider, 2), { code: "EEXIST" })
  assert.equal(calls, 2)
  assert.ok(!await run("b", suite, {
    identity: { model: "other" },
    generate() {
      if (++calls === 3) throw Error("sensitive message")
      return { text: "Wind lifts the sail", finish: "length" }
    },
  }, 2))
  const rows = await readRuns(["a", "b"])
  assert.equal(rows[0].rows[0].words, 4)
  assert.equal(rows[0].rows[0].sourceShare, 1)
  assert.equal(rows[0].rows[0].repeatedShare, 0.5)
  assert.ok(rows[0].rows[0].inRange)
  assert.ok(rows[1].rows.every(row => !row.complete && !row.floorMet))
  assert.doesNotMatch(JSON.stringify(rows), /sensitive message/)
  assert.match(render(rows), /0\/2/)
  await run("c", await prepare(["suite.json"]), providerForFailure(), 2)
  await assert.rejects(readRuns(["a", "c"]), /Incompatible/)
  await run("d", suite, provider, 1)
  await assert.rejects(readRuns(["a", "d"]), /Incompatible/)
  await blind("blind", ["a", "b"])
  const file = join(root, "blind", "packet", "ratings.json")
  const ratings = await load(file)
  assert.equal(Object.keys(ratings).length, 2)
  await assert.rejects(reveal("blind"), /Expected ratings/)
  for (const row of Object.values(ratings)) Object.assign(row, { brief: 3, continuity: 4, character: 5, prose: 2 })
  await writeFile(file, JSON.stringify(ratings))
  assert.equal((await reveal("blind"))[0].prose, 2)
  await rm(join(root, "a", "tide.1.json"))
  assert.equal((await readRuns(["a"]))[0].rows[0].failure, "missing")
  await assert.rejects(connect("test", "http://example.org"))
  await assert.rejects(connect("test", "https://example.org/?key=secret"))
  const story = { book: "tide", task: "continue", model: "offline", prompt: "Continue", titles: ["Low tide"],
    chapters: ["<p>Waves</p>"], status: "ready", changes: 1, drafts: [{ title: "High tide", content: "<p>Boat</p>" }] }
  const files = ["original.json", "candidate.json"]
  await writeFile(files[0], JSON.stringify([story]))
  for (const diff of [{ prompt: "Edit" }, { chapters: ["Other"] }, { incomplete: 1 }]) {
    await writeFile(files[1], JSON.stringify([{ ...story, ...diff }]))
    await assert.rejects(agentBlind("panel", files), /Unmatched|Incomplete/)
  }
  await writeFile(files[1], JSON.stringify([{ ...story, drafts: [{ title: "Return", content: "<p>Sail</p>" }] }]))
  await agentBlind("panel", files)
  const packet = await readFile(join(root, "panel", "packet", "tide.md"), "utf8")
  assert.match(packet, /Low tide\nWaves/)
  assert.match(packet, /Sail/)
  assert.match(packet, /Boat/)
  assert.doesNotMatch(packet, /original.json|candidate.json|offline/)
  console.log("Writing benchmark checks passed")
} finally {
  process.chdir(cwd)
  await rm(home, { recursive: true, force: true })
}

function providerForFailure() {
  return { identity: { model: "offline" }, generate: () => ({ text: "", finish: "stop" }) }
}

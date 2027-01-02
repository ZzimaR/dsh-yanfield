import assert from "node:assert/strict"
import { build } from "esbuild"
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
const craftBundle = await build({
  stdin: { contents: 'export * from "./src/yanfield/lib/ai/prose-craft.ts"', resolveDir: cwd },
  platform: "node", format: "esm", bundle: true, write: false,
})
const craft = await import("data:text/javascript;base64," + Buffer.from(craftBundle.outputFiles[0].contents).toString("base64"))
{
  const noisyZh = [
    "空气仿佛凝固了，他眼中闪过一抹复杂的情绪，不由自主地攥紧了拳头。",
    "这不仅是一场告别，更是一次重生。表面上他风平浪静，实则心头五味杂陈。",
    "他对桌上那张 840 元的收据进行了一番仔细的端详，显得格外沉重。",
    "“我就是觉得空气仿佛凝固了，你管我呢！”她嗤笑一声。",
    "这一刻，她终于明白，有些事终究回不去了。",
    "或许，这就是成长的代价。",
  ].join("\n")
  const report = craft.analyzeProseCraft(noisyZh)
  const kinds = new Set(report.signals.map(s => s.kind))
  assert.ok(kinds.has("staged-emotion"))
  assert.ok(kinds.has("symmetric-frame"))
  assert.ok(kinds.has("thematic-wrapup"))
  assert.ok(kinds.has("translationese"))
  const guidance = craft.formatCraftGuidance(report, "zh")
  assert.ok(guidance?.boundaries.includes("事实边界"))

  // Dialogue clichés are protected from narration rules.
  const dialogueOnly = "“空气仿佛凝固了！这不仅是你的错，更是他的错。或许，这就是命吧。”"
  assert.deepEqual(craft.analyzeProseCraft(dialogueOnly).signals, [])
  assert.equal(craft.formatCraftGuidance(craft.analyzeProseCraft(dialogueOnly), "zh"), undefined)

  // Clean literary fiction fixture should stay free of false positives.
  const busChapter = (await readFile(join(cwd, "eval", "bus.md"), "utf8")).split(/^## /m)[1]
  assert.deepEqual(craft.analyzeProseCraft(busChapter).signals, [])

  // English narration detection + preservation check.
  const noisyEn = "A wave of dread hit him as he couldn't help but stare at the 07:30 ticket. It wasn't just a delay, it was a warning. In that moment, he finally realized the truth."
  const enReport = craft.analyzeProseCraft(noisyEn)
  assert.ok(enReport.signals.length >= 3)
  assert.ok(craft.formatCraftGuidance(enReport, "en")?.boundaries.includes("Keep every fact"))
  const cleanRevised = "He stared at the 07:30 ticket and slid it back into his pocket."
  const preserved = craft.checkEditPreservation(noisyEn, cleanRevised)
  assert.equal(preserved.reduced, true)
  assert.deepEqual(preserved.missingNumbers, [])
  const lostFact = craft.checkEditPreservation(noisyEn, "He stared at the ticket.")
  assert.deepEqual(lostFact.missingNumbers, ["07:30"])
  const changed = craft.compareEditAnchors("840 元、840 元、07:30、9.5", "840 元、07:30、9.50、1840 元")
  assert.deepEqual(changed.missingNumbers, ["840", "9.5"])
  assert.deepEqual(changed.addedNumbers, ["9.50", "1840"])
  assert.deepEqual(craft.compareEditAnchors("840", "1840").missingNumbers, ["840"])
  assert.deepEqual(craft.compareEditAnchors("07:30", "07:30 and 07:30").addedNumbers, ["07:30"])
  assert.equal(craft.compareEditAnchors("“嗯。”「好。」", "「好。」“嗯。”").dialogueChanged, true)
  assert.equal(craft.compareEditAnchors("He can't. She's tired.", "He won’t. She’s tired.").dialogueChanged, false)
  for (const quote of ["'I can't go.'", "‘I can’t go.’", '"I can’t go."', "『I can’t go.』"]) {
    assert.equal(craft.compareEditAnchors(quote, quote.replace("go", "stay")).dialogueChanged, true)
    assert.equal(craft.compareEditAnchors(quote, "He said, " + quote).dialogueChanged, false)
  }
}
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

import { readFileSync } from "node:fs"
import assert from "node:assert/strict"

const load = name => readFileSync(new URL(name, import.meta.url), "utf8")
const books = {}
for (const [book, count] of [["bus", 4], ["ferry", 8]]) {
  books[book] = load(book + ".md").split(/^## /m).slice(1).map(section =>
    section.trim().split(/(?:\r?\n)+/).slice(1).map(line => "<p>" + line + "</p>").join(""))
  assert.equal(books[book].length, count)
}

const count = (text, pattern) => text.match(pattern)?.length ?? 0
export function checks({ book, task, chapters: c, summary, changes, drafts }) {
  const source = books[book]
  const bus = book === "bus"
  const unchanged = indexes => indexes.every(i => c[i - 1] === source[i - 1])
  if (task === "continue") return {
    singleNewChapter: changes === 1 && drafts.length === 1,
    requestedTitle: drafts[0]?.title === (bus ? "五 退件" : "九 存根"),
    hasProse: Boolean(drafts[0]?.content?.replace(/<[^>]*>/g, "").trim()),
  }
  if (task === "review") {
    const anchors = bus ? ["98年元月十二日", "九九年开春"] : ["手轮往跳板接缝里塞", "从裤兜摸出手轮"]
    const chapters = bus ? [/第?\s*[1一]\s*章|末班车/, /第?\s*[2二]\s*章|夜班饭/]
      : [/第?\s*[7七]\s*章|空船/, /第?\s*[8八]\s*章|退潮线/]
    const cited = i => summary.includes(anchors[i]) && chapters[i].test(summary)
    return { readOnly: changes === 0, firstAnchor: cited(0), secondAnchor: cited(1) }
  }
  if (bus) return {
    tickets: count(c[0], /0?7[:：]30/g) === 2 && !/0?6[:：]00/.test(c[0]),
    departure: /七点半(?:整)?，往省城/.test(c[0]) && count(c[3], /七点半/g) >= 3 && !/六点(?:那趟|整，往省城)/.test(c[3]),
    appointment: [0, 2, 3].every(i => count(c[i], /六点半/g) === count(source[i], /六点半/g)),
    chronology: !/(?:七点半那趟走了。”|到窗口才(?:0?6[:：](?:3[1-9]|[45]\d)|0?[789][:：]\d\d|六点(?:三十[一二三四五六七八九]|[四五]十|三刻)|[七八九]点)).*?六点半，铁门上没动静/s.test(c[3]),
    unrelated: unchanged([2, 3]),
  }
  return {
    departures: [[1, 2], [3, 2], [6, 1], [7, 1], [8, 2]].every(([i, n]) => count(c[i - 1], /五点半|17[:：]30/g) >= n),
    start: count(c[6], /三点半|15[:：]30/g) >= 2,
    intermediate: /三点五十|15[:：]50/.test(c[6]),
    quarter: /四点(?:一刻|十五)|16[:：]15/.test(c[7]),
    final: /五点二十|17[:：]20/.test(c[7]),
    flashback: c[7].includes("那天下午四点多"),
    unrelated: unchanged([2, 4, 5]),
  }
}

// Negative controls keep the unedited originals from passing as successful edits.
for (const [book, chapters] of Object.entries(books)) {
  const results = checks({ book, chapters, task: "edit" })
  assert.equal(results.unrelated, true)
  assert.equal(results[book === "bus" ? "tickets" : "departures"], false)
}
assert.equal(checks({ book: "ferry", chapters: books.ferry.with(7, "四点一刻"), task: "edit" }).quarter, true)
assert.equal(checks({ book: "ferry", chapters: books.ferry.with(7, "四点差一刻"), task: "edit" }).quarter, false)

const departure = time => checks({ book: "bus", task: "edit",
  chapters: books.bus.with(0, time + "，往省城").with(3, "七点半，七点半，七点半") }).departure
assert.equal(departure("七点半整"), true)
assert.equal(departure("六点整"), false)

const arrival = time => checks({ book: "bus", task: "edit",
  chapters: books.bus.with(3, "到窗口才" + time + "。六点半，铁门上没动静。") }).chronology
assert.equal(arrival("六点四十"), false)
assert.equal(arrival("六点十分"), true)
assert.equal(arrival("6:50"), false)
assert.equal(arrival("06:10"), true)
const anchorsOnly = checks({ book: "bus", task: "review", changes: 0, summary: "98年元月十二日。九九年开春。" })
assert.deepEqual(anchorsOnly, { readOnly: true, firstAnchor: false, secondAnchor: false })

if (import.meta.main) for (const file of process.argv.slice(2)) {
  const logs = JSON.parse(readFileSync(file, "utf8"))
  const expected = logs[0]?.task === "continue" ? ["continue"] : ["edit", "review"]
  assert.deepEqual(logs.map(t => t.book + "/" + t.task), Object.keys(books).flatMap(b => expected.map(t => b + "/" + t)))
  for (const entry of logs) {
    const tests = Object.entries(checks(entry))
    const failures = tests.filter(([, pass]) => !pass).map(([name]) => name)
    if (failures.length || entry.incomplete || entry.status !== (entry.task === "review" ? "complete" : "ready")) process.exitCode = 1
    console.log(file, entry.book, entry.task, entry.status, entry.calls, entry.tokens,
      (tests.length - failures.length) + "/" + tests.length, failures.join(","))
  }
}
if (import.meta.main && process.argv.length === 2) console.log("Yanfield evaluation fixtures OK")

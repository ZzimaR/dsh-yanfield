import { evaluationKey } from "./key.mjs"
import { writeFile, mkdtemp, readFile, rm } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Readable } from "node:stream"
import assert from "node:assert/strict"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
if (!process.argv.includes("--live")) throw Error("Live evaluation requires --live")
const creative = process.argv.includes("--creative")
const long = process.argv.includes("--long")
const baseline = process.argv.includes("--baseline")
const label = (baseline ? "before" : "after") + (long ? "-long" : creative ? "-creative" : "")
let key = process.env.DEEPSEEK_API_KEY
// Close all native SQLite handles before removing the temporary directory on Windows.
if (!process.env.YANFIELD_EVAL_CHILD) {
  const temp = await mkdtemp(path.join(tmpdir(), "yanfield-eval-"))
  let child
  try {
    child = spawnSync(process.execPath, process.argv.slice(1), {
      stdio: "inherit", env: { ...process.env, YANFIELD_EVAL_CHILD: temp },
    })
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
  process.exit(child.status ?? 1)
}
const dir = process.env.YANFIELD_EVAL_CHILD
const dbPath = path.join(dir, "custom.db")
process.env.YANFIELD_DB_PATH = dbPath
process.env.DSH_HOME = dir
delete process.env.DEEPSEEK_API_KEY

const host = await import(pathToFileURL(path.join(root, baseline ? ".scratch-before.mjs" : "dist/host.js")).href)
const plugin = host.default ?? host
if (plugin.name !== "dsh-yanfield" || typeof plugin.apply !== "function") {
  throw new Error("宿主入口没有导出 apply")
}

const model = process.env.YANFIELD_EVAL_MODEL || "deepseek-flash"
const ctx = {
  get(name) {
    if (name === "connection") return { requestRejection: () => null }
    if (name === "credentials") return { resolve: async () => ({ value: "smoke-fixture" }) }
    return undefined
  },
  deepseekAccount: { getState: async () => ({ status: "signed-out" }) },
  llm: {
    listProviders: () => [{ id: "deepseek-account" }, { id: "deepseek-official" }],
    listModels: async () => [{ id: model, label: model, contextWindow: 128000 }],
  },
}
plugin.apply(ctx)
const handler = host.createHttpHandler(ctx)

function call(method, url, body) {
  const req = Readable.from(body ? [Buffer.from(body)] : [])
  req.method = method
  req.url = url
  req.headers = body ? { "content-type": "application/json" } : {}
  const chunks = []
  let status = 0
  const res = {
    statusCode: 0,
    setHeader() {},
    write(chunk) { chunks.push(Buffer.from(chunk)); return true },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      status = this.statusCode
    },
    on() {},
    off() {},
    get destroyed() { return false },
    get headersSent() { return false },
  }
  return handler(req, res).then(() => ({
    status: status || res.statusCode,
    body: Buffer.concat(chunks).toString("utf8"),
  }))
}


async function api(method, route, body) {
  const result = await call(method, "/yanfield/api" + route, JSON.stringify(body))
  assert.ok(result.status >= 200 && result.status < 300, route + " HTTP " + result.status)
  return JSON.parse(result.body)
}

const tasks = {
  bus: [
    "全书编辑：去省城的发车时间从早六点改为早七点半。读完四章，用patch逐章修正所有受影响的时间、票面数字和行动逻辑，保留父女六点半的约定和结局。不要建卡，无关文字不变。",
    "读完四章，只审稿，不改稿。核对故事日期与汇款凭据是否存在时间矛盾。引用两处逐字原文并标明章号，区分推测和事实。",
  ],
  ferry: [
    "全书编辑：末班渡轮离港时间从下午四点改为下午五点半。逐章读完，用patch同步修正所有受影响的时间和行动逻辑，第七八章当天的各个倒计时节点与离港的间隔保持不变，保留旧事时间与结局。不要建卡，无关文字不变。",
    "读完八章，只审稿，不改稿。核对最后两章装船过程中零件去向与动作是否连贯。引用两处逐字原文并标明章号，区分推测和事实。",
  ],
}
const continuations = {
  bus: "读完已保存四章，续写一章，标题《五 退件》，约900字。开春后邮递员来窗口退一封信。让沈禾面对一个必须亲手办、又不愿意办的手续。让搪瓷缸子有新的用处，八百四十元的归属要接得上。保持原叙事视角，不安排母亲出场，不改旧章，不建卡。",
  ferry: "读完已保存八章，续写一章，标题《九 存根》，约900字。次日顾潮生去交那张抄下来的记录，镇里只肯收一份不署名的。让她用修船的本事争取一个具体结果，写清她怎么面对第一笔还款。末班船已经走了，车床不能回来，不改旧章，不建卡。",
}
const logs = []
const trace = []
let calls = 0
let total = 0
const save = () => writeFile(path.join(root, ".scratch-" + label + ".json"), JSON.stringify(logs, null, 2))
async function agent(input) {
  const result = await call("POST", "/yanfield/api/ai/agent", JSON.stringify({
    ...input, context: { contextBudget: 65000, maxTokens: 4500 },
  }))
  const events = result.body.split(/\r?\n/).filter(l => l.startsWith("data: ")).map(l => JSON.parse(l.slice(6)))
  const run = events.findLast(e => e.type === "agent")?.run
  assert.ok(run, "Missing agent result, HTTP " + result.status)
  return run
}

async function evaluate() {
  key = await evaluationKey(key)
  const headers = { Authorization: "Bearer " + key, "Content-Type": "application/json" }
  ctx.llm.stream = async function*({ messages, tools, maxTokens }) {
    if (calls >= 70 || total >= 950000) throw Error("Evaluation budget reached")
    calls++
    const body = {
      model, temperature: 0, thinking: { type: "disabled" }, max_tokens: Math.min(maxTokens || 4000, 4800),
      messages: messages.map(m => {
        const calls = m.content.filter(t => t.type === "tool-call")
        return {
          role: m.role, content: m.content.filter(t => t.type === "text").map(t => t.text).join(""),
          tool_call_id: m.toolCallId,
          tool_calls: calls.length ? calls.map(t => ({
            id: t.id, type: "function", function: { name: t.name, arguments: t.arguments },
          })) : undefined,
        }
      }),
      tools: tools?.map(f => ({ type: "function", function: f })),
    }
    const response = await fetch("https://api.deepseek.com/chat/completions", {
      headers, method: "POST", body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(110000),
    })
    if (!response.ok) throw Error("HTTP " + response.status)
    const { choices: [choice], usage, model: resolved } = await response.json()
    total += usage.total_tokens
    const m = choice.message
    trace.push({ model: resolved, tokens: usage.total_tokens, tools: m.tool_calls?.map(c => c.function.name),
      searches: m.tool_calls?.filter(c => c.function.name === "search").map(c => c.function.arguments) })
    console.log(label, calls, total, m.tool_calls?.map(c => c.function.name))
    if (m.content) yield { type: "text-delta", text: m.content }
    for (const [index, c] of (m.tool_calls || []).entries()) {
      yield { type: "tool-call-delta", index, id: c.id, name: c.function.name, argumentsDelta: c.function.arguments }
    }
    const hits = usage.prompt_cache_hit_tokens || 0
    yield { type: "usage", usage: { inputTokens: usage.prompt_tokens - hits, cacheReadTokens: hits, outputTokens: usage.completion_tokens } }
    yield { type: "finish", reason: { kind: choice.finish_reason === "length" ? "max-tokens" : "stop" } }
  }

  if (long) {
    const book = await readFile(path.join(root, ".scratch-sanguo.txt"), "utf8")
    const sections = book.replace(/\r/g, "").split(/^(?=第[一二三四五六七八九十百]+回：)/m).slice(1, 31)
    assert.equal(sections.length, 30)
    const novelId = (await api("POST", "/novels", { title: "三國志演義" })).id
    const sessionId = (await api("POST", "/chat/sessions", { novelId, agentId: "supervisor" })).id
    let characters = 0
    for (const section of sections) {
      const [title, ...lines] = section.trim().split("\n")
      const text = lines.join("\n").trim().split(/\n{2,}/).map(t => t.replaceAll("\n", "").trim())
      characters += text.join("").match(/\p{Script=Han}/gu).length
      await api("POST", "/chapters", { novelId, title, content: text.map(t => "<p>" + t + "</p>").join("") })
    }
    console.log("Imported", characters)
    assert.ok(characters > 100000)
    const snapshot = async () => (await api("GET", "/chapters?novelId=" + novelId)).items.map(c => [c.title, c.content])
    const original = await snapshot()
    const tasks = [
      "/review 1-10 追踪孙坚获得玉玺后各方的知情顺序与利益冲突，给出回目和短引文，区分叙述、谎言和传闻。",
      "/review 11-20 追踪传国玉玺、兵权和粮草如何改变孙策、袁术、曹操的选择，证据标回目，标明不确定处。",
      "/review 21-30 检查袁术败亡后玉玺去向、关羽约定与兑现、官渡军粮转折的因果，给出回目和短引文。",
      "只审稿，不改稿。在前30回正文检索「玉璽」，逐字引用第六、十五、十七、二十一回的原文各一处，核对玉玺转手的先后。没有证据时说明缺口。",
      "请在书末新建一章《封泥》，约900字。写官渡之战后，一个虚构的掌书记校对涉及玉璽的旧牍，发现两则互相矛盾的证词。先核对有关回目的原文，再用人物行动表现谁有动机撒谎。不要改变前30回，不另建资料。",
    ]
    for (const [index, message] of tasks.entries()) {
      const start = calls
      const run = await agent({ novelId, sessionId, message })
      assert.deepEqual(await snapshot(), original)
      const pending = run.changes.filter(c => c.state === "pending")
      const notes = run.review?.chapters.filter(c => c.note).length
      logs.push({ message, characters, status: run.status, incomplete: run.incomplete, notes, summary: run.summary,
        trace: trace.slice(start), tools: run.steps.map(s => [s.tool, s.status]), drafts: pending.map(c => c.after) })
      await save()
      console.log(index, run.status, notes, pending.length)
      assert.equal(run.status, index === 4 ? "ready" : "complete")
      assert.ok(!run.incomplete)
      assert.equal(pending.length, index === 4 ? 1 : 0)
      if (index < 3) assert.equal(notes, 10)
      if (index === 4) {
        assert.ok(pending[0].kind === "chapter" && !pending[0].targetId && pending[0].after.content)
        assert.equal(pending[0].after.title, "封泥")
      }
    }
    return
  }
  for (const [book, prompts] of Object.entries(tasks)) {
    const [heading, ...sections] = (await readFile(path.join(root, "eval", book + ".md"), "utf8")).split(/^## /m)
    for (const [i, prompt] of (creative ? [continuations[book]] : prompts).entries()) {
      const start = { calls, total }
      const novelId = (await api("POST", "/novels", { title: heading.slice(2).trim() })).id
      const sessionId = (await api("POST", "/chat/sessions", { novelId, agentId: "supervisor" })).id
      const chapters = []
      for (const section of sections) {
        const [title, ...lines] = section.trim().split(/(?:\r?\n)+/)
        const content = lines.map(line => "<p>" + line + "</p>").join("")
        chapters.push(await api("POST", "/chapters", { novelId, title, content }))
      }
      const snapshot = async () => (await api("GET", "/chapters?novelId=" + novelId)).items.map(c => [c.id, c.title, c.content])
      const original = await snapshot()
      const message = prompt + " 已保存目录：" + chapters.map(c => c.title + "=" + c.id).join("，")
      const run = await agent({ novelId, sessionId, message })
      assert.deepEqual(await snapshot(), original)
      const pending = run.changes.filter(c => c.state === "pending")
      if (!creative && !i && pending.length && pending.every(c => c.kind === "chapter" && chapters.some(ch => ch.id === c.targetId))) {
        await api("POST", "/ai/agent/" + run.id + "/apply", { novelId, selections: pending.map(({ id }) => ({ id })) })
      }
      const saved = await snapshot()
      assert.deepEqual(saved.map(c => c.slice(0, 2)), original.map(c => c.slice(0, 2)))
      logs.push({
        model, book, task: creative ? "continue" : i ? "review" : "edit", status: run.status, incomplete: run.incomplete, summary: run.summary,
        targets: pending.map(c => ({ kind: c.kind, title: c.title, new: !c.targetId })),
        calls: calls - start.calls, tokens: total - start.total, changes: pending.length,
        drafts: creative ? pending.filter(c => c.kind === "chapter" && !c.targetId).map(c => c.after) : undefined,
        trace: trace.slice(start.calls),
        tools: run.steps.map(s => [s.tool, s.status]), chapters: saved.map(c => c[2]),
      })
      await save()
      console.log(book, i, run.status, pending.length)
    }
  }
}

await evaluate()

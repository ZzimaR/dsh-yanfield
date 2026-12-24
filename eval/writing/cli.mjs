import { parseArgs } from "node:util"
import { connect } from "./provider.mjs"
import { prepare, label } from "./suite.mjs"
import { load, pathFor, root, run, save } from "./run.mjs"
import { mkdir } from "node:fs/promises"

const { values, positionals: [action, ...ids] } = parseArgs({ allowPositionals: true, options: {
  live: { type: "boolean" }, model: { type: "string" }, endpoint: { type: "string" },
  repeat: { type: "string", default: "1" },
} })
if (action === "freeze" && ids.length >= 2) {
  const suite = await prepare(ids.slice(1))
  await mkdir(root, { recursive: true })
  await save(pathFor(ids[0]) + ".json", suite)
  console.log(suite.cases.length, "cases frozen")
} else if (action === "run" && ids.length === 2 && values.live && values.model) {
  const suite = await load(pathFor(ids[0]) + ".json")
  const repeat = Number(values.repeat)
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10) throw Error("Repeat must be 1–10")
  label.parse(ids[1])
  console.log("Requests:", suite.cases.length * repeat, "Model:", values.model)
  const provider = await connect(values.model, values.endpoint)
  console.log("Endpoint:", provider.identity.endpoint)
  if (!await run(ids[1], suite, provider, repeat)) process.exitCode = 1
} else if (action === "agent-blind" && ids.length >= 3) {
  const { agentBlind } = await import("./blind.mjs")
  await agentBlind(ids[0], ids.slice(1))
} else if (action === "blind" && ids.length >= 2) {
  const { blind } = await import("./blind.mjs")
  await blind(ids[0], ids.slice(1))
} else if (action === "reveal" && ids.length === 1) {
  const { reveal } = await import("./blind.mjs")
  console.table(await reveal(ids[0]))
} else if (action === "report" && ids.length) {
  const { report } = await import("./report.mjs")
  await report(ids)
} else {
  throw Error("Use freeze <suite> <cases.json...>, run <suite> <id> --live --model <model>, or report <id...>")
}

import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    contents: 'export * from "./src/yanfield/lib/ai/prose-craft"',
  },
  platform: "browser", format: "esm", bundle: true, write: false,
})
const { deaiBoundaryChanged: changed, analyzeProseCraft } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"))

for (const [before, after] of [
  ["我没碰那把伞。", "我碰了那把伞。"],
  ["他把伞递给我。", "他没把伞递给我。"],
  ["她把伞递给我。", "我把伞递给她。"],
  ["我把袋子交给他。", "我把袋子交给她。"],
  ["左手拎着包。", "右手拎着包。"],
  ["我说：“先走。”", "她说：“先走。”"],
  ["“等一下。”小夏说。", "“等一下。”小林说。"],
  ["“你来。”我说。", "“你走。”我说。"],
  ["等了十二年。", ""],
  ["他不是不想回家，而是怕被认出来。", "他想回家，但怕被认出来。"],
  ["开船的日子推迟了三个月。", "推迟了三个月。"],
  ["那封信迟到了十年。", "迟到了十年。"],
  ["她住了十二年。", "她住过。十二年。"],
  ["我发现她要的只是旧书。", "我要的只是旧书。"],
  ["I knew he wanted the job.", "I wanted the job."],
  ["他抽出八张票。", "他抽出两张票。"],
  ["Seven weeks went by.", "Weeks went by."],
  ["从 15 到 42。", "从 42 到 15。"],
  ["She didn't take the envelope.", "She took the envelope."],
  ["She handed it to me.", "I handed it to her."],
  ["“Stop,” David said.", "“Stop,” Carla said."],
  ["He lifted his right hand.", "He lifted his left hand."],
]) assert.ok(changed(before, after), before)

for (const [before, after] of [
  ["那一刻我才明白，她等了八年。", "她等了八年。"],
  ["那辆车竟然晚了三分钟。", "车晚了三分钟。"],
  ["她不由自主地握住把手。", "她握住把手。"],
  ["她把信缓缓地递给我。", "她把信递给我。"],
  ["他没把笔递给我。", "他没有把笔递给我。"],
  ["她轻声说：“天亮了。”", "她说：“天亮了。”"],
  ["这句话说明了她的心意。", ""],
  ["也许这就是成长的代价。", ""],
  ["He couldn't help but reach out.", "He reached out."],
  ["She quietly said, “Wait.”", "She said, “Wait.”"],
  ["“No,” she said quietly.", "“No,” she said."],
  ["He never took it.", "He did not take it."],
]) assert.equal(changed(before, after), false, before)

for (const line of ["他不是不想回家，而是怕被认出来。", "这一刻她才明白了一切。", "这句话道出了她的心意。", "That small gesture spoke volumes."]) {
  assert.ok(analyzeProseCraft(line).signals.some(s => s.kind === "thematic-wrapup"))
  assert.deepEqual(analyzeProseCraft("“" + line + "”").signals, [])
}
console.log("[dsh-yanfield] de-AI edit boundaries OK")

import { z } from "zod"
import { ApiError, handle, ok } from "@/lib/api-utils"
import { readBody } from "@/app/api/_lib/http"
import { tx } from "@/lib/db"
import * as repo from "@/lib/repo"
import { getRun, saveRun } from "@/lib/ai/agent/store"

const decision = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("dismiss"), novelId: z.string().min(1), runId: z.string().min(1) }),
  z.strictObject({
    action: z.literal("save"), novelId: z.string().min(1), runId: z.string().min(1),
    scope: z.enum(["book", "global"]), text: z.string().trim().min(1).max(3000),
  }),
])

export const POST = handle(async request => {
  const parsed = decision.safeParse(await readBody(request))
  if (!parsed.success) throw new ApiError("任务参数无效", 400)
  const input = parsed.data
  return ok(tx(() => {
    const run = getRun(input.runId)
    if (run.novelId !== input.novelId) throw new ApiError("任务不属于该作品", 400)
    if (!run.preferenceSuggestion || run.status === "running" ||
        (run.messageId && !repo.getMessage(run.messageId)?.actions.some(action => action.type === "agent-run" && action.id === run.id))) {
      throw new ApiError("偏好建议已处理或失效", 409)
    }
    if (input.action === "save") {
      const novel = repo.getNovel(input.novelId)
      if (!novel) throw new ApiError("作品不存在", 404)
      const previous = (input.scope === "book" ? novel.bookMemory : repo.getSettings().globalMemory) ?? ""
      const text = input.text
      if (!("\n" + previous.trim() + "\n").includes("\n" + text + "\n")) {
        const next = [previous.trimEnd(), text].filter(Boolean).join("\n")
        if (next.length > 3000) throw new ApiError("记忆最多 3000 个字符", 400)
        if (input.scope === "book") repo.updateNovel(novel.id, { bookMemory: next })
        else repo.saveSettings({ globalMemory: next })
      }
    }
    delete run.preferenceSuggestion
    saveRun(run)
    return run
  }))
})

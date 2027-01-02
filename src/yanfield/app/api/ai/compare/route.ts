import { bad, handle, ok, readJson } from "@/lib/api-utils"
import { applyProsePatches } from "@/lib/ai/agent/prose-edit"
import { syncHarnessProviders } from "@/lib/ai/model-sync"
import { compareWriters, locatePassage, prepareWriters, validatedChanges, writerRequest, writerReview } from "@/lib/ai/writer-compare"
import { saveReviewedProse } from "@/lib/db/chapter-versions"
import { linkedSignal, sseResponse } from "../sse"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const POST = handle(async request => {
  const result = writerRequest.safeParse(await readJson(request))
  if (!result.success) return bad("盲选参数无效，请重新选择正文和模型。")
  const prepared = prepareWriters(result.data, await syncHarnessProviders())
  return sseResponse(signal => compareWriters(result.data, prepared, linkedSignal(request, signal)))
})

export const PATCH = handle(async request => {
  const result = writerReview.safeParse(await readJson(request))
  if (!result.success) return bad("盲选参数无效，请重新选择正文和模型。")
  const { chapter, edit } = locatePassage(result.data)
  const changes = validatedChanges(edit.fragments, result.data.replacements)
  const content = applyProsePatches(chapter.content, edit.patches(changes))
  return ok(saveReviewedProse(chapter.id, result.data.expectedUpdatedAt, content))
})

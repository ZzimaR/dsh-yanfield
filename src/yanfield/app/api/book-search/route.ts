import { z } from "zod"
import { handle, ok, bad, notFound } from "@/lib/api-utils"
import { getNovel } from "@/lib/repo"
import { searchBook } from "@/lib/db/book-search"
import { searchKinds } from "@/lib/editor/passage"

const params = z.object({
  novelId: z.string().min(1), q: z.string().trim().min(1).max(160),
  kind: z.enum(searchKinds).optional(),
  from: z.coerce.number().int().positive().optional(), to: z.coerce.number().int().positive().optional(),
  offset: z.coerce.number().int().nonnegative().default(0),
})

export const GET = handle(async request => {
  const result = params.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!result.success) return bad("搜索条件无效")
  const { novelId, q, ...filter } = result.data
  if (!getNovel(novelId)) return notFound("作品不存在")
  return ok(searchBook(novelId, q, filter))
})

import { z } from "zod"
import { MAX_CHAPTER_WORDS } from "./types"
import { patchSchemas } from "./schema"

export const cardKinds = ["character", "world", "location", "foreshadow"] as const
export const outlineKinds = ["blueprint", "outline", "volume-outline"] as const
const id = z.string().min(1)
const evidence = z.array(z.strictObject({
  field: id,
  sourceId: id.describe("Chapter or prose candidate ID from read. For newly staged prose, use its changeId."),
  quote: z.string().trim().min(2).max(800).describe("Verbatim plain-text excerpt supporting this field."),
})).min(1).max(30).optional()
function patch<K extends typeof cardKinds[number]>(kind: K) {
  return z.strictObject({
    kind: z.literal(kind),
    id: id.optional().describe("ID returned by read. Omit only to create a new card."),
    fields: patchSchemas[kind],
    evidence,
  })
}
export const itemSchema = z.discriminatedUnion("kind", [
  patch("character"), patch("world"), patch("location"), patch("foreshadow"),
  z.strictObject({ kind: z.literal("outline"), id: id.describe("Book ID from search or current.novelId."), fields: patchSchemas.outline }),
  z.strictObject({ kind: z.literal("volume-outline"), id: id.describe("Volume ID from search."), fields: patchSchemas["volume-outline"] }),
  z.strictObject({
    kind: z.literal("blueprint"), id: id.describe("Chapter ID from search or current.chapterId."), fields: patchSchemas.blueprint,
    sourceChapterId: id.optional().describe("When deriving a blueprint from a chapter, pass the chapter ID after reading its entire text."),
  }),
])
export const clockSchema = z.strictObject({
  minutes: z.number().int().min(-525600).max(525600).describe("Signed offset in minutes."),
  times: z.array(z.string().trim().min(1).max(24)).min(1).max(32),
})
export const quotesSchema = z.strictObject({
  quotes: z.array(z.string().trim().min(1).max(360)).min(1).max(12),
})
export const searchSchema = z.strictObject({
  kind: z.enum(["chapter", ...cardKinds]).optional().describe("Optional directory filter."),
  query: z.string().optional().describe("Literal search term."),
  scope: z.enum(["current", "book"]).optional().describe("Prose only. Search through the current chapter by default, or book for all saved chapters."),
  match: z.enum(["title", "title-or-summary", "chapters", "content", "author-history"]).default("title").describe("Use chapters for an occurrence list (one row per matching chapter with count and sample), content for individual excerpts, author-history for recent author messages."),
  offset: z.number().int().min(0).max(100000).default(0),
  limit: z.number().int().min(1).max(60).default(30),
})
export const readSchema = z.strictObject({
  kind: z.enum(["chapter", ...outlineKinds, ...cardKinds, "archive"]),
  id: id.describe("Use the book ID for outline, volume ID for volume-outline, and chapter ID for blueprint or archive. An explicit archive reference can also supply its archive ID."),
  field: z.string().min(1).optional().describe("Use for a named field if a large card or archive returns a field directory."),
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(16000).default(12000).describe("Use a small limit for a short quote. Use nextOffset to continue only when more text is needed."),
})
export const writeSchema = z.strictObject({ items: z.array(z.unknown()).min(1).max(20) })
const proseTarget = {
  instruction: z.string().min(1).describe("Brief for this chapter only: starting situation, intended change and stopping point. In patch mode, summarize the exact edits."),
  organizeNotes: z.boolean().optional().describe("Extract notes from the new prose when the author requests it or when syncAfterWriting permits it and the draft warrants it. Omit if the author excludes organization."),
  reviseDependentNotes: z.boolean().optional().describe("Carry forward dependent candidates only when explicitly requested."),
}
const words = z.number().int().min(1).max(MAX_CHAPTER_WORDS).optional()
  .describe("Approximate length for this chapter or addition. Use minimumWords and maximumWords for explicit bounds.")
const outputLanguage = z.string().trim().min(1).max(40).optional().describe("Language of the author’s instruction, or the language they explicitly request.")
const minimumWords = words.describe("Only a minimum number the author explicitly required. Use words for the approximate target.")
const maximumWords = words.describe("Only an explicit maximum required by the author.")
const inlineEdits = z.array(z.strictObject({
  original: z.string().min(1).max(4000).describe("Unique verbatim excerpt. With placement, supply the entire unambiguous top-level paragraph."),
  replacement: z.string().max(4000).describe("Plain text. With placement, insert standalone paragraphs separated by line breaks."),
  placement: z.enum(["before", "after"]).optional().describe("Insert paragraphs next to the original paragraph."),
})).min(1).max(30)
export const selectionSchema = z.strictObject({ ...proseTarget, mode: z.literal("selection"), id, words, outputLanguage })
export const proseSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    ...proseTarget, mode: z.literal("patch"), id, outputLanguage,
    edits: inlineEdits,
  }),
  selectionSchema,
  z.strictObject({ ...proseTarget, mode: z.literal("append"), id, words, minimumWords, maximumWords, outputLanguage }),
  z.strictObject({
    ...proseTarget, mode: z.literal("rewrite"), words, minimumWords, maximumWords, outputLanguage,
    id: id.optional().describe("Chapter or explicitly referenced draft ID. Omit only for a new chapter."),
    title: z.string().trim().min(1).max(200).optional(),
    volumeId: id.nullable().optional().describe("Target volume ID. Required for end placement if the book has volumes."),
    insert: z.strictObject({ placement: z.enum(["end", "before", "after"]), anchorId: id.optional() }).optional()
      .describe("Required for new chapters. Use end for the next chapter, before/after with anchorId to insert."),
  }),
])
export const deleteSchema = z.strictObject({ kind: z.enum(cardKinds), id })
export const splitChapterSchema = z.strictObject({
  id,
  anchor: z.string().trim().min(1).max(300).describe("Verbatim start of the first top-level paragraph or block to move to the next chapter."),
  block: z.number().int().min(2).optional().describe("One-based top-level block number. Supply only to disambiguate a repeated paragraph start."),
  destination: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("new"), title: z.string().trim().min(1).max(200) }),
    z.strictObject({ kind: z.literal("existing"), id }),
  ]).describe("Create a chapter or reuse an already saved chapter whose text contains the entire moved tail in order."),
})
const chapterTitle = z.string().trim().min(1).max(200)
export const moveChapterSchema = z.strictObject({
  id, anchorId: id, placement: z.enum(["before", "after"]), title: chapterTitle.optional(),
})
export const renameChapterSchema = z.strictObject({ id, title: chapterTitle })
export const deleteChapterSchema = z.strictObject({ id })
const blockAnchor = z.string().trim().min(1).max(300).describe("Verbatim start of one unique top-level block.")
export const mergeChaptersSchema = z.strictObject({
  id: id.describe("ID of the earlier chapter, whose identity is kept."),
  secondId: id.describe("ID of the immediately following chapter in the same volume."),
  title: chapterTitle.optional(),
})
export const moveChapterBlocksSchema = z.strictObject({
  id: id.describe("Source chapter ID."),
  secondId: id.describe("Destination chapter ID."),
  range: z.union([
    z.strictObject({ from: blockAnchor, through: blockAnchor.optional() }),
    z.strictObject({ edge: z.enum(["start", "end"]), count: z.number().int().min(1) }),
  ]).describe("One inclusive continuous range of top-level blocks. Omit through to move just the from block."),
  insert: z.union([
    z.strictObject({ edge: z.enum(["start", "end"]) }),
    z.strictObject({ anchor: blockAnchor, placement: z.enum(["before", "after"]) }),
  ]),
})
export const organizeChaptersSchema = z.strictObject({
  changes: z.array(z.strictObject({
    id,
    title: chapterTitle.optional(),
    summary: z.string().trim().max(2000).optional(),
    transition: z.strictObject({ edge: z.enum(["start", "end"]), text: z.string().trim().min(1).max(1000) })
      .optional().describe("Insert a short plain-text transition at the beginning or end of the final chapter text."),
    inlineEdits: inlineEdits.optional().describe("Exact edits in the retained chapter text."),
    duplicateTailIn: id.optional().describe("Existing chapter already containing the source's duplicated ending. The server verifies and trims the exact duplicated suffix; no copied prose or anchor needed."),
  })).max(30).default([]),
  moves: z.array(z.strictObject({ id, anchorId: id, placement: z.enum(["before", "after"]) })).max(30).default([]),
})

const definitions = {
  search: ["lookup", "查找相关资料", searchSchema, "Find chapters and cards by title, alias or summary. Search all visible categories by default. Content hits include at for read.offset. Empty search returns the book overview."],
  calculate_time: ["helper", "计算时间", clockSchema, "Shift multiple clock times together, keeping intervals. Pass HH:mm or Chinese expressions including quarter hours and a signed minute offset."],
  verify_quotes: ["helper", "查证引文", quotesSchema, "Locate verbatim quotes in chapter pages read during this task. Returns chapter IDs per quote, not proof of an interpretation."],
  read: ["lookup", "读取材料", readSchema, "Read a specific chapter, outline, card or archive. Reuse chapterRead when present; continue only from its nextOffset if truncated. For a saved story archive, use kind=archive, not blueprint (chapter plan). Follow nextOffset for long text. A field directory or one returned field does not cover the full source."],
  write: ["write", "准备资料改动", writeSchema.extend({ items: z.array(itemSchema).min(1).max(20) }), "Stage one or many cards or outlines. Modify only requested fields. Read existing targets first. For foreshadowing use plantedChapterId and payoffChapterId for chapter links, not notes. For quoted facts and shared traits supply evidence:[{field,sourceId,quote}] per factual field. Use exact text from read, chapterRead or a read candidate (sourceId=changeId). Put occupations in identity and narrative roles in role."],
  edit_prose: ["write", "写作与修订", proseSchema, "Stage prose for review. Patch replaces a unique excerpt, preserving paragraph boundaries. For a duplicated chapter ending, use organize_chapters with duplicateTailIn; for a transition paragraph, use organize_chapters with transition. Append extends the SAME chapter, e.g. {\"mode\":\"append\",\"id\":\"<read chapter ID>\",\"instruction\":\"Continue the encounter\"}. Only patch accepts edits. For a new or next chapter use rewrite with title and insert, without id."],
  split_chapter: ["write", "准备拆章", splitChapterSchema, "Split at a unique paragraph opening. Reuse an existing second half for a partial split."],
  move_chapter: ["write", "准备移动章节", moveChapterSchema, "Move a chapter before or after another. Read both first."],
  rename_chapter: ["write", "准备重命名章节", renameChapterSchema, "Stage changing a saved chapter title. Read the chapter first. A rename does not move it."],
  delete_chapter: ["write", "准备删除章节", deleteChapterSchema, "Stage deletion only for an explicit request to delete the whole chapter. Read it first."],
  merge_chapters: ["write", "准备合并章节", mergeChaptersSchema, "Merge adjacent chapters in one volume in order, keeping the first ID and formatting."],
  move_chapter_blocks: ["write", "准备跨章移动段落", moveChapterBlocksSchema, "Move consecutive paragraphs between chapters, preserving both chapters."],
  organize_chapters: ["write", "准备批量整理章节", organizeChaptersSchema, "Stage related changes in one volume. Use duplicateTailIn to trim a duplicated ending or transition for a bridge. Read all pages for a summary. Later calls update the same proposal."],
  delete: ["write", "准备删除资料", deleteSchema, "Stage deletion of one entire saved card, only when explicitly requested. Read the card first."],
} as const satisfies Record<string, readonly ["lookup" | "helper" | "write", string, z.ZodType, string]>

export type ToolName = keyof typeof definitions
export function toolInfo(name: string) {
  if (!Object.hasOwn(definitions, name)) return
  const [role, label] = definitions[name as ToolName]
  return { role, label }
}

export function describeTool(name: ToolName, schema: z.ZodType = definitions[name][2]) {
  const [, , , description] = definitions[name]
  const { $schema, ...parameters } = z.toJSONSchema(schema, { target: "draft-7", io: "input" })
  if (name !== "edit_prose") return { name, description, parameters }

  // Some OpenAI-compatible servers require top-level object properties even for a discriminated union.
  if (!parameters.oneOf) return { name, description: "Revise only the selected prose in the current chapter.", parameters }
  const modes = parameters.oneOf
  const allowed = modes.flatMap(mode => {
    const field = mode.properties?.mode
    return typeof field === "object" ? [field.const] : []
  })
  const guidance = !allowed.includes("patch")
    ? "Stage prose for review. To continue the current chapter use append with id and instruction. For a new chapter use rewrite with title and insert, without id. Do not send edits."
    : !allowed.includes("append")
      ? "Revise existing prose only. Supply id and instruction. Use patch with edits for unique verbatim excerpts, selection for selected prose, rewrite for a whole chapter. Do not send insert."
      : description
  const required = modes[0]?.required?.filter(field => modes.every(mode => mode.required?.includes(field)))
  return {
    name,
    description: guidance,
    parameters: {
      ...parameters,
      type: "object",
      properties: {
        ...Object.assign({}, ...modes.map(mode => mode.properties)),
        mode: { type: "string", enum: allowed },
      },
      required,
    },
  }
}

export const agentTools = (Object.keys(definitions) as ToolName[]).map(name => describeTool(name))

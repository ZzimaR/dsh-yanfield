import { reviewChapterOrder } from "@/lib/editor/chapter-label"
import { occurrences, passage, type Passage } from "@/lib/editor/passage"
import * as repo from "@/lib/repo"
import { estimateTokens, stripHtml } from "@/lib/ui/cn"
import { ApiError } from "@/lib/api-error"
import { flattenChapters, isAiVisibleAtChapter } from "@/lib/ai/context"
import { directoryNumberQuery } from "./chapter-insertion"
import { candidateContext } from "./context"
import { chapterReadPage, TOOL_RECEIPT_LIMIT } from "./read-page"
import { indexProse } from "./prose-edit"
import { patchSchemas } from "./schema"
import { visibleEntity } from "./store"
import { ENTITY_LABEL, isChapterOperation, type ChapterInsertion, type AgentRequest, type AgentRun, type EntityKind, type Fields } from "./types"
import type { ContextConfig, Novel } from "@/lib/types"
import type { z } from "zod"
import { cardKinds, type readSchema, type searchSchema } from "./tools"

export function openWorkspace(novel: Novel, request: AgentRequest, config: ContextConfig, run: AgentRun, prior?: AgentRun) {
  const chapters = flattenChapters(novel.id, false)
  const volumes = repo.listVolumes(novel.id)
  const volumeNumbers = new Map(volumes.map((volume, index) => [volume.id, index + 1]))
  const volumeChapterCounts = new Map<string, number>()
  const directory = chapters.map(({ chapter, index }) => {
    const { id, title, volumeId } = chapter
    const chapterInVolume = volumeId ? (volumeChapterCounts.get(volumeId) ?? 0) + 1 : null
    if (volumeId && chapterInVolume !== null) volumeChapterCounts.set(volumeId, chapterInVolume)
    return { id, title, volumeId, chapterNumber: index, chapterInVolume, volumeNumber: volumeId ? volumeNumbers.get(volumeId) ?? null : null }
  })
  const chapterPositions = new Map(directory.map(entry => [entry.id, entry]))
  const chapterIndex = chapters.find(entry => entry.chapter.id === run.chapterId)?.index ?? null
  const observed = new Map<string, Fields | null>()
  const materials = new Map<string, unknown>()
  const chapterPages = new Map<string, number>()
  const readBodies = new Map<string, { content: string; title: string; updatedAt?: string; ranges: [number, number][] }>()
  const visibleKinds: Partial<Record<EntityKind, boolean>> = {
    character: config.includeCharacters, world: config.includeWorld, location: config.includeWorld,
    foreshadow: config.includeForeshadows, outline: config.includeNovelOutline,
    "volume-outline": config.includeVolumeOutline, blueprint: config.includeChapterBlueprint,
  }
  const mentioned = (kind: string, id: string) => request.mentions?.some(mention => mention.type === kind && mention.id === id) ?? false
  function permitted(kind: EntityKind, id?: string) {
    if (config.outlineOnly && kind !== "chapter" && kind !== "outline" && kind !== "volume-outline" && kind !== "blueprint") {
      throw new Error("仅章纲模式下无法读取或修改此类资料");
    }
    if (visibleKinds[kind] === false && !(id && mentioned(kind, id))) {
      throw new Error("该类资料已在上下文设置中关闭，请开启或明确引用后再读")
    }
  }
  function candidate(kind: EntityKind, id: string) {
    return run.changes.find(change => change.id === id && change.kind === kind && change.state === "pending" && !isChapterOperation(change))
      ?? prior?.changes.find(change => change.id === id && change.kind === kind && (change.state === "pending" ||
        (request.retryRunId && change.supersededBy === request.retryRunId)) && !isChapterOperation(change))
  }
  function pendingProse(id: string) {
    return run.changes.find(change => change.kind === "chapter" && change.targetId === id &&
      change.state === "pending" && !isChapterOperation(change) && !change.op && typeof change.after.content === "string")
  }
  // Project the same reading order the author will see after accepting the
  // drafts. A new chapter has no database ID until then.
  function writingPosition(id: string | null, volumeId: string | null, insertion?: ChapterInsertion) {
    const drafts = run.changes.filter(c => c.kind === "chapter" && !c.targetId && c.state === "pending"
      && !isChapterOperation(c) && typeof c.after.content === "string")
    if (!id) {
      drafts.push({
        id: "", kind: "chapter", targetId: null, title: "", state: "pending",
        before: null, after: { volumeId }, chapterInsertion: insertion,
      })
    }
    const groups = new Map<string | null, string[]>(volumes.map(v => [v.id, []]))
    groups.set(null, [])
    for (const { chapter } of chapters) groups.get(chapter.volumeId)?.push(chapter.id)
    for (const draft of drafts) {
      if (!draft.chapterInsertion) groups.get(typeof draft.after.volumeId === "string" ? draft.after.volumeId : null)?.push(draft.id)
    }
    const order = reviewChapterOrder([...groups.values()].flat(), drafts)
    const index = order.indexOf(id ?? "")
    const preceding = order[index - 1]
    const previous = preceding ? pendingProse(preceding) ?? drafts.find(c => c.id === preceding) : undefined
    const precedingSaved = order.slice(0, Math.max(0, index)).filter(id => chapterPositions.has(id)).length
    return { index, previous, precedingSaved, later: index < 0 ? [] : order.slice(index + 1) }
  }

  // Context only. This never counts as a page read or verified quotation.
  function background(end = (chapterIndex ?? 1) - 1) {
    if (config.outlineOnly) return []
    end = Math.min(end, chapterIndex ?? end)
    const count = Math.min(end, config.includeChapterSummaries)
    const result: { chapter: number; summary?: string; excerpt?: string }[] = []
    let remaining = 2400
    for (let i = end - 1; i >= end - count && remaining > 0; i--) {
      const { chapter, index } = chapters[i]
      if (materials.has("chapter:" + chapter.id) || chapterDraft(chapter.id)) continue
      const limit = Math.min(remaining, 480)
      const summary = config.chapterSummaryMode === "summary" && chapter.summary?.trim()
      const text = summary ? summary.slice(0, limit) : stripHtml(repo.getChapter(chapter.id)?.content ?? "").slice(-limit)
      if (!text) continue
      result.unshift(summary ? { chapter: index, summary: text } : { chapter: index, excerpt: text })
      remaining -= text.length
    }
    return result
  }

  function chapterDraft(id: string): Fields | undefined {
    const batchEntry = run.changes.find(change => change.state === "pending" &&
      change.chapterBatch?.entries.some(entry => entry.before.id === id))
      ?.chapterBatch?.entries.find(entry => entry.before.id === id)
    const prose = pendingProse(id)
    return batchEntry ? { ...batchEntry.after, pendingBatch: true } : prose ? { ...prose.after, pendingProse: true } : undefined
  }
  function reviewedChapterBody(id: string) {
    const current = String(chapterDraft(id)?.content ?? observed.get(`chapter:${id}`)?.content ?? "")
    const read = readBodies.get(id)
    return read?.content === current && (chapterPages.get(id) ?? -1) >= current.length ? current : undefined
  }
  // Reserve space before marking anything observed. Hidden or oversized rows
  // must not confer a read-before-write grant or enter the reference list.
  function primeMaterial(kind: Exclude<EntityKind, "chapter">, id: string, budget: number) {
    if (candidate(kind, id) || request.snapshot || visibleKinds[kind] === false || budget < 1) return
    let note: Fields | undefined
    try {
      read(kind, id, true, row => {
        if (!row && cardKinds.some(card => card === kind)) return false
        const item = row ? { ...row, id, materialKind: kind, source: "saved" }
          : { kind, id, missing: true, canWrite: true }
        const encoded = JSON.stringify(item)
        if (encoded.length > TOOL_RECEIPT_LIMIT || estimateTokens(encoded) + 4 > budget) return false
        note = item
        return true
      })
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
    }
    return note
  }
  function read(kind: EntityKind, id: string, collectMaterial = true, accept?: (row: Fields | null) => boolean): Fields | null {
    permitted(kind, id)
    const draft = candidate(kind, id)
    if (draft) {
      const row = { ...candidateContext(draft), id, targetId: draft.targetId, pendingDelete: Boolean(draft.op), source: "pending" }
      observed.set(`${kind}:${id}`, row)
      return row
    }
    if (kind === "blueprint" && run.changes.some(change =>
      change.id === id && change.kind === "chapter" && !change.targetId && change.state === "pending")) {
      observed.set(`blueprint:${id}`, null)
      return null
    }
    const explicit = mentioned(kind, id)
    const saved = visibleEntity(kind, id, novel.id, chapterIndex, explicit)
    if (accept && !accept(saved)) return null
    observed.set(`${kind}:${id}`, saved)
    if (!saved) return null
    const snapshot = request.snapshot
    const pending = kind === "chapter" ? chapterDraft(id) : undefined
    const row = pending ? { ...saved, ...pending, source: "pending" }
      : snapshot?.id === id && snapshot.kind === kind
      ? { ...saved, ...Object.fromEntries(Object.entries(snapshot.fields).filter(([key]) => Object.hasOwn(patchSchemas[kind].shape, key))), source: "workspace-draft" }
      : saved
    if (!run.references.some(reference => reference.kind === kind && reference.id === id)) {
      run.references.push({ kind, id, title: String(row.title || row.name || ENTITY_LABEL[kind]) })
    }
    if (collectMaterial) materials.set(`${kind}:${id}`, row)
    return row
  }

  function cards(kind: "character" | "world" | "location" | "foreshadow") {
    const rows = kind === "character" ? repo.listCharacters(novel.id) : kind === "location" ? repo.listLocations(novel.id)
      : kind === "world" ? repo.listWorld(novel.id) : repo.listForeshadows(novel.id)
    return rows.filter(row => (visibleKinds[kind] || mentioned(kind, row.id)) &&
      (!("aiVisible" in row) || isAiVisibleAtChapter(row, chapterIndex, mentioned(kind, row.id))))
  }

  function searchText({ match, query, offset, limit }: z.infer<typeof searchSchema>, throughChapter: number) {
    if (config.outlineOnly) throw new Error("仅章纲模式下无法读取或修改此类资料")
    const term = query?.trim() ?? ""
    if (!term || term.length > 120) throw new Error("请输入 1 到 120 个字符的检索词")
    const history = match === "author-history"
    if (!history && request.selection) throw new Error("请取消选区后再检索正文")
    function* sources() {
      if (history) {
        // Anchor retries to the original reply so later turns cannot influence them.
        if (!request.sessionId || !run.messageId) return
        const page = repo.listMessagesPage(request.sessionId, run.messageId, 50)
        if (!page) throw new Error("会话不存在")
        const authors = page.items.filter(m => m.role === "user" && m.status === "complete")
        if (authors.at(-1)?.content === request.message) authors.pop()
        for (const { id, content } of authors.reverse()) yield { id, content, offsets: undefined }
        return
      }
      // Batch reads while preserving manuscript order across volumes.
      const end = throughChapter
      for (let i = 0; i < end; i += 32) {
        const batch = directory.slice(i, Math.min(end, i + 32))
        const rows = new Map(repo.getChaptersByIds(batch.map(c => c.id)).map(c => [c.id, c]))
        for (const { id } of batch) {
          const row = rows.get(id)
          if (row?.novelId !== novel.id || !stripHtml(row.content).includes(term)) continue
          // Only build the HTML offset map for chapters containing the search term.
          const { text, offsets } = indexProse(row.content)
          yield { id, content: text, offsets }
        }
      }
    }
    if (match === "chapters") {
      const hits = []
      const pageSize = Math.min(limit, 20)
      let total = 0
      let occurrencesFound = 0
      for (const { id, content, offsets } of sources()) {
        let count = 0
        for (const _ of occurrences(content, term)) count++
        if (!count) continue
        occurrencesFound += count
        if (total++ < offset || hits.length >= pageSize) continue
        const at = content.indexOf(term)
        const chapter = chapterPositions.get(id)!
        hits.push({ id, chapterNumber: chapter.chapterNumber, title: chapter.title.slice(0, 48),
          count, at: offsets?.[at].from ?? at, snippet: content.slice(Math.max(0, at - 32), at + term.length + 32) })
      }
      // Keep counts literal. Shared aliases can refer to unrelated people.
      const otherNames = new Set<string>()
      for (const card of cards("character")) {
        if (!("aliases" in card) || !("name" in card)) continue
        const names = [card.name, ...card.aliases]
        if (names.includes(term)) for (const name of names) {
          if (name !== term && name.length <= 120) otherNames.add(name)
        }
      }
      return { hits, total, occurrencesFound, literal: term, relatedNames: [...otherNames].slice(0, 10),
        nextOffset: offset + hits.length < total ? offset + hits.length : null }
    }
    const hits = []
    let skipped = 0
    for (const { id, content, offsets } of sources()) {
      for (let at = content.indexOf(term); at >= 0; at = content.indexOf(term, at + term.length)) {
        if (skipped++ < offset) continue
        if (hits.length >= Math.min(limit, 8)) return { hits, nextOffset: offset + hits.length }
        hits.push({ id, chapterNumber: chapterPositions.get(id)?.chapterNumber, at: offsets?.[at].from ?? at, snippet: content.slice(Math.max(0, at - 60), at + term.length + 60) })
      }
    }
    return { hits, nextOffset: null }
  }

  // A quote must be wholly inside a page the assistant actually read.
  // Pending text can inform the assistant, but never links to saved prose.
  const checked = new Map<string, string>()
  function readContains(id: string, quote: string) {
    const page = readBodies.get(id)
    return page?.ranges.some(([start, end]) => stripHtml(page.content.slice(start, end)).includes(quote))
  }

  function chapterNumber(id: string) {
    return chapterPositions.get(id)?.chapterNumber ?? 0
  }

  // Keep the source order and the surrounding action, even if the planner
  // read the ending first. An isolated quote may precede a later transfer.
  function sceneExcerpts(ids: string[], anchors: string[], includeRecent = false) {
    const result: { chapter: number; offset: number; text: string }[] = []
    const remaining = new Set(anchors)
    if (!remaining.size && !includeRecent) return result
    // Prefer the last occurrence in story order, regardless of tool call order.
    for (const id of [...ids].sort((a, b) => chapterNumber(b) - chapterNumber(a))) {
      const page = readBodies.get(id)
      const chapter = chapterNumber(id)
      if (!page || !chapter || !chapterPages.has(id)) continue
      // A planner may omit an anchor. Include the last visible action from
      // nearby pages, never the unread remainder of a partially read chapter.
      const tail = page.ranges.at(-1)
      if (includeRecent && tail && result.length < 3) {
        const [start, end] = tail
        const text = stripHtml(page.content.slice(start, end)).slice(-480)
        if (text) {
          result.push({ chapter, offset: end, text })
          for (const quote of remaining) if (text.includes(quote)) remaining.delete(quote)
        }
      }
      if (!remaining.size && (!includeRecent || result.length >= 3)) break
      if (!remaining.size) continue
      for (const [start, end] of [...page.ranges].reverse()) {
        const content = stripHtml(page.content.slice(start, end))
        for (const quote of remaining) {
          const at = content.lastIndexOf(quote)
          if (at < 0) continue
          remaining.delete(quote)
          const from = Math.max(0, at - 60)
          result.push({ chapter, offset: start + at, text: content.slice(from, at + quote.length + 120) })
        }
      }
    }
    return result.sort((a, b) => a.chapter - b.chapter || a.offset - b.offset)
  }

  function verifyQuotes(quotes: string[]) {
    return quotes.map(quote => {
      const chapters = [...readBodies.keys()].filter(id => readContains(id, quote)).slice(0, 6)
      if (chapters.length && !checked.has(quote) && checked.size < 40) {
        checked.set(quote, "[Q" + (checked.size + 1) + "]")
      }
      return { quote, chapters, reference: chapters.length ? checked.get(quote) : undefined }
    })
  }

  // Only the explicit > [Qn] marker can insert a passage. Keep the block
  // prefix at line start, but render the same marker inline as plain prose.
  function resolveQuotes(reply: string) {
    if (!checked.size) return reply
    const originals = new Map([...checked].map(([quote, reference]) => [reference, quote]))
    return reply.replace(/(?:(^[ \t]*>)|>)[ \t]*(\[Q\d+\])/gm, (marker, prefix, reference) => {
      const quote = originals.get(reference)
      if (!quote) return marker
      return prefix ? prefix + " " + quote.replaceAll("\n", "\n> ") : quote
    })
  }

  function collectCitations(reply: string) {
    // A wrapped block is one passage. Matching each line separately could
    // attribute two unrelated passages to one quote and duplicate source links.
    const blocks = new Set<string>()
    for (const [block] of reply.matchAll(/^[ \t]*>[^\n]*(?:\n[ \t]*>[^\n]*)*/gm)) {
      const quote = block.replace(/^[ \t]*> ?/gm, "").trim()
      if (quote) blocks.add(quote)
      if (blocks.size >= 40) break
    }
    const quotes = new Set([...blocks].filter(quote => quote.length <= 360))
    for (const quote of checked.keys()) quotes.add(quote)
    if (!quotes.size) {
      for (const match of reply.matchAll(/[“「"]([^”」"\n]{4,360})[”」"]/g)) {
        quotes.add(match[1].trim())
        if (quotes.size >= 40) break
      }
    }
    const citations: Passage[] = []
    run.reading = []
    for (const [id, page] of readBodies) {
      if (!page.updatedAt) continue
      const { content, ranges, title, updatedAt } = page
      if (!ranges.some(([from, to]) => to > from)) continue
      run.reading.push({ chapterId: id, title, ranges, complete: ranges.length === 1 && ranges[0][0] === 0 && ranges[0][1] === content.length })
      if (!quotes.size || citations.length >= 24) continue
      const { text, offsets } = indexProse(content)
      for (const quote of quotes) {
        for (const hit of occurrences(text, quote)) {
          if (!ranges.some(([start, end]) => start <= offsets[hit.at].from && end >= offsets[hit.at + quote.length - 1].to)) continue
          citations.push(passage({ id, title, updatedAt }, text, quote, hit))
          break
        }
        if (citations.length >= 24) break
      }
    }
    const cited = citations.filter(source => blocks.has(source.quote))
    if (blocks.size && run.steps.some(step => step.tool === "verify_quotes")) {
      run.unverifiedQuotes = new Set(cited.map(source => source.quote)).size < blocks.size || undefined
    }
    if (citations.length) run.citations = cited.length && !run.unverifiedQuotes ? cited : citations
  }

  function search(args: z.infer<typeof searchSchema>) {
    const { kind, query, match, offset, limit } = args
    if (match === "chapters" || match === "content" || match === "author-history") {
      if (match !== "author-history" && kind && kind !== "chapter") throw new Error("正文检索请选择章节")
      const throughChapter = args.scope === "book" ? chapters.length : chapterIndex ?? chapters.length
      const result = searchText(args, throughChapter)
      if (match === "author-history") return { match, ...result }
      const scope = { throughChapter, totalChapters: chapters.length }
      if (!run.searchScope || throughChapter > run.searchScope.throughChapter) run.searchScope = scope
      return { match, ...scope, ...(throughChapter < chapters.length && { unsearchedFromChapter: throughChapter + 1 }), ...result }
    }
    if (!kind && !query?.trim()) {
      const current = chapters.find(entry => entry.chapter.id === run.chapterId)
      const next = current && chapters.find(entry => entry.index === current.index + 1)
      return {
        book: { id: novel.id, title: novel.title, ...(config.outlineOnly ? {} : { synopsis: novel.synopsis.slice(0, 500), pov: novel.pov }) },
        volumes: volumes.slice(offset, offset + limit).map(({ id, title }) => ({ id, title, volumeNumber: volumeNumbers.get(id) })),
        nextOffset: offset + limit < volumes.length ? offset + limit : null,
        chapterCount: chapters.length, currentChapter: current && chapterPositions.get(current.chapter.id),
        nextChapter: next && chapterPositions.get(next.chapter.id),
      }
    }
    if (config.outlineOnly && kind) permitted(kind)
    const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase()
    const term = normalize(query ?? "")
    const numberQuery = query && (!kind || kind === "chapter") ? directoryNumberQuery(query) : undefined
    const kinds = kind ? [kind] : config.outlineOnly ? ["chapter" as const] : ["chapter" as const, ...cardKinds]
    const rows = kinds.flatMap(kind => {
      const entries = kind === "chapter" ? chapters.map(({ chapter }) => chapter) : cards(kind)
      return entries.map(row => ({ kind, row }))
    })
    const archives = (!kind || kind === "chapter") && config.includeArchives && chapterIndex !== null
      ? new Map(repo.listArchives(novel.id).map(archive => [archive.chapterId, archive.status]))
      : undefined
    const matches = rows.flatMap(({ kind, row }) => {
      const title = "name" in row ? row.name : row.title
      const aliases = "aliases" in row ? row.aliases : []
      const summary = "identity" in row ? row.identity : "summary" in row ? row.summary : "description" in row ? row.description : undefined
      const titleMatch = [title, ...aliases].some(value => normalize(value).includes(term))
      const position = chapterPositions.get(row.id)
      if (kind === "chapter" && numberQuery) {
        if (numberQuery.volume !== undefined && numberQuery.volume !== position?.volumeNumber) return []
        if (numberQuery.chapter !== undefined &&
          !(numberQuery.scope !== "volume" && numberQuery.chapter === position?.chapterNumber) &&
          !(numberQuery.scope !== "book" && numberQuery.chapter === position?.chapterInVolume)) return []
      } else if (term && !titleMatch && !(!config.outlineOnly && match === "title-or-summary" && summary && normalize(summary).includes(term))) return []
      return [{
        kind, id: row.id, title, aliases: aliases.slice(0, 5),
        ...(term ? { matchedBy: kind === "chapter" && numberQuery ? "directory-number" : titleMatch ? "title-or-alias" : "summary" } : {}),
        ...("volumeId" in row ? { volumeId: row.volumeId, orderIndex: row.orderIndex, chapterNumber: position?.chapterNumber,
          volumeNumber: position?.volumeNumber, chapterInVolume: position?.chapterInVolume, words: row.wordCount } : {}),
        ...(!config.outlineOnly && summary !== undefined ? { summaryPreview: summary.slice(0, 150) } : {}),
      }]
    })
    const items = matches.slice(offset, offset + limit).map(row => {
      const chapter = row.kind === "chapter" && archives && chapterPositions.get(row.id)
      return chapter && chapterIndex !== null && chapter.chapterNumber < chapterIndex
        ? { ...row, archiveStatus: archives?.get(row.id) ?? "missing" }
        : row
    })
    const ambiguousNumber = numberQuery?.scope === "either" && numberQuery.chapter !== undefined && matches.filter(row => row.kind === "chapter").length > 1
    return { items, total: matches.length, match,
      ...(kind === "chapter" && !matches.length ? { chapterCount: chapters.length } : {}),
      ...(ambiguousNumber ? { ambiguousNumber: true } : {}),
      nextOffset: offset + limit < matches.length ? offset + limit : null }
  }

  function readPage({ kind, id, offset, limit, field }: z.infer<typeof readSchema>, tokenLimit?: number): Fields {
    let row: Fields | null
    if (kind === "archive") {
      if (config.outlineOnly) throw new ApiError("仅章纲模式下无法读取或修改此类资料", 400);
      const directChapter = chapters.find(entry => entry.chapter.id === id)
      const byArchiveId = directChapter ? undefined : repo.getArchive(id)
      const chapter = directChapter ?? chapters.find(entry => entry.chapter.id === byArchiveId?.chapterId)
      const archive = byArchiveId ?? (chapter && repo.getArchiveByChapter(chapter.chapter.id))
      const explicit = mentioned("archive", id) || Boolean(archive && mentioned("archive", archive.id))
      if (!config.includeArchives && !explicit) throw new ApiError("故事档案已在上下文设置中关闭", 400)
      if (!chapter) {
        if (!explicit || byArchiveId?.novelId !== novel.id || byArchiveId.chapterId !== null) {
          throw new ApiError("档案查询需要本作品的章节 ID，请从章节目录选择", 400)
        }
        row = { ...byArchiveId, title: byArchiveId.chapterTitle }
      } else {
        if ((chapterIndex === null || chapter.index >= chapterIndex) && !explicit) throw new ApiError("不能读取当前章节及之后的故事档案", 400)
        if (!archive) return { kind, id, chapterId: chapter.chapter.id, title: chapter.chapter.title, missing: true }
        row = { ...archive, title: chapter.chapter.title }
      }
      if (row.status === "stale" && !explicit) throw new ApiError("档案已过期，请重新提取或明确引用", 409)
      materials.set(`archive:${id}`, row)
    } else {
      row = read(kind, id, kind !== "chapter")
    }
    if (!row) return { kind, id, missing: true,
      ...(["blueprint", "outline", "volume-outline"].includes(kind) ? { canWrite: true } : {}) }
    if (config.outlineOnly && kind === "chapter") {
      return { id, title: row.title, volumeId: row.volumeId, empty: !stripHtml(String(row.content ?? "")), manuscriptOmitted: true };
    }
    if (field && !Object.hasOwn(row, field)) throw new Error("此资料没有指定字段")
    const source = row.source ?? "saved"
    const full = { ...row, id, source, materialKind: kind }
    if (!field && kind !== "chapter" && offset === 0 &&
      (typeof row.content !== "string" || row.content.length <= limit) &&
      JSON.stringify(full).length <= TOOL_RECEIPT_LIMIT) return full

    const key = field ?? (kind === "archive" ? "chapterSummary" : "content")
    if (!Object.hasOwn(row, key)) {
      return { id, title: row.title ?? row.name, source, materialKind: kind, fields: Object.keys(row).filter(key => key !== "source"), nextOffset: null }
    }
    const content = typeof row[key] === "string" ? row[key] : JSON.stringify(row[key])
    const { content: _content, ...metadata } = row
    const page = chapterReadPage({ id, title: row.title ?? row.name, wordCount: row.wordCount, source, materialKind: kind, chapterId: row.chapterId,
      ...(kind === "chapter" && !field ? metadata : { field: key, fields: Object.keys(row).filter(key => key !== "source") }), content }, offset, limit, kind === "chapter" ? tokenLimit : undefined)
    if (kind === "chapter" && (!field || field === "content")) {
      const previous = readBodies.get(id)
      const ranges = previous?.content === content && chapterPages.has(id) ? previous.ranges : []
      const start = Number(page.contentOffset)
      const ordered = [...ranges, [start, start + String(page.content).length] as [number, number]].sort((a, b) => a[0] - b[0])
      const joined: [number, number][] = []
      for (const [from, to] of ordered) {
        if (from === to) continue
        const last = joined.at(-1)
        if (last && from <= last[1]) last[1] = Math.max(last[1], to)
        else joined.push([from, to])
      }
      const readThrough = joined[0]?.[0] === 0 ? joined[0][1] : 0
      readBodies.set(id, { content, title: String(row.title ?? ""), ranges: joined,
        updatedAt: source === "saved" && typeof row.updatedAt === "string" ? row.updatedAt : undefined })
      chapterPages.set(id, readThrough)
      const key = `chapter:${id}`
      if (!candidate("chapter", id)) {
        materials.set(key, readThrough === content.length ? row : {
          ...metadata, id, source,
          excerpts: joined.map(([from, to]) => ({ from, to, content: content.slice(from, to) })),
        })
      }
      if (readThrough < content.length) { page.nextOffset = readThrough; page.truncated = true }
      else { page.nextOffset = null; page.truncated = false }
    }
    return page
  }

  function outlineTitle(kind: EntityKind, id: string) {
    if (kind === "blueprint") return chapters.find(({ chapter }) => chapter.id === id)?.chapter.title ?? candidate("chapter", id)?.title ?? ""
    if (kind === "volume-outline") return repo.getVolume(id)?.title ?? ""
    return kind === "outline" ? novel.title : ""
  }

  return { primeMaterial, enabled: (kind: EntityKind) => visibleKinds[kind] !== false, writingPosition, background, activeChapter: run.chapterId ? chapterPositions.get(run.chapterId) : undefined, pendingProse, readContains, chapterNumber, sceneExcerpts, verifyQuotes, resolveQuotes, collectCitations, outlineTitle, chapterIndex, chapters, candidate, observed, materials, chapterPages, reviewedChapterBody, permitted, mentioned, read, readPage, search, cards }
}

export type Workspace = ReturnType<typeof openWorkspace>

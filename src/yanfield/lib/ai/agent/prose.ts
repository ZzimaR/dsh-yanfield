import { deaiInstruction } from "@/lib/ai/deai"
import { z } from "zod"
import * as repo from "@/lib/repo"
import { extractJson, renderTemplate, resolvePreset } from "@/lib/ai/prompts"
import { analyzeProseCraft, compareEditAnchors, deaiBoundaryChanged, formatCraftGuidance, writtenAmounts } from "@/lib/ai/prose-craft"
import { countWords, stripHtml, uid } from "@/lib/ui/cn"
import type { AiStreamEvent, ContextConfig, Novel } from "@/lib/types"
import { reviewDraft } from "./draft-review"
import { storyMemory } from "./memory"
import { continuationLength, lengthGoal, checkDraft, rememberDraft, repeatedOpening } from "./quality"
import { readSavedChapter } from "./chapter-directory"
import { insertionTitle } from "./chapter-insertion"
import { candidateContext, writerMessages } from "./context"
import { messageTokens, type Complete } from "./complete"
import { applyProsePatches, editProse, prepareProseEdit, singleChapterText, writerPlainText } from "./prose-edit"
import { inlineProse, MAX_TEXT_LENGTH, proseHtml } from "./schema"
import { propose, validateLinks } from "./store"
import { streamThoughts } from "./thoughts"
import type { proseSchema } from "./tools"
import { MAX_CHAPTER_WORDS, MAX_TASK_CHAPTERS } from "./types"
import type { AgentChange, AgentRequest, AgentRun, ChapterInsertion, Fields } from "./types"
import type { Workspace } from "./workspace"

export function proseEditor(novel: Novel, request: AgentRequest, config: ContextConfig, run: AgentRun,
  workspace: Workspace, complete: Complete, budget: number, previous?: AgentRun, retire?: (ids: string[]) => void, signal?: AbortSignal, reviewEnabled = false) {
  const appendBases = new Map<string, string>()
  const material = workspace.materials
  const read = workspace.read
  let attempts = 0
  let reviewed = false
  const generatedChapters = new Set(run.changes.filter(c => c.check).map(c => c.targetId ?? c.id))

  return async function* edit(input: z.infer<typeof proseSchema>): AsyncGenerator<AiStreamEvent, Fields> {
    const { id, mode, instruction } = input
    if (config.outlineOnly && (input.organizeNotes || (mode !== "append" && !(mode === "rewrite" && !id)))) {
      throw new Error("仅章纲模式只支持起草新章或追加正文");
    }
    const proseSelection = config.includeSelection ? request.selection : undefined
    // Subsequent edits by saved ID and by candidate ID share the same draft and original conflict base.
    const draft = id ? workspace.candidate("chapter", id) ?? workspace.pendingProse(id) : undefined
    if (request.continuesCandidate && !config.outlineOnly && !draft) {
      throw new Error("请基于原候选继续修改");
    }
    const copiedPrior = draft && previous?.changes.includes(draft)
    const candidate = copiedPrior ? { ...structuredClone(draft), id: uid("change"), state: "pending" as const, supersededBy: undefined } : draft
    const actualId = candidate?.targetId ?? (candidate ? null : id ?? null)
    if (request.revision && actualId !== request.revision.chapterId) throw new Error("只能修订指定的章节")
    const seen = id ? workspace.observed.get(`chapter:${id}`) : undefined
    if (draft && !seen) throw new Error("修改前请先读取目标对象")

    if (request.writingPreset && (mode !== (request.writingPreset === "continue" ? "append" : "selection") || id !== run.chapterId)) {
      throw new Error(request.writingPreset === "continue" ? "请对当前章节使用 append 模式" : "请对当前章节使用 selection 模式")
    }
    if (mode === "selection" && (!proseSelection || !actualId || actualId !== run.chapterId || candidate)) {
      throw new Error("当前没有对应章节的选区，请选择后重试")
    }
    if (id && !candidate && !seen && !(id === run.chapterId && (mode === "selection" || mode === "append"))) {
      throw new Error("改正文前请先读取目标章节")
    }
    const source = candidate ? candidateContext(candidate) : seen ?? (id ? read("chapter", id, false) : null)
    if (request.revision && repo.getChapter(request.revision.chapterId)?.updatedAt !== request.revision.updatedAt) {
      throw new Error("原文已变化或无法定位，请重新查找")
    }
    let insertion: ChapterInsertion | undefined
    let newTitle: string | undefined
    if (mode === "rewrite" && input.insert && id) throw new Error("插入位置仅用于新建章节")
    if (!id && mode === "rewrite") {
      const placement = input.insert
      if (!placement) throw new Error("请为新章指定卷末或明确的插入位置")
      if (placement.placement === "end") {
        if (placement.anchorId) throw new Error("请核对新章的插入位置")
        if (!input.volumeId && repo.listVolumes(novel.id).length) {
          throw new Error("请为卷末新章指定目标卷")
        }
        validateLinks("chapter", { volumeId: input.volumeId }, novel.id, null)
      } else {
        const anchor = workspace.chapters.find(({ chapter }) => chapter.id === placement.anchorId)?.chapter
        if (!anchor || (input.volumeId !== undefined && input.volumeId !== anchor.volumeId)) throw new Error("请核对新章的插入位置")
        insertion = { anchorId: anchor.id, placement: placement.placement, anchorTitle: anchor.title, volumeId: anchor.volumeId }
      }
      newTitle = insertion ? insertionTitle(input.title, request.locale === "en" ? "New chapter" : "新章") : input.title
      const volumeId = insertion ? insertion.volumeId : input.volumeId ?? null
      if (newTitle && workspace.chapters.some(({ chapter }) => chapter.title === newTitle && chapter.volumeId === volumeId)) {
        throw new Error("章节标题或序号已被占用")
      }
    }
    if (id && !source) throw new Error("要修改的对象不存在")
    if (mode === "rewrite" && id && stripHtml(String(source?.content ?? "")) &&
      (workspace.chapterPages.get(id) ?? 0) < String(source?.content ?? "").length) {
      throw new Error("改写整章前请按 nextOffset 读完正文")
    }

    const placement = insertion ?? candidate?.chapterInsertion
    const volumeId = placement ? placement.volumeId : mode === "rewrite" ? input.volumeId ?? null : null
    const position = workspace.writingPosition(actualId ?? draft?.id ?? null, volumeId, placement)
    const previousDraft = config.outlineOnly ? undefined : position.previous
    const number = position.index + 1
    const title = mode === "rewrite" && !actualId && !candidate ? newTitle ?? (request.locale === "en" ? `Chapter ${number}` : `第 ${number} 章`)
      : String(source?.title ?? candidate?.title ?? "")
    if (mode !== "patch" && attempts++ >= MAX_TASK_CHAPTERS + 4) throw new Error("已达到本轮写作次数上限，请审阅现有候选")
    const generationKey = actualId ?? candidate?.id
    if (mode !== "patch" && generatedChapters.size >= MAX_TASK_CHAPTERS && (!generationKey || !generatedChapters.has(generationKey))) {
      throw new Error("每次最多生成 10 章正文，请先审阅已有候选")
    }
    const limits = mode === "append" || mode === "rewrite" ? input : undefined
    // Revising an addition in the same task keeps its original hard limits.
    const priorAppendBase = draft && appendBases.get(draft.id)
    const priorBounds = priorAppendBase !== undefined ? draft?.check?.lengthBounds : undefined
    const bounds = {
      minimum: priorBounds?.minimum ?? limits?.minimumWords,
      maximum: priorBounds?.maximum ?? limits?.maximumWords,
    }
    if (bounds.minimum && bounds.maximum && bounds.minimum > bounds.maximum) {
      throw new Error("最低字数不能超过最高字数")
    }
    const requestedLength = mode === "append" && !bounds.minimum && !bounds.maximum &&
      !config.outlineOnly && actualId === run.chapterId && !run.plan?.length
      ? continuationLength(request.message) : undefined
    const goal = lengthGoal(limits?.words ?? requestedLength, bounds.minimum, bounds.maximum)
    const { minimum: minimumWords, maximum: maximumWords, aim: targetWords } = goal
    const words = targetWords ?? (mode === "selection" ? Math.max(1, countWords(proseSelection ?? "")) : minimumWords ?? 2000)
    const sourceHtml=String(source?.content??"")
    const selectedEdit = mode==="selection" ? prepareProseEdit(sourceHtml,proseSelection!,request.selectionReference) : undefined
    const appendBase = mode === "append" ? priorAppendBase ?? sourceHtml : ""
    const appendDraft = mode === "append" && priorAppendBase !== undefined ? sourceHtml.slice(appendBase.length) : undefined
    const manuscript=stripHtml(sourceHtml)
    const selectedFrom=request.selectionReference?.from ?? (proseSelection ? manuscript.indexOf(proseSelection) : -1)
    const writerSource=mode==="append"?{title:source?.title,content:config.outlineOnly?undefined:stripHtml(appendBase).slice(-2800),wordCount:countWords(appendBase)}:mode==="selection"?{
      title:source?.title,
      ...(proseSelection&&selectedFrom>=0&&manuscript.slice(selectedFrom,selectedFrom+proseSelection.length)===proseSelection?{
        before:manuscript.slice(Math.max(0,selectedFrom-600),selectedFrom),
        after:manuscript.slice(selectedFrom+proseSelection.length,selectedFrom+proseSelection.length+600),
      }:{}),
    }:source
    if(mode==="append"&&actualId&&config.includeChapterBlueprint&&!material.has(`blueprint:${actualId}`)) read("blueprint",actualId)
    if (config.outlineOnly && mode !== "patch" && mode !== "selection") {
      if (config.includeNovelOutline && !material.has(`outline:${novel.id}`)) read("outline", novel.id)
      const volumeId = source?.volumeId ?? (mode === "rewrite" ? input.volumeId : undefined)
      if (config.includeVolumeOutline && typeof volumeId === "string" && !material.has(`volume-outline:${volumeId}`)) read("volume-outline", volumeId)
    }
    run.preview=""
    let content: string
    let generated: number
    let protectedText = false
    let selectionEdits: { total: number; examples: { id: number; text: string }[] } | undefined
    let reviewStatus: "checked" | "suggested" | "skipped" | "rejected" | undefined
    let suggestion: NonNullable<AgentChange["drafts"]>[number] | undefined
    const forbidden = config.outlineOnly || !config.includeStyleGuide ? [] : novel.forbiddenWords
    if(mode==="patch") {
      content=editProse(sourceHtml,input.edits)
      generated=input.edits.reduce((total,edit)=>total+countWords(edit.replacement),0)
    } else {
      const feature = mode === "append" ? "continue" : mode === "selection" && request.writingPreset !== "continue" ? request.writingPreset : undefined
      const preset = !config.outlineOnly && feature && resolvePreset(feature, repo.listPresets(novel.id), undefined, request.locale)
      const scope = mode !== "selection" && (!actualId || run.plan?.some(g => g.kind === "chapter" && g.expected > 1) || previousDraft)
        ? { title, number: number || undefined } : undefined
      const shortContinuation = mode === "append" && !config.outlineOnly && words >= 80 && words <= 800
      const presetVars = {
        words, ratio: 1.6, message: scope ? instruction : request.message, instruction,
        // The numbered fragments are the source of truth. Only custom templates need a literal copy.
        selection: selectedEdit && preset && preset.builtinTemplate
          ? (request.locale === "en" ? "See the numbered passages in selection." : "正文见 selection 中的编号片段。")
          : proseSelection,
        chapterTitle: typeof source?.title === "string" ? source.title : undefined,
        // current.content carries the exact same ending. Custom templates
        // may position or reuse the literal tail and must keep receiving it.
        tail: shortContinuation && preset && preset.builtinTemplate
          ? (request.locale === "en" ? "See current.content." : "见 current.content。")
          : mode === "append" && !config.outlineOnly ? stripHtml(appendBase).slice(-2800) : undefined,
        chapterGoal: actualId ? String((material.get(`blueprint:${actualId}`) as Fields | undefined)?.goal ?? "") : undefined,
      }
      const sceneId = actualId ?? placement?.anchorId ?? workspace.chapters.findLast(
        entry => entry.chapter.volumeId === (input.mode === "rewrite" ? input.volumeId ?? null : null)
      )?.chapter.id
      const scene = !config.outlineOnly && sceneId
        ? storyMemory(novel.id, config, run.chapterId).scene(sceneId, !actualId && placement?.placement !== "before")
        : undefined
      const references = scene?.references(material, workspace.mentioned) ?? new Map(material)
      for (const later of position.later) {
        if (!workspace.mentioned("chapter", later)) references.delete("chapter:" + later)
      }
      if (previousDraft) {
        references.delete("chapter:" + previousDraft.id)
        if (previousDraft.targetId) references.delete("chapter:" + previousDraft.targetId)
      }
      const facts = scene?.facts(request.message + " " + instruction + " " + JSON.stringify(writerSource) + (selectedEdit ? " " + proseSelection : ""))
      if (facts) references.set("continuity", facts)
      if (run.requirements?.length) references.set("earlierRequests", run.requirements)
      // Retain only excerpts from permitted, actually read pages. These survive
      // a length retry even when the full research corpus would not fit.
      const visible = [...references.keys()].filter(key => key.startsWith("chapter:")).map(key => key.slice(8))
      const anchors = config.outlineOnly ? [] : workspace.sceneExcerpts(visible, limits?.anchors ?? [])
      const background = mode === "append" || (mode === "rewrite" && !actualId)
        ? workspace.background(position.precedingSaved) : []
      const previousChapterEnding = previousDraft ? {
        title: previousDraft.title, content: stripHtml(String(previousDraft.after.content)).slice(-1200),
      } : undefined
      let craftSignals = feature === "deai"
        ? formatCraftGuidance(analyzeProseCraft(proseSelection ?? manuscript), request.locale)
        : undefined
      const intensity = feature === "deai" ? request.deaiLevel : undefined
      const allowCut = feature === "deai" && intensity !== "light" && (selectedEdit?.fragments.length ?? 0) > 1
      const endings = intensity && allowCut && craftSignals?.signals.some(s => s.kind === "thematic-wrapup")
        ? selectedEdit?.fragments.filter(({ text }) => analyzeProseCraft(text).signals.some(s => s.kind === "thematic-wrapup"))
          .slice(-8).map(({ id }) => id) : undefined
      const quantityHints = intensity && allowCut ? selectedEdit?.fragments.flatMap(({ id, text }) => {
        const amounts = writtenAmounts(text)
        return amounts.length ? [id + " → " + amounts.slice(0, 4).join(", ")] : []
      }).slice(0, 12) : undefined
      const buildWriter = (revision?: { draft: string; actualWords: number }) => writerMessages({
        deai: feature === "deai", allowCut, shortContinuation,
        style: !config.outlineOnly && config.includeStyleGuide ? novel.styleGuide : "",
        background: background.length ? background : undefined,
        sceneEvidence: anchors.length ? anchors : undefined,
        craftSignals,
        customInstruction: config.customInstruction,
        forbiddenWords: forbidden,
        materials: [...references.entries()], chapterNumber: workspace.chapterNumber,
        currentKey: generationKey ? "chapter:" + generationKey : undefined,
        current: writerSource,
        onlyChapter: scope,
        previousChapterEnding,
        request: intensity ? request.message + "\n" + deaiInstruction(intensity, request.locale, endings, quantityHints) : request.message,
        instruction, outputLanguage: input.outputLanguage, words, minimumWords, maximumWords, mode, appendDraft,
        selection: selectedEdit?.fragments,
        changes: run.changes.filter(c => c.kind !== "chapter" && c.state === "pending").map(c => ({ kind: c.kind, ...c.after })),
        preset: preset ? {
          system: renderTemplate(preset.systemPrompt, presetVars),
          user: renderTemplate(preset.userTemplate, presetVars),
        } : undefined,
      }, revision)
      const temperature = preset ? preset.temperature : undefined
      let writer = buildWriter()
      const overBudget = () => budget > 0 && writer.reduce((sum, message) => sum + messageTokens(message, request.locale), 0) > budget
      if (background.length && overBudget()) {
        background.length = 0
        run.shortenedContext = true
        writer = buildWriter()
      }
      if (anchors.length && overBudget()) {
        anchors.length = 0
        run.shortenedContext = true
        writer = buildWriter()
      }
      if (craftSignals && overBudget()) {
        craftSignals = undefined
        run.shortenedContext = true
        writer = buildWriter()
      }
      for (const key of ["continuity", "earlierRequests"]) {
        if (overBudget() && references.delete(key)) {
          run.shortenedContext = true
          writer = buildWriter()
        }
      }
      if (overBudget()) {
        for (const [key, value] of references) {
          if (!key.startsWith("chapter:") || key === "chapter:" + generationKey || workspace.mentioned("chapter", key.slice(8))) continue
          const row = value as Fields
          if (typeof row.content !== "string" || row.content.length <= 600) continue
          references.set(key, { title: row.title, source: row.source, excerpt: true, content: stripHtml(row.content).slice(-600) })
          run.shortenedContext = true
          writer = buildWriter()
          if (!overBudget()) break
        }
      }
      if (overBudget()) throw new Error("写作材料超过上下文预算，请提高预算或缩小范围")
      const shortWrite = mode === "selection" || words <= 800
      let output=""
      if(selectedEdit) {
        const nonempty = inlineProse.trim().min(1)
        const schema=z.object({replacements:z.array(z.object({
          id:z.number().int(),text:allowCut ? z.union([z.literal(""), nonempty]) : nonempty,
        }).strict())}).strict()
        const allowed = new Set(selectedEdit.fragments.map(fragment=>fragment.id))
        let repair: { ids: number[]; safe: Map<number, string> } | undefined
        let revision: { patches: ReturnType<typeof selectedEdit.patches>; words: number } | undefined
        for(let attempt=0;attempt<2;attempt++) {
          output=""
          try {
            for await (const chunk of streamThoughts(run, complete(writer, { prose: true, shortWrite, structured: true, temperature }), true)) {
              if (chunk.type === "agent-thinking") yield chunk
              if (chunk.type === "delta") output += chunk.text
            }
          } catch (error) {
            if (!revision) throw error
            signal?.throwIfAborted()
            break
          }
          if(signal?.aborted) throw new DOMException("已停止","AbortError")
          const result=schema.safeParse(extractJson(output))
          if(result.success) {
            const replacements=new Map(result.data.replacements.map(({id,text})=>[id,text]))
            const keepsText = selectedEdit.fragments.some(({ id }) => replacements.get(id) !== "")
            if(keepsText && replacements.size===result.data.replacements.length && [...replacements.keys()].every(id=>allowed.has(id))) {
              const rejected: number[] = []
              // Give the assistant evidence for its summary without replaying a long selection.
              if (feature === "deai") {
                if (intensity) {
                  for (const { id, text } of selectedEdit.fragments) {
                    const replacement = replacements.get(id)
                    if (replacement === undefined) continue
                    // Short standalone labels and scene breaks carry structure even without punctuation.
                    const shortLine = !replacement && Array.from(text.trim()).length <= 6
                    if (shortLine || deaiBoundaryChanged(text, replacement)) {
                      replacements.delete(id)
                      rejected.push(id)
                    }
                  }
                }
                // Retry a short mixed fact/commentary edit once, within the
                // existing two attempts. Never trade safe edits for new losses.
                if (repair) {
                  if (repair.ids.some(id => !replacements.has(id))) break
                  for (const id of replacements.keys()) if (!repair.ids.includes(id)) replacements.delete(id)
                  for (const [id, text] of repair.safe) replacements.set(id, text)
                  if (selectedEdit.fragments.every(({ id }) => replacements.get(id) === "")) break
                }
                protectedText = rejected.length > 0
                const edited = selectedEdit.fragments.filter(({ id, text }) =>
                  replacements.has(id) && replacements.get(id) !== text.trim())
                selectionEdits = {
                  total: edited.length,
                  examples: edited.slice(-3).map(({ id }) => {
                    const text = replacements.get(id)!
                    return { id, text: text.length > 180 ? "…" + text.slice(-180) : text }
                  }),
                }
              }
              const patches = selectedEdit.patches(replacements)
              revision={
                patches,
                words:[...replacements.values()].reduce((total,text)=>total+countWords(text),0),
              }
              if (!attempt && rejected.length && endings?.length && quantityHints?.length &&
                  proseSelection && proseSelection.length <= 1200) {
                repair = { ids: rejected, safe: replacements }
                writer.push({ role: "user", content: "只重做编号 " + rejected.join(", ") +
                  " 的改稿。逐字保留有风险的动作和否定，只去掉旁边的套话。点题中的时间须与原来的事件连写成一句，不得孤立成句或虚构人物经历。仍按原 JSON 格式，只返回上述编号。" })
                if (!overBudget()) continue
              }
              break
            }
          }
          writer.push({role:"user",content:"按指定 JSON 格式返回替换文字。只使用 selection 中的编号，每个编号最多出现一次，文字不能包含换行或 HTML。不可清空整个选区。"})
        }
        if(!revision) throw new Error("修订未能保留原来的段落结构，请重试或缩小选区")
        if (!revision.patches.length) return { unchanged: true, title, protectedText }
        content=applyProsePatches(sourceHtml,revision.patches)
        if (intensity) {
          // A fragment can start inside a quote or a number. Recheck the joined text.
          const anchors = compareEditAnchors(manuscript, stripHtml(content))
          if (anchors.dialogueChanged || anchors.missingNumbers.length || anchors.addedNumbers.length) {
            return { unchanged: true, title, protectedText: true }
          }
        }
        generated=revision.words
      } else {
        // Bound each stream by the largest supported chapter, including the
        // same tolerance used for draft review. Never stage a partial stream.
        const capacity = lengthGoal(mode === "rewrite" ? Math.max(MAX_CHAPTER_WORDS, countWords(sourceHtml)) : MAX_CHAPTER_WORDS).maximum!
        let best = ""
        // Only a persistently short continuation can use the third call.
        // Keep it inside the normal request and token limits.
        const attemptsAllowed = shortContinuation ? 3 : 2
        attempts: for (let attempt = 0; attempt < attemptsAllowed; attempt++) {
          output = ""
          let nextCheck = Math.min(MAX_TEXT_LENGTH, capacity) + 1
          try {
            for await (const chunk of streamThoughts(run, complete(writer, { prose: true, shortWrite, temperature }), true)) {
              if (chunk.type === "agent-thinking") yield chunk
              if (chunk.type !== "delta") continue
              output += chunk.text
              if (output.length >= nextCheck) {
                const remaining = Math.min(MAX_TEXT_LENGTH - output.length, capacity - countWords(output))
                if (remaining < 0) {
                  if (best) break attempts
                  run.preview = ""
                  throw new Error("生成超过单章容量，已停止，请缩小范围后重试")
                }
                // One additional character can contribute at most one word.
                nextCheck = output.length + remaining + 1
              }
              if (!attempt) {
                run.preview += chunk.text
                yield { type: "agent-preview", runId: run.id, text: chunk.text }
              }
            }
          } catch (error) {
            if (attempt < 2 || !best) throw error
            signal?.throwIfAborted()
            // A failed optional pass must never replace a complete draft
            // with a partial stream.
            break
          }
          signal?.throwIfAborted()
          const plain = writerPlainText(writerPlainText(output, mode === "rewrite" ? input.title ?? title : title), title)
          const prose = scope ? singleChapterText(plain, title, scope.number ?? 0) : plain
          if (prose === null) {
            if (!attempt) {
              writer.push({ role: "user", content: "上一次混入了章节标题或其他章节。只写指定的一章，不含标题。" })
              continue
            }
            if (!best) throw new Error("生成结果混入其他章节或标题，请单独重试本章")
            break
          }
          // An unchanged rewrite cannot satisfy an edit, even at the ideal length.
          if (mode === "rewrite" && stripHtml(proseHtml(prose)) === stripHtml(sourceHtml)) {
            if (!attempt) writer.push({ role: "user", content: "上一稿与原文完全相同。请按本次改写要求重新创作。" })
            else if (!best) return { unchanged: true, title }
            continue
          }
          if (shortContinuation && best) {
            // Do not trade an explicit author constraint for a closer word count.
            const check = (text: string) => checkDraft(appendBase, appendBase + proseHtml(text), request.message, forbidden, countWords(text))
            const previousCheck = check(best)
            const candidateCheck = check(prose)
            if (candidateCheck.missing.some(item => !previousCheck.missing.includes(item)) ||
                candidateCheck.forbidden.some(item => !previousCheck.forbidden.includes(item)) ||
                (candidateCheck.duplicate && !previousCheck.duplicate)) break
          }
          if (goal.prefer(countWords(prose), countWords(best))) best = prose
          if (goal.accepts(countWords(best))) break
          if (!best) {
            if (!attempt) continue
            break
          }
          if (attempt + 1 === attemptsAllowed) break
          const actualWords = countWords(best)
          if (attempt && (!minimumWords || actualWords >= minimumWords)) break
          writer = buildWriter({ draft: best, actualWords })
          if (overBudget()) break
        }
        if (!best) throw new Error("模型未返回内容")
        if (reviewEnabled && !reviewed && !config.outlineOnly && goal.accepts(countWords(best))) {
          reviewed = true
          const step = run.steps.at(-1)
          if (step) step.detail = "正在复核新稿"
          yield { type: "agent", run }
          const sourceTail = mode === "append" ? stripHtml(appendBase) : manuscript
          const prior = visible.filter(id => id !== generationKey && workspace.chapterNumber(id) <= position.precedingSaved)
          const passages = [
            ...background.flatMap(row => row.excerpt ? [{ chapter: row.chapter, text: row.excerpt }] : []),
            ...workspace.sceneExcerpts(prior, limits?.anchors ?? [], true),
          ].sort((a, b) => a.chapter - b.chapter)
          const sources: Record<string, string> = {}
          for (const [index, { text }] of passages.entries()) sources["p" + (index + 1)] = text
          if (previousChapterEnding) sources.previous = previousChapterEnding.content
          if (sourceTail) sources.current = sourceTail.slice(-2800)
          const result = await reviewDraft({
            mode: input.mode === "append" ? "append" : "rewrite", request: request.message, draft: best, sources, budget, locale: request.locale, forbidden, accepts: goal.accepts,
          }, complete, signal)
          const checked = result?.text
          reviewStatus = !result ? "skipped" : checked === best ? "checked" : "rejected"
          if (checked && checked !== best && checked.length <= MAX_TEXT_LENGTH && countWords(checked) <= capacity &&
              singleChapterText(checked, title, number) === checked) {
            // A model can validate a quotation without understanding its meaning.
            // Keep the reviewed variant out of the default draft and downstream notes.
            suggestion = { content: appendBase + proseHtml(checked), review: result.reasons }
            reviewStatus = "suggested"
          }
        }
        generated = countWords(best)
        content = (mode === "append" ? appendBase : "") + proseHtml(best)
      }
    }

    if (priorAppendBase !== undefined && !content.startsWith(priorAppendBase)) {
      throw new Error("本轮为追加任务，不能改动原文，请只修订新增段落")
    }
    if (content === sourceHtml) return { unchanged: true, title }
    signal?.throwIfAborted()
    // The author can save while the writer is streaming. Never rebase old output on that new text.
    if (actualId && !candidate) readSavedChapter(run, actualId, workspace.observed)
    const change = candidate ?? propose(run, "chapter", actualId, actualId
      ? { content } : { title, content, volumeId: insertion ? insertion.volumeId : mode === "rewrite" ? input.volumeId ?? null : null }, instruction, title, undefined, false)
    if (insertion) change.chapterInsertion = insertion
    if (candidate) {
      const old = { ...candidate }
      change.after = { ...change.after, content }
      rememberDraft(change, old)
    }
    if (priorAppendBase !== undefined) generated = countWords(content.slice(priorAppendBase.length))
    const assess = (html: string, words: number) => {
      const check = checkDraft(String(change.before?.content ?? ""), html, request.message, forbidden, words, minimumWords)
      if (maximumWords) check.maximum = maximumWords
      if (bounds.minimum !== undefined || bounds.maximum !== undefined) check.lengthBounds = bounds
      if (previousDraft && !stripHtml(sourceHtml).trim()) {
        check.repeatedOpening = repeatedOpening(String(previousDraft.after.content), html)
      }
      return check
    }
    change.check = assess(content, generated)
    if (mode === "selection" && request.writingPreset === "deai") {
      // Use both saved boundaries so a selection inside a quote or number is checked in context.
      const anchors = compareEditAnchors(manuscript, stripHtml(content))
      const numbers = [...anchors.missingNumbers, ...anchors.addedNumbers]
      if (numbers.length) change.check.changedNumbers = numbers.slice(0, 5).map(n => n.length > 32 ? n.slice(0, 32) + "…" : n)
      if (anchors.dialogueChanged) change.check.dialogueChanged = true
    }
    if (suggestion) {
      suggestion.check = assess(suggestion.content, countWords(suggestion.content.slice(appendBase.length)))
      change.drafts = [suggestion, ...change.drafts ?? []].slice(0, 3)
    }
    const lengthViolation = generated < (bounds.minimum ?? 0) || generated > (bounds.maximum ?? Infinity)
    if (copiedPrior && previous && draft) {
      const dependents = previous.changes.filter(child => (child.state === "pending" || (request.retryRunId && child.supersededBy === request.retryRunId)) &&
        (child.targetId === draft.id || child.evidence?.some(evidence => evidence.candidate && evidence.sourceId === draft.id)))
      const children = input.reviseDependentNotes ? dependents : []
      const manuscript = stripHtml(content)
      if (children.some(child => child.evidence?.some(evidence => evidence.sourceId === draft.id && !manuscript.includes(evidence.quote)))) {
        throw new Error("修订后找不到候选资料引用的原文，请更新对应依据")
      }
      const inherited = children.map(child => {
        const next = { ...structuredClone(child), id: uid("change"), state: "pending" as const, supersededBy: undefined }
        if (next.targetId === draft.id) next.targetId = change.id
        for (const evidence of next.evidence ?? []) if (evidence.candidate && evidence.sourceId === draft.id) evidence.sourceId = change.id
        return next
      })
      if (!dependents.length || input.reviseDependentNotes) retire?.([draft.id, ...children.map(child => child.id)])
      run.changes.push(change, ...inherited)
    } else if (actualId && !candidate && source) {
      change.before = source
    }
    if (mode !== "patch") generatedChapters.add(actualId ?? change.id)
    if (!config.outlineOnly) {
      // Subsequent chapters need the latest proposed ending, even before the author accepts it.
      material.set("chapter:" + (actualId ?? change.id), {
        title, source: "pending", content: stripHtml(content).slice(-2800), excerpt: true,
      })
    }
    if (mode === "append") appendBases.set(change.id, appendBase)
    workspace.chapterPages.delete(change.id)
    if (actualId) workspace.chapterPages.delete(actualId)
    run.preview = ""
    return { changeId: change.id, title, reviewStatus, selectionEdits, protectedText: protectedText || undefined, state: "pending", ...(insertion ? { insertBeforeOrAfter: insertion.placement, anchorTitle: insertion.anchorTitle } : {}), words: countWords(content),
      // Do not invite the planner to silently redo an optional evidence review.
      ...(!reviewStatus && !config.outlineOnly && (mode === "append" || mode === "rewrite") ? {
        review: {
          excerpt: stripHtml(mode === "append" ? content.slice(appendBase.length) : content).slice(-1600),
          check: "核对本段与已读原文的事实、数量、时间和末句。发现明确冲突才读取候选并局部修正。"
        },
      } : {}),
      netWordChange: countWords(content) - countWords(String(change.before?.content ?? "")), generatedWords: generated, checks: change.check,
      ...(mode === "append" && !config.outlineOnly && stripHtml(appendBase) ? { usedManuscriptTail: true } : {}),
      lengthViolation, targetWords }
  }
}

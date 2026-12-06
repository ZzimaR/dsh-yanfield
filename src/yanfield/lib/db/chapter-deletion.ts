import { ApiError } from "@/lib/api-utils"
import { deleteChapter } from "@/lib/repo"
import type { Chapter } from "@/lib/types"
import { all, get, run, type Row } from "./index"

const chapterLinks = {
  archives: ["story_archives", "chapter_id"],
  sessions: ["chat_sessions", "chapter_id"],
  planted: ["foreshadows", "planted_chapter_id"],
  payoff: ["foreshadows", "payoff_chapter_id"],
} as const
const linkKinds = Object.keys(chapterLinks) as (keyof typeof chapterLinks)[]

export interface ChapterDeletionImpact {
  blueprint?: { id: string; updatedAt: string }
  versions: string[]
  archives: string[]
  sessions: string[]
  planted: string[]
  payoff: string[]
}

type OwnedRow = Row & { id: string }
export interface DeletedChapterData {
  blueprint?: OwnedRow
  versions: OwnedRow[]
}

export function readChapterDeletionImpact(chapter: Chapter): ChapterDeletionImpact {
  const params = [chapter.novelId, chapter.id]
  const ids = (table: string, column: string) => all<{ id: string }>(
    `SELECT id FROM ${table} WHERE novel_id = ? AND ${column} = ? ORDER BY rowid`, params,
  ).map(row => row.id)
  return {
    blueprint: get<{ id: string; updatedAt: string }>(
      "SELECT id, updated_at AS updatedAt FROM chapter_blueprints WHERE novel_id = ? AND chapter_id = ?", params,
    ),
    versions: ids("chapter_versions", "chapter_id"),
    archives: ids(...chapterLinks.archives),
    sessions: ids(...chapterLinks.sessions),
    planted: ids(...chapterLinks.planted),
    payoff: ids(...chapterLinks.payoff),
  }
}

export function readDeletedChapterData(chapter: Chapter): DeletedChapterData {
  const params = [chapter.novelId, chapter.id]
  return {
    blueprint: get<OwnedRow>(`SELECT ${blueprintColumns.join(", ")} FROM chapter_blueprints WHERE novel_id = ? AND chapter_id = ?`, params),
    versions: all<OwnedRow>(`SELECT ${versionColumns.join(", ")} FROM chapter_versions WHERE novel_id = ? AND chapter_id = ? ORDER BY rowid`, params),
  }
}

/** The caller owns the transaction. SQLite removes owned rows and unlinks archives and chats. */
export function deleteChapterWithLinks(chapter: Chapter) {
  for (const column of [chapterLinks.planted[1], chapterLinks.payoff[1]]) {
    run(`UPDATE foreshadows SET ${column} = NULL WHERE ${column} = ?`, [chapter.id])
  }
  deleteChapter(chapter.id)
}

const blueprintColumns = [
  "id", "goal", "pov", "conflict", "emotional_arc", "scenes", "plot_points", "hooks",
  "suspense", "twist", "target_words", "notes", "updated_at",
]
const versionColumns = ["id", "chapter_title", "content", "word_count", "source", "created_at"]

/** Relink only unchanged references. Edits to the shared records themselves are preserved. */
export function restoreDeletedChapterData(chapter: Chapter, impact: ChapterDeletionImpact, data: DeletedChapterData) {
  const insert = (table: string, columns: string[], row: OwnedRow) => run(
    `INSERT INTO ${table} (novel_id, chapter_id, ${columns.join(", ")})
     VALUES (?, ?, ${columns.map(() => "?").join(", ")})`,
    [chapter.novelId, chapter.id, ...columns.map(column => row[column])],
  )
  if (data.blueprint) insert("chapter_blueprints", blueprintColumns, data.blueprint)
  for (const version of data.versions) insert("chapter_versions", versionColumns, version)
  for (const kind of linkKinds) {
    const [table, column] = chapterLinks[kind]
    for (const id of impact[kind]) {
      const result = run(`UPDATE ${table} SET ${column} = ? WHERE id = ? AND novel_id = ? AND ${column} IS NULL`,
        [chapter.id, id, chapter.novelId])
      if (!result.changes) throw new ApiError("章节的关联资料已有后续变动，无法一起恢复", 409)
    }
  }
}

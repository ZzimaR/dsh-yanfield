import type { StoryArchive } from "./types"

// Archives can survive chapter deletion. Count coverage by current chapter, not archive row.
export function archiveCoverage<T extends { id: string }>(chapters: T[], archives: StoryArchive[]) {
  const ids = new Set(chapters.map(chapter => chapter.id))
  const archivesByChapter = new Map<string, StoryArchive>()
  for (const archive of archives) {
    if (archive.chapterId && ids.has(archive.chapterId)) archivesByChapter.set(archive.chapterId, archive)
  }
  const linked = [...archivesByChapter.values()]
  return {
    archivesByChapter,
    archivedCount: linked.length,
    missingChapters: chapters.filter(chapter => !archivesByChapter.has(chapter.id)),
    freshCount: linked.filter(a => a.status === "fresh").length,
    staleCount: linked.filter(a => a.status === "stale").length,
    pendingCount: linked.filter(a => a.status === "pending").length,
    conflictCount: linked.filter(a => a.conflicts.length > 0).length,
  }
}

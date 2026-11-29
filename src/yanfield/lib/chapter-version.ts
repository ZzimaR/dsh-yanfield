export interface ChapterVersionSummary {
  id: string
  chapterTitle: string
  wordCount: number
  source: "manual" | "before_restore"
  createdAt: string
}

export interface ChapterVersion extends ChapterVersionSummary {
  content: string
  /** 快照生成时的锁金句；旧快照没有该字段，回滚时不改锁。 */
  locks?: import("@/lib/types").ChapterLock[]
}

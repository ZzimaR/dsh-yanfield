export const BACKUP_EXTENSION = ".yanfield"
export const MAX_BACKUP_FILE = 128 * 1024 * 1024

export interface BackupBook {
  id: string
  title: string
  chapters: number
  notes: number
  conversations: number
  existing?: boolean
}

export interface BackupPreferences {
  global?: Record<string, string>
  books?: Record<string, Record<string, string>>
}

export interface BackupPreview {
  scope: "all" | "books"
  createdAt: string
  books: BackupBook[]
  localBooks: number
  includesKeys: boolean
  fingerprint: string
  /** 备份文件内的数据 Schema 版本。 */
  schema: number
  /** 当前应用会升级到的目标 Schema 版本。 */
  targetSchema: number
}

export interface BackupImportResult {
  books: number
  recoveryFile?: string
  preferences: BackupPreferences
}

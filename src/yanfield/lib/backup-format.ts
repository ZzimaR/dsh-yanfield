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
  /** 需要跨越的 Schema 迁移步数；未来版本为 -1。 */
  migrationSteps: number
  migratable: boolean
  /** 预演可安全自愈的弱引用/旧字段修复。 */
  repairs: Array<{ code: string; path: string; action: string; count: number }>
  warnings: Array<{ code: string; path: string; message: string }>
  /** 与 ApiError.details.errors 同构的结构化阻断项。 */
  blockingErrors: Array<{
    code: string
    path: string
    message: string
    expected?: string
    actual?: string
    limit?: number
    supportedMax?: number
  }>
  assetSummary: { count: number; totalBytes: number; verified: boolean }
}

export interface RecoveryEntry {
  recoveryId: string;
  status: "PREPARING" | "READY" | "ROLLING_BACK" | "ROLLED_BACK" | "FAILED_RECONCILED" | "CLEANED" | "LEGACY" | "CORRUPT";
  phase?: string;
  createdAt: string;
  expiresAt?: string;
  reason?: string;
  sourceBackupName?: string;
  sourceSchema?: number;
  assetSafe: boolean;
  legacySnapshot: boolean;
  assetCount: number;
  dbSizeBytes: number;
  recoveryFile: string;
  canRollback: boolean;
  canCleanup: boolean;
  pinned?: boolean;
  reconcileAction?: string;
  corruptError?: { code: string; path: string };
}

export interface BackupImportResult {
  books: number
  rebuiltMemoryBooks?: number
  recoveryFile?: string
  preferences: BackupPreferences
  recoveryId?: string
  assetSafe?: boolean
  workspaceRevision?: string
  assetStats?: { movedOld: number; writtenNew: number }
  schema?: number
  targetSchema?: number
  migrationSteps?: number
  repairs?: Array<{ code: string; path: string; action: string; count: number }>
  warnings?: Array<{ code: string; path: string; message: string }>
}

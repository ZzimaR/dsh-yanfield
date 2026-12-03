import { sha256 } from "@/lib/provenance/hash";

/**
 * Pure preflight for decoded .yanfield snapshots.
 *
 * This layer exists to return stable machine-readable codes/paths before the
 * SQLite scratch-database validator runs. It never touches the database and
 * is safe to use from preview. The final authority is still readSnapshot().
 */

export type BackupRow = Record<string, unknown>;
export type BackupRows = Record<string, BackupRow[]>;

export interface BackupIssue {
  code: string;
  path: string;
  message: string;
  expected?: string;
  actual?: string;
  limit?: number;
  supportedMax?: number;
}

export interface BackupRepair {
  code: string;
  path: string;
  action: string;
  count: number;
}

export interface BackupWarning {
  code: string;
  path: string;
  message: string;
}

export interface BackupDiagnostics {
  migrationSteps: number;
  migratable: boolean;
  repairs: BackupRepair[];
  warnings: BackupWarning[];
}

export interface BackupPreflightResult extends BackupDiagnostics {
  blockingErrors: BackupIssue[];
  /** Rows after safe, lossless repairs (currently weak-reference pruning only). */
  rows: BackupRows;
}

export interface PreflightOptions {
  targetSchema: number;
  maxRowsPerTable?: number;
  maxAssets?: number;
}

const CORE_TABLES = ["novels", "volumes", "chapters"] as const;
const CORE_COLUMNS: Record<string, readonly string[]> = {
  novels: ["id", "title"],
  volumes: ["id", "novel_id"],
  chapters: ["id", "novel_id", "content"],
};
const MAX_ROWS_DEFAULT = 100_000;
const MAX_ASSETS_DEFAULT = 10_000;
const SHA256 = /^[a-f0-9]{64}$/;

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function rowsOf(value: unknown): value is BackupRow[] {
  return Array.isArray(value) && value.every(record);
}

function issue(code: string, path: string, message: string, extra?: Partial<BackupIssue>): BackupIssue {
  return { code, path, message, ...extra };
}

function repair(code: string, path: string, action: string, count: number): BackupRepair {
  return { code, path, action, count };
}

function parseRelations(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return undefined;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Validates structure/types/core FKs/asset hashes and prunes only weak
 * references that are safe to lose. It never removes prose or core entities.
 */
export function preflightBackup(value: unknown, options: PreflightOptions): BackupPreflightResult {
  const blockingErrors: BackupIssue[] = [];
  const repairs: BackupRepair[] = [];
  const warnings: BackupWarning[] = [];
  const targetSchema = options.targetSchema;
  const maxRows = options.maxRowsPerTable ?? MAX_ROWS_DEFAULT;
  const maxAssets = options.maxAssets ?? MAX_ASSETS_DEFAULT;

  if (!record(value)) {
    return {
      blockingErrors: [issue("BACKUP_CORRUPT_JSON", "$", "backup root must be an object")],
      repairs, warnings, migrationSteps: 0, migratable: false, rows: {},
    };
  }
  const schema = value.schema;
  if (!Number.isSafeInteger(schema) || (schema as number) < 1) {
    return {
      blockingErrors: [issue("BACKUP_INVALID_TYPE", "meta.schema", "schema must be a positive integer", { expected: "integer", actual: typeof schema })],
      repairs, warnings, migrationSteps: 0, migratable: false, rows: {},
    };
  }
  if ((schema as number) > targetSchema) {
    return {
      blockingErrors: [issue("BACKUP_FUTURE_SCHEMA", "meta.schema", "backup was created by a newer Yanfield", { actual: String(schema), supportedMax: targetSchema })],
      repairs, warnings, migrationSteps: -1, migratable: false, rows: {},
    };
  }
  if (!record(value.rows)) {
    return {
      blockingErrors: [issue("BACKUP_MISSING_TABLE", "tables", "backup rows must be an object")],
      repairs, warnings, migrationSteps: Math.max(0, targetSchema - (schema as number)), migratable: true, rows: {},
    };
  }

  const source = value.rows;
  const rows: BackupRows = {};
  for (const [table, tableRows] of Object.entries(source)) {
    if (!rowsOf(tableRows)) {
      blockingErrors.push(issue("BACKUP_INVALID_TYPE", `tables.${table}`, "table must be an array of objects", { expected: "array", actual: typeof tableRows }));
      continue;
    }
    if (tableRows.length > maxRows) {
      blockingErrors.push(issue("BACKUP_ARRAY_LIMIT_EXCEEDED", `tables.${table}`, "table exceeds the safety limit", { limit: maxRows }));
      continue;
    }
    rows[table] = structuredClone(tableRows) as BackupRow[];
  }

  // F01: core tables must exist even in older snapshots.
  for (const table of CORE_TABLES) {
    if (!Array.isArray(rows[table])) {
      blockingErrors.push(issue("BACKUP_MISSING_TABLE", `tables.${table}`, "required table is missing"));
    }
  }

  // F02: core columns must exist whenever a table has rows.
  for (const table of CORE_TABLES) {
    const tableRows = rows[table];
    if (!tableRows?.length) continue;
    const first = tableRows[0];
    for (const column of CORE_COLUMNS[table] ?? []) {
      if (!(column in first)) {
        blockingErrors.push(issue("BACKUP_MISSING_COLUMN", `tables.${table}.columns.${column}`, "required column is missing"));
      }
    }
  }

  // F04 + F05: core row types and foreign keys.
  const novelIds = new Set((rows.novels ?? []).map((row) => row.id).filter((id): id is string => typeof id === "string"));
  const volumeIds = new Set((rows.volumes ?? []).map((row) => row.id).filter((id): id is string => typeof id === "string"));
  const chapterIds = new Set((rows.chapters ?? []).map((row) => row.id).filter((id): id is string => typeof id === "string"));

  const checkString = (table: string, index: number, row: BackupRow, column: string) => {
    if (typeof row[column] !== "string") {
      blockingErrors.push(issue("BACKUP_INVALID_TYPE", `tables.${table}[${index}].${column}`, "expected string", { expected: "string", actual: typeof row[column] }));
    }
  };
  for (const [table, columns] of [["novels", ["id", "title"]], ["volumes", ["id", "novel_id"]], ["chapters", ["id", "novel_id", "content"]]] as const) {
    (rows[table] ?? []).forEach((row, index) => columns.forEach((column) => checkString(table, index, row, column)));
  }
  (rows.chapters ?? []).forEach((row, index) => {
    if (row.num !== undefined && (!Number.isSafeInteger(row.num) || (row.num as number) < 1)) {
      blockingErrors.push(issue("BACKUP_INVALID_TYPE", `tables.chapters[${index}].num`, "expected positive integer", { expected: "integer", actual: typeof row.num }));
    }
    if (typeof row.novel_id === "string" && !novelIds.has(row.novel_id)) {
      blockingErrors.push(issue("BACKUP_FK_VIOLATION", `tables.chapters[${index}].novel_id`, "chapter points to a missing novel"));
    }
    if (row.volume_id != null && (typeof row.volume_id !== "string" || !volumeIds.has(row.volume_id))) {
      blockingErrors.push(issue("BACKUP_FK_VIOLATION", `tables.chapters[${index}].volume_id`, "chapter points to a missing volume"));
    }
  });
  (rows.volumes ?? []).forEach((row, index) => {
    if (typeof row.novel_id === "string" && !novelIds.has(row.novel_id)) {
      blockingErrors.push(issue("BACKUP_FK_VIOLATION", `tables.volumes[${index}].novel_id`, "volume points to a missing novel"));
    }
  });

  // F06: prune a dangling activeChapterId inside structured settings.
  for (const [index, row] of (rows.app_settings ?? []).entries()) {
    if (typeof row.value !== "string") continue;
    let parsed: unknown;
    try { parsed = JSON.parse(row.value); } catch { continue; }
    if (!record(parsed)) continue;
    const active = parsed.activeChapterId;
    if (typeof active === "string" && !chapterIds.has(active)) {
      parsed.activeChapterId = null;
      row.value = JSON.stringify(parsed);
      repairs.push(repair("REPAIR_DANGLING_CHAPTER_REF", "settings.activeChapterId", "reset_to_null", 1));
      warnings.push({ code: "REPAIR_DANGLING_CHAPTER_REF", path: "settings.activeChapterId", message: "Dangling activeChapterId was reset to null" });
    }
  }

  // F07: prune character relation edges that point to missing characters.
  const characterIds = new Set((rows.characters ?? []).map((row) => row.id).filter((id): id is string => typeof id === "string"));
  for (const [index, row] of (rows.characters ?? []).entries()) {
    const relations = parseRelations(row.relations);
    if (!relations) continue;
    let pruned = 0;
    const kept = relations.filter((relation) => {
      if (!record(relation) || typeof relation.targetId !== "string") return true;
      if (characterIds.has(relation.targetId)) return true;
      pruned++;
      return false;
    });
    if (pruned) {
      row.relations = JSON.stringify(kept);
      repairs.push(repair("REPAIR_DANGLING_CHARACTER_REF", "tables.character_relations", "prune_orphans", pruned));
      warnings.push({ code: "REPAIR_DANGLING_CHARACTER_REF", path: `tables.character_relations[${index}]`, message: `${pruned} dangling relation edge(s) were pruned` });
    }
  }

  // F10: asset payload limit.
  const assets = Array.isArray(value.assets) ? value.assets : [];
  if (assets.length > maxAssets) {
    blockingErrors.push(issue("BACKUP_ARRAY_LIMIT_EXCEEDED", "assets", "asset payloads exceed the safety limit", { limit: maxAssets }));
  }

  // F13: asset rows and payload hashes must agree.
  if (Array.isArray(rows.asset_files) && rows.asset_files.length) {
    const payloads = new Map<string, Record<string, unknown>>();
    for (const payload of assets) {
      if (record(payload) && typeof payload.id === "string") payloads.set(payload.id, payload);
    }
    for (const [index, asset] of rows.asset_files.entries()) {
      const id = typeof asset.id === "string" ? asset.id : "";
      const payload = payloads.get(id);
      if (!payload || typeof payload.dataBase64 !== "string") {
        blockingErrors.push(issue("BACKUP_ASSET_MISSING", `assets/${String(asset.relative_path ?? id)}`, "asset payload is missing", { expected: "base64 payload", actual: "missing" }));
        continue;
      }
      const bytes = Buffer.from(payload.dataBase64, "base64");
      const actual = sha256(bytes);
      const declared = typeof asset.sha256 === "string" ? asset.sha256 : "";
      if (!SHA256.test(declared) || declared !== actual) {
        blockingErrors.push(issue("BACKUP_ASSET_HASH_MISMATCH", `assets/${String(asset.relative_path ?? id)}`, "asset hash does not match the manifest", { expected: declared || "sha256", actual }));
      }
      if (Number(asset.size) !== bytes.length) {
        blockingErrors.push(issue("BACKUP_ASSET_HASH_MISMATCH", `assets/${String(asset.relative_path ?? id)}`, "asset size does not match the manifest", { expected: String(asset.size ?? ""), actual: String(bytes.length) }));
      }
      if (index >= maxAssets) break;
    }
  }

  // F03: old schemas are migrated, not treated as corrupt.
  const migrationSteps = Math.max(0, targetSchema - (schema as number));
  if (migrationSteps > 0) {
    repairs.unshift(repair("BACKUP_SCHEMA_MIGRATION", "meta.schema", "migrate", migrationSteps));
    warnings.push({ code: "BACKUP_SCHEMA_MIGRATION", path: "meta.schema", message: `Schema v${schema} will be migrated to v${targetSchema}` });
  }
  if (value.includesKeys !== true) warnings.push({ code: "BACKUP_KEYS_OMITTED", path: "meta.includesKeys", message: "API keys are not included in this backup" });
  if (assets.length) warnings.push({ code: "BACKUP_ASSET_JOURNAL_REQUIRED", path: "assets", message: `${assets.length} asset payload(s) will be journaled before restore` });

  return {
    blockingErrors,
    repairs,
    warnings,
    migrationSteps,
    migratable: (schema as number) <= targetSchema && blockingErrors.length === 0,
    rows,
  };
}

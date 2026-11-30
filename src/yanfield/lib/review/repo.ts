import { all, get, nowIso, parseJson, run, toJson, type Row } from "@/lib/db";
import { uid } from "@/lib/ui/cn";
import type { AuditFinding, AuditReport, ProvenanceManifest, ReaderComment } from "@/lib/types";

const s = (value: unknown, fallback = ""): string => typeof value === "string" ? value : value == null ? fallback : String(value);

function patchRow(table: string, id: string, columns: Record<string, string>, data: Record<string, unknown>, jsonKeys: string[] = []): void {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(columns)) {
    let value = data[key];
    if (value === undefined) continue;
    if (jsonKeys.includes(key) && value !== null && typeof value !== "string") value = toJson(value);
    sets.push(`"${column}" = ?`);
    values.push(value);
  }
  if (!sets.length) return;
  sets.push("updated_at = ?");
  values.push(nowIso(), id);
  run(`UPDATE ${table} SET ${sets.join(",")} WHERE id = ?`, values);
}

function auditFromRow(row: Row): AuditReport {
  return {
    id: s(row.id), novelId: s(row.novel_id), chapterId: row.chapter_id ? s(row.chapter_id) : null,
    title: s(row.title), status: s(row.status, "running") as AuditReport["status"], source: s(row.source, "rules") as AuditReport["source"],
    summary: s(row.summary), findings: parseJson<AuditFinding[]>(row.findings, []), provider: s(row.provider), model: s(row.model),
    inputFingerprint: s(row.input_fingerprint), error: s(row.error), createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}
function provenanceFromRow(row: Row): ProvenanceManifest {
  return {
    id: s(row.id), novelId: s(row.novel_id), chapterId: s(row.chapter_id), versionId: row.version_id ? s(row.version_id) : null,
    sequence: Number(row.sequence), contentHash: s(row.content_hash), previousHash: row.previous_hash ? s(row.previous_hash) : null,
    manifestHash: s(row.manifest_hash), manifest: parseJson<ProvenanceManifest["manifest"]>(row.manifest, {} as ProvenanceManifest["manifest"]),
    contentText: s(row.content_text), createdAt: s(row.created_at),
  };
}
function commentFromRow(row: Row): ReaderComment {
  return {
    id: s(row.id), novelId: s(row.novel_id), chapterId: s(row.chapter_id), parentId: row.parent_id ? s(row.parent_id) : null,
    startOffset: Number(row.start_offset), endOffset: Number(row.end_offset), quote: s(row.quote), body: s(row.body), authorName: s(row.author_name),
    externalId: row.external_id ? s(row.external_id) : null, contentHash: s(row.content_hash), anchorState: s(row.anchor_state, "valid") as ReaderComment["anchorState"],
    status: s(row.status, "open") as ReaderComment["status"], createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

const AUDIT_COLS = { chapterId: "chapter_id", title: "title", status: "status", source: "source", summary: "summary", findings: "findings", provider: "provider", model: "model", inputFingerprint: "input_fingerprint", error: "error" };
const COMMENT_COLS = { body: "body", authorName: "author_name", status: "status" };

export function listAuditReports(novelId: string, chapterId?: string): AuditReport[] {
  return (chapterId
    ? all<Row>("SELECT * FROM audit_reports WHERE novel_id = ? AND chapter_id = ? ORDER BY created_at DESC", [novelId, chapterId])
    : all<Row>("SELECT * FROM audit_reports WHERE novel_id = ? ORDER BY created_at DESC", [novelId])).map(auditFromRow);
}
export function getAuditReport(id: string): AuditReport | undefined {
  const row = get<Row>("SELECT * FROM audit_reports WHERE id = ?", [id]);
  return row ? auditFromRow(row) : undefined;
}
export function createAuditReport(input: Omit<AuditReport, "id" | "createdAt" | "updatedAt"> & { id?: string }): AuditReport {
  const now = nowIso();
  const row: AuditReport = { id: input.id ?? uid("audit"), ...input, createdAt: now, updatedAt: now };
  run("INSERT INTO audit_reports (id,novel_id,chapter_id,title,status,source,summary,findings,provider,model,input_fingerprint,error,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [row.id, row.novelId, row.chapterId, row.title, row.status, row.source, row.summary, toJson(row.findings), row.provider, row.model, row.inputFingerprint, row.error, now, now]);
  return row;
}
export function updateAuditReport(id: string, input: Partial<Pick<AuditReport, "chapterId" | "title" | "status" | "source" | "summary" | "findings" | "provider" | "model" | "inputFingerprint" | "error">>): AuditReport {
  patchRow("audit_reports", id, AUDIT_COLS, input as Record<string, unknown>, ["findings"]);
  return getAuditReport(id)!;
}
export function deleteAuditReport(id: string): void { run("DELETE FROM audit_reports WHERE id = ?", [id]); }

export function listProvenanceManifests(novelId: string, chapterId?: string): ProvenanceManifest[] {
  return (chapterId
    ? all<Row>("SELECT * FROM provenance_manifests WHERE novel_id = ? AND chapter_id = ? ORDER BY sequence", [novelId, chapterId])
    : all<Row>("SELECT * FROM provenance_manifests WHERE novel_id = ? ORDER BY chapter_id,sequence", [novelId])).map(provenanceFromRow);
}
export function getProvenanceManifest(id: string): ProvenanceManifest | undefined {
  const row = get<Row>("SELECT * FROM provenance_manifests WHERE id = ?", [id]);
  return row ? provenanceFromRow(row) : undefined;
}
export function createProvenanceManifest(input: Omit<ProvenanceManifest, "id" | "createdAt"> & { id?: string }): ProvenanceManifest {
  const row: ProvenanceManifest = { id: input.id ?? uid("prov"), ...input, createdAt: input.manifest.createdAt };
  run("INSERT INTO provenance_manifests (id,novel_id,chapter_id,version_id,sequence,content_hash,previous_hash,manifest_hash,manifest,content_text,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [row.id, row.novelId, row.chapterId, row.versionId, row.sequence, row.contentHash, row.previousHash, row.manifestHash, toJson(row.manifest), row.contentText, row.createdAt]);
  return row;
}
export function countProvenanceByChapter(chapterId: string): number {
  return Number(get<{ count: number }>("SELECT COUNT(*) AS count FROM provenance_manifests WHERE chapter_id = ?", [chapterId])?.count ?? 0);
}
export function countProvenanceByNovel(novelId: string): number {
  return Number(get<{ count: number }>("SELECT COUNT(*) AS count FROM provenance_manifests WHERE novel_id = ?", [novelId])?.count ?? 0);
}
export function deleteProvenanceManifest(id: string): void { run("DELETE FROM provenance_manifests WHERE id = ?", [id]); }

export function listReaderComments(novelId: string, chapterId?: string): ReaderComment[] {
  return (chapterId
    ? all<Row>("SELECT * FROM reader_comments WHERE novel_id = ? AND chapter_id = ? ORDER BY created_at,rowid", [novelId, chapterId])
    : all<Row>("SELECT * FROM reader_comments WHERE novel_id = ? ORDER BY created_at,rowid", [novelId])).map(commentFromRow);
}
export function getReaderComment(id: string): ReaderComment | undefined {
  const row = get<Row>("SELECT * FROM reader_comments WHERE id = ?", [id]);
  return row ? commentFromRow(row) : undefined;
}
export function getReaderCommentByExternal(novelId: string, externalId: string): ReaderComment | undefined {
  const row = get<Row>("SELECT * FROM reader_comments WHERE novel_id = ? AND external_id = ?", [novelId, externalId]);
  return row ? commentFromRow(row) : undefined;
}
export function createReaderComment(input: Omit<ReaderComment, "id" | "createdAt" | "updatedAt"> & { id?: string }): ReaderComment {
  const now = nowIso();
  const row: ReaderComment = { id: input.id ?? uid("rc"), ...input, createdAt: now, updatedAt: now };
  run("INSERT INTO reader_comments (id,novel_id,chapter_id,parent_id,start_offset,end_offset,quote,body,author_name,external_id,content_hash,anchor_state,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [row.id, row.novelId, row.chapterId, row.parentId, row.startOffset, row.endOffset, row.quote, row.body, row.authorName, row.externalId, row.contentHash, row.anchorState, row.status, now, now]);
  return row;
}
export function updateReaderComment(id: string, input: Partial<Pick<ReaderComment, "body" | "authorName" | "status">>): ReaderComment {
  patchRow("reader_comments", id, COMMENT_COLS, input as Record<string, unknown>);
  return getReaderComment(id)!;
}
export function relocateReaderComment(id: string, input: {
  startOffset: number;
  endOffset: number;
  quote: string;
  contentHash: string;
  anchorState: ReaderComment["anchorState"];
}): ReaderComment {
  run(
    "UPDATE reader_comments SET start_offset = ?, end_offset = ?, quote = ?, content_hash = ?, anchor_state = ?, updated_at = ? WHERE id = ?",
    [input.startOffset, input.endOffset, input.quote, input.contentHash, input.anchorState, nowIso(), id],
  );
  return getReaderComment(id)!;
}
export function deleteReaderComment(id: string): void { run("DELETE FROM reader_comments WHERE id = ?", [id]); }

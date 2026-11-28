/** SQL repository for local RAG chunks/vectors. Vectors are TEXT JSON for backup compatibility. */
import { getDb, nowIso, tx } from "./index";

export interface RagChunkRow {
  id: string;
  novel_id: string;
  chapter_id: string;
  chunk_index: number;
  content: string;
  content_hash: string;
  created_at: string;
  updated_at: string;
}

export interface RagVectorRow {
  chunk_id: string;
  novel_id: string;
  provider_id: string;
  model: string;
  dimension: number;
  vector: string;
  created_at: string;
  updated_at: string;
  title: string;
  content: string;
  content_hash: string;
  chapter_id: string;
}

export interface RagIndexInput {
  id: string;
  chapterId: string;
  chunkIndex: number;
  content: string;
  contentHash: string;
  vector: number[];
}

export function replaceNovelIndex(novelId: string, providerId: string, model: string, chunks: RagIndexInput[]): void {
  const db = getDb();
  const now = nowIso();
  tx(() => {
    db.prepare("DELETE FROM rag_vectors WHERE novel_id = ?").run(novelId);
    db.prepare("DELETE FROM rag_chunks WHERE novel_id = ?").run(novelId);
    const insertChunk = db.prepare(`INSERT INTO rag_chunks
      (id,novel_id,chapter_id,chunk_index,content,content_hash,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?)`);
    const insertVector = db.prepare(`INSERT INTO rag_vectors
      (chunk_id,novel_id,provider_id,model,dimension,vector,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?)`);
    for (const chunk of chunks) {
      insertChunk.run(chunk.id, novelId, chunk.chapterId, chunk.chunkIndex, chunk.content, chunk.contentHash, now, now);
      insertVector.run(chunk.id, novelId, providerId, model, chunk.vector.length, JSON.stringify(chunk.vector), now, now);
    }
  });
}

export function listVectorRows(novelId: string, providerId: string, model: string): RagVectorRow[] {
  return getDb().prepare(`SELECT v.*, ch.title, c.content, c.content_hash, c.chapter_id
    FROM rag_vectors v JOIN rag_chunks c ON c.id = v.chunk_id
    JOIN chapters ch ON ch.id = c.chapter_id
    WHERE v.novel_id = ? AND v.provider_id = ? AND v.model = ?
    ORDER BY c.chapter_id, c.chunk_index`).all(novelId, providerId, model) as unknown as RagVectorRow[];
}

export function ragStatus(novelId: string): { chunks: number; vectors: number; models: Array<{ providerId: string; model: string; dimension: number; count: number }>; lastIndexedAt: string | null } {
  const db = getDb();
  const chunks = Number((db.prepare("SELECT COUNT(*) AS n FROM rag_chunks WHERE novel_id = ?").get(novelId) as { n: number }).n);
  const vectors = Number((db.prepare("SELECT COUNT(*) AS n FROM rag_vectors WHERE novel_id = ?").get(novelId) as { n: number }).n);
  const models = db.prepare(`SELECT provider_id,model,dimension,COUNT(*) AS count FROM rag_vectors
    WHERE novel_id = ? GROUP BY provider_id,model,dimension ORDER BY count DESC`).all(novelId) as unknown as Array<{ provider_id: string; model: string; dimension: number; count: number }>;
  const last = db.prepare("SELECT MAX(updated_at) AS at FROM rag_chunks WHERE novel_id = ?").get(novelId) as { at: string | null };
  return {
    chunks, vectors, lastIndexedAt: last.at,
    models: models.map((row) => ({ providerId: row.provider_id, model: row.model, dimension: row.dimension, count: Number(row.count) })),
  };
}

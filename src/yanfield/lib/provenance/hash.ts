import { createHash } from "node:crypto";
import { countWords, stripHtml } from "@/lib/ui/cn";
import type { ProvenanceManifest, ProvenanceManifestData } from "@/lib/types";

export function normalizeManuscript(html: string): string {
  const withoutNonText = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|embed|svg|math)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  return stripHtml(withoutNonText).replace(/\r\n?/g, "\n").normalize("NFC").trim();
}

export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function buildProvenanceManifest(input: {
  novelId: string;
  chapterId: string;
  chapterTitle: string;
  versionId: string | null;
  sequence: number;
  previousHash: string | null;
  contentHtml: string;
  sourceUpdatedAt: string;
  createdAt?: string;
}): { text: string; wordCount: number; manifest: ProvenanceManifestData; manifestHash: string } {
  const text = normalizeManuscript(input.contentHtml);
  const manifest: ProvenanceManifestData = {
    version: 1,
    canonicalization: "yanfield-text-v1",
    hashAlgorithm: "SHA-256",
    novelId: input.novelId,
    chapterId: input.chapterId,
    chapterTitle: input.chapterTitle,
    versionId: input.versionId,
    sequence: input.sequence,
    contentHash: sha256(text),
    previousHash: input.previousHash,
    createdAt: input.createdAt ?? new Date().toISOString(),
    sourceUpdatedAt: input.sourceUpdatedAt,
    wordCount: countWords(text),
  };
  return { text, wordCount: manifest.wordCount, manifest, manifestHash: hashManifest(manifest) };
}

export function hashManifest(manifest: ProvenanceManifestData): string {
  return sha256(JSON.stringify({
    version: manifest.version,
    canonicalization: manifest.canonicalization,
    hashAlgorithm: manifest.hashAlgorithm,
    novelId: manifest.novelId,
    chapterId: manifest.chapterId,
    chapterTitle: manifest.chapterTitle,
    versionId: manifest.versionId,
    sequence: manifest.sequence,
    contentHash: manifest.contentHash,
    previousHash: manifest.previousHash,
    createdAt: manifest.createdAt,
    sourceUpdatedAt: manifest.sourceUpdatedAt,
    wordCount: manifest.wordCount,
  }));
}

export function verifyProvenanceChain(entries: ProvenanceManifest[]): { valid: boolean; brokenAt?: number } {
  const ordered = [...entries].sort((a, b) => a.sequence - b.sequence);
  let previousHash: string | null = null;
  let expectedSequence = 1;
  for (const entry of ordered) {
    if (entry.sequence !== expectedSequence || entry.previousHash !== previousHash || entry.manifestHash !== hashManifest(entry.manifest)) {
      return { valid: false, brokenAt: entry.sequence };
    }
    const canonical = entry.contentText.replace(/\r\n?/g, "\n").normalize("NFC");
    if (entry.manifest.canonicalization !== "yanfield-text-v1" || entry.manifest.hashAlgorithm !== "SHA-256"
      || !/^[a-f0-9]{64}$/.test(entry.contentHash) || entry.manifest.contentHash !== entry.contentHash
      || sha256(entry.contentText) !== entry.contentHash || canonical !== entry.contentText
      || entry.manifest.wordCount !== countWords(entry.contentText)
      || !Number.isFinite(Date.parse(entry.manifest.createdAt)) || !Number.isFinite(Date.parse(entry.manifest.sourceUpdatedAt))) {
      return { valid: false, brokenAt: entry.sequence };
    }
    previousHash = entry.manifestHash;
    expectedSequence += 1;
  }
  return { valid: true };
}

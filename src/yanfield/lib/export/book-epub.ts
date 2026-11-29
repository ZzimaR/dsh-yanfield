import { createHash } from "node:crypto";
import { createEpub, type EpubVolume } from "./epub";
import { htmlToSafeXhtml } from "./xhtml";

export interface EpubBookVolume {
  title: string;
  chapters: Array<{ id: string; title: string; contentHtml: string }>;
}

export interface EpubBookInput {
  id: string;
  title: string;
  author: string;
  language: string;
  uiLocale?: "zh" | "en";
  identifier?: string;
  modified?: string;
  description?: string;
  volumes: EpubBookVolume[];
}

export function createBookEpub(input: EpubBookInput): Buffer {
  if (!input.id || !input.title.trim()) throw new Error("EPUB 作品信息无效");
  const volumes: EpubVolume[] = input.volumes
    .map((volume) => ({
      title: volume.title,
      chapters: volume.chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        contentXhtml: htmlToSafeXhtml(chapter.contentHtml),
      })),
    }))
    .filter((volume) => volume.chapters.length > 0);
  return createEpub({
    title: input.title,
    creator: input.author.trim() || (input.uiLocale === "zh" ? "佚名" : "Unknown"),
    language: input.language,
    uiLocale: input.uiLocale,
    identifier: input.identifier ?? `urn:yanfield:${createHash("sha256").update(input.id).digest("hex")}`,
    modified: input.modified,
    description: input.description,
    volumes,
  });
}

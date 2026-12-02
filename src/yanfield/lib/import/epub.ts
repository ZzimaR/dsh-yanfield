/** EPUB 基础纯文本提取：container.xml → OPF manifest/spine → XHTML 文本。 */

import { readZipArchive } from "./archive";
import { decodeXmlText } from "./encoding";
import { htmlToImportedText } from "./html";
import { MAX_IMPORT_CHAPTERS, MAX_IMPORT_TITLE } from "./limits";
import { ImportError, type ImportPreviewChapter, type ImportWarning } from "./types";
import { decodeXmlEntities, prepareXml, xmlAttribute } from "./xml";

interface ManifestItem {
  href: string;
  mediaType: string;
}

function resolveArchivePath(baseDir: string, href: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("/") || href.includes("\\") || href.includes("\0")) {
    throw new ImportError("EPUB 资源路径不安全", "IMPORT_EPUB_INVALID");
  }
  const segments = `${baseDir ? `${baseDir}/` : ""}${decodeURIComponent(href)}`.split("/");
  const output: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!output.length) throw new ImportError("EPUB 资源路径越界", "IMPORT_EPUB_INVALID");
      output.pop();
      continue;
    }
    output.push(segment);
  }
  if (!output.length) throw new ImportError("EPUB 资源路径为空", "IMPORT_EPUB_INVALID");
  return output.join("/");
}

function titleOfXhtml(html: string): string | null {
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  if (title?.trim()) return decodeXmlEntities(title.replace(/<[^>]+>/g, "")).trim().slice(0, MAX_IMPORT_TITLE);
  const heading = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html)?.[1];
  if (heading?.trim()) return decodeXmlEntities(heading.replace(/<[^>]+>/g, "")).trim().slice(0, MAX_IMPORT_TITLE);
  return null;
}

export function parseEpub(bytes: Uint8Array): { chapters: ImportPreviewChapter[]; warnings: ImportWarning[] } {
  const archive = readZipArchive(bytes, {
    allow: (name) => name === "META-INF/container.xml" || /\.(?:opf|xhtml|html|htm)$/i.test(name),
    warnUnsupported: false,
  });
  const byName = new Map(archive.entries.map((entry) => [entry.name, entry]));
  const container = byName.get("META-INF/container.xml");
  if (!container) throw new ImportError("EPUB 缺少 META-INF/container.xml", "IMPORT_EPUB_INVALID");
  const containerXml = prepareXml(decodeXmlText(container.bytes));
  const rootfileTag = /<rootfile\b[^>]*>/i.exec(containerXml)?.[0];
  const opfPath = rootfileTag ? xmlAttribute(rootfileTag, "full-path") : undefined;
  if (!opfPath) throw new ImportError("EPUB 没有 rootfile", "IMPORT_EPUB_INVALID");
  const opfEntry = byName.get(opfPath);
  if (!opfEntry) throw new ImportError("EPUB 的 OPF 不存在", "IMPORT_EPUB_INVALID");
  const opfXml = prepareXml(decodeXmlText(opfEntry.bytes));
  const opfDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";

  const manifest = new Map<string, ManifestItem>();
  for (const tag of opfXml.match(/<item\b[^>]*>/gi) ?? []) {
    const id = xmlAttribute(tag, "id");
    const href = xmlAttribute(tag, "href");
    const mediaType = xmlAttribute(tag, "media-type") ?? "";
    if (id && href) manifest.set(id, { href, mediaType });
  }

  const warnings: ImportWarning[] = [];
  const chapters: ImportPreviewChapter[] = [];
  for (const tag of opfXml.match(/<itemref\b[^>]*>/gi) ?? []) {
    const idref = xmlAttribute(tag, "idref");
    const linear = xmlAttribute(tag, "linear");
    if (linear?.toLowerCase() === "no") {
      warnings.push({ code: "IMPORT_EPUB_NON_LINEAR_SKIPPED", message: "已跳过 EPUB 非主线章节" });
      continue;
    }
    const item = idref ? manifest.get(idref) : undefined;
    if (!item) {
      warnings.push({ code: "IMPORT_EPUB_MISSING_ITEM", message: "EPUB spine 引用了不存在的 manifest 项" });
      continue;
    }
    if (!/xhtml|html/i.test(item.mediaType)) continue;
    const entryPath = resolveArchivePath(opfDir, item.href);
    const entry = byName.get(entryPath);
    if (!entry) {
      warnings.push({ code: "IMPORT_EPUB_MISSING_ITEM", message: "EPUB 正文章节文件不存在", sourcePath: entryPath });
      continue;
    }
    let html: string;
    try {
      html = prepareXml(decodeXmlText(entry.bytes));
    } catch {
      warnings.push({ code: "IMPORT_EPUB_INVALID_XHTML", message: "EPUB 正文章节不是有效 UTF-8", sourcePath: entryPath });
      continue;
    }
    const content = htmlToImportedText(html);
    if (!content) continue;
    const title = titleOfXhtml(html) || `第 ${chapters.length + 1} 章`;
    chapters.push({ title, content, sourcePath: entryPath });
    if (chapters.length > MAX_IMPORT_CHAPTERS) {
      throw new ImportError(`章节数超过上限（${MAX_IMPORT_CHAPTERS}），请拆分文件后导入`, "IMPORT_TOO_MANY_CHAPTERS");
    }
  }
  if (!chapters.length) throw new ImportError("EPUB 没有可导入的正文", "IMPORT_EMPTY");
  return { chapters, warnings };
}

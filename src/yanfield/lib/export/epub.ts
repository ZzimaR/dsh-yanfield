import { createZip } from "./zip";

export interface EpubChapter {
  id: string;
  title: string;
  /** Sanitized XHTML fragment, not a full document. */
  contentXhtml: string;
}

export interface EpubVolume {
  title: string;
  chapters: EpubChapter[];
}

export interface EpubDocument {
  title: string;
  creator: string;
  language: string;
  uiLocale?: "zh" | "en";
  identifier: string;
  description?: string;
  modified?: string;
  volumes: EpubVolume[];
}

export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function languageTag(language: EpubDocument["language"]): string {
  return language || "und";
}

function chapterFiles(document: EpubDocument): Array<{ volume: number; chapter: number; file: string; item: EpubChapter }> {
  const files: Array<{ volume: number; chapter: number; file: string; item: EpubChapter }> = [];
  let sequence = 0;
  for (let volume = 0; volume < document.volumes.length; volume++) {
    for (let chapter = 0; chapter < document.volumes[volume].chapters.length; chapter++) {
      const item = document.volumes[volume].chapters[chapter];
      files.push({ volume, chapter, file: `chapter-${String(++sequence).padStart(4, "0")}.xhtml`, item });
    }
  }
  return files;
}

function navigation(document: EpubDocument, files: ReturnType<typeof chapterFiles>): string {
  const groups = document.volumes.map((volume, volumeIndex) => {
    const entries = files.filter((file) => file.volume === volumeIndex).map((file) =>
      `          <li><a href="${file.file}">${escapeXml(file.item.title)}</a></li>`,
    ).join("\n");
    return volume.title
      ? `        <li><span>${escapeXml(volume.title)}</span>\n          <ol>\n${entries}\n          </ol>\n        </li>`
      : entries;
  }).filter(Boolean).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${languageTag(document.language)}" lang="${languageTag(document.language)}">
  <head><meta charset="UTF-8" /><title>${escapeXml(document.title)}</title><link rel="stylesheet" type="text/css" href="style.css" /></head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>${document.uiLocale === "zh" ? "目录" : "Contents"}</h1>
      <ol>
${groups}
      </ol>
    </nav>
  </body>
</html>`;
}

function ncx(document: EpubDocument, files: ReturnType<typeof chapterFiles>): string {
  const points = files.map((file, index) => `    <navPoint id="nav-${index + 1}" playOrder="${index + 1}"><navLabel><text>${escapeXml(file.item.title)}</text></navLabel><content src="${file.file}" /></navPoint>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="${escapeXml(document.identifier)}" /><meta name="dtb:depth" content="2" /><meta name="dtb:totalPageCount" content="0" /><meta name="dtb:maxPageNumber" content="0" /></head>
  <docTitle><text>${escapeXml(document.title)}</text></docTitle>
  <docAuthor><text>${escapeXml(document.creator)}</text></docAuthor>
  <navMap>
${points}
  </navMap>
</ncx>`;
}

function packageDocument(document: EpubDocument, files: ReturnType<typeof chapterFiles>): string {
  const manifest = files.map((file, index) => `    <item id="chapter-${index + 1}" href="${file.file}" media-type="application/xhtml+xml" />`).join("\n");
  const spine = files.map((_, index) => `    <itemref idref="chapter-${index + 1}" />`).join("\n");
  const description = document.description?.trim() ? `\n    <dc:description>${escapeXml(document.description.trim())}</dc:description>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${languageTag(document.language)}" prefix="dcterms: http://purl.org/dc/terms/">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">${escapeXml(document.identifier)}</dc:identifier>
    <dc:title>${escapeXml(document.title)}</dc:title>
    <dc:language>${languageTag(document.language)}</dc:language>
    <dc:creator>${escapeXml(document.creator)}</dc:creator>${description}
    <meta property="dcterms:modified">${escapeXml(document.modified ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z"))}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />
    <item id="css" href="style.css" media-type="text/css" />
${manifest}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`;
}

function chapterDocument(document: EpubDocument, volume: EpubVolume, item: EpubChapter): string {
  const volumeHeading = volume.title ? `      <p class="volume">${escapeXml(volume.title)}</p>\n` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${languageTag(document.language)}" lang="${languageTag(document.language)}">
  <head><meta charset="UTF-8" /><title>${escapeXml(item.title)}</title><link rel="stylesheet" type="text/css" href="style.css" /></head>
  <body>
    <section class="chapter">
${volumeHeading}      <h1>${escapeXml(item.title)}</h1>
${item.contentXhtml}
    </section>
  </body>
</html>`;
}

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" /></rootfiles>
</container>`;

const STYLE = `body { font-family: serif; line-height: 1.65; margin: 5%; }
h1 { line-height: 1.25; margin: 1.2em 0; }
.volume { font-style: italic; opacity: 0.75; }
p { margin: 0.85em 0; text-indent: 1.5em; }
blockquote { margin: 1em 1.5em; font-style: italic; }
pre { white-space: pre-wrap; font-family: monospace; }
nav ol { list-style: none; padding-left: 1.2em; }
a { color: inherit; text-decoration: none; }`;

export function createEpub(document: EpubDocument): Buffer {
  if (!document.title.trim() || !document.identifier.trim() || document.creator.length > 500 || !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(document.language)) throw new Error("EPUB 元数据无效");
  const files = chapterFiles(document);
  if (!files.length || files.length > 2000) throw new Error("EPUB 章节数量无效");
  const entries = [
    { name: "mimetype", data: "application/epub+zip", compress: false },
    { name: "META-INF/container.xml", data: CONTAINER },
    { name: "OEBPS/content.opf", data: packageDocument(document, files) },
    { name: "OEBPS/nav.xhtml", data: navigation(document, files) },
    { name: "OEBPS/toc.ncx", data: ncx(document, files) },
    { name: "OEBPS/style.css", data: STYLE },
    ...files.map((file) => ({ name: `OEBPS/${file.file}`, data: chapterDocument(document, document.volumes[file.volume], file.item) })),
  ];
  return createZip(entries);
}

import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { zipSync, gzipSync, strToU8 } from "fflate";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-import-formats-"));

function zip(files) {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])), { level: 6 }));
}

try {
  const outfile = path.join(dir, "import-formats.cjs");
  await build({
    stdin: {
      contents: [
        'export * from "@/lib/import/encoding"',
        'export * from "@/lib/import/natural-sort"',
        'export * from "@/lib/import/archive"',
        'export * from "@/lib/import/docx"',
        'export * from "@/lib/import/epub"',
        'export * from "@/lib/import/manuscript"',
        'export * from "@/lib/import/html"',
        'export * from "@/lib/import/preview"',
        'export * from "@/lib/import/xml"',
        'export * from "@/lib/import/types"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "import-formats-entry.ts",
    },
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  });
  const {
    decodeImportText,
    compareNatural,
    readZipArchive,
    gunzipManuscript,
    parseDocx,
    parseEpub,
    parseManuscriptText,
    sanitizeImportedHtml,
    buildImportPreview,
    prepareXml,
    ImportError,
  } = await import(pathToFileURL(outfile).href);

  // I01: encoding.
  assert.equal(decodeImportText(Buffer.from([0xef, 0xbb, 0xbf, 0xe4, 0xbd, 0xa0, 0xe5, 0xa5, 0xbd])).text, "你好");
  assert.equal(decodeImportText(Buffer.from([0xff, 0xfe, 0x60, 0x4f, 0x7d, 0x59])).text, "你好");
  assert.equal(decodeImportText(Buffer.from([0xc4, 0xe3, 0xba, 0xc3])).encoding, "gb18030");
  assert.throws(() => decodeImportText(Buffer.from([0x00, 0x01])), (error) => error instanceof ImportError && error.code === "IMPORT_BINARY_CONTENT");

  // I02: natural sort.
  assert.deepEqual(["10", "2", "1"].sort(compareNatural), ["1", "2", "10"]);
  assert.ok(compareNatural("第二章", "第十章") < 0);
  assert.ok(compareNatural("第2章", "第10章") < 0);

  // I03: zip security + wrapper/volume detection.
  const archive = readZipArchive(zip({
    "book/第一卷/第二章.txt": "第二章",
    "book/第一卷/第十章.txt": "第十章",
    "__MACOSX/._junk": "junk",
  }), { allow: (name) => name.endsWith(".txt") });
  assert.equal(archive.entries.length, 2);
  assert.ok(archive.warnings.some((item) => item.code === "IMPORT_IGNORED_SYSTEM_FILE"));
  assert.throws(() => readZipArchive(zip({ "../evil.txt": "x" })), (error) => error instanceof ImportError && error.code === "IMPORT_ARCHIVE_UNSAFE");
  assert.throws(() => readZipArchive(zip({ "/abs.txt": "x" })), (error) => error instanceof ImportError && error.code === "IMPORT_ARCHIVE_UNSAFE");
  assert.throws(() => readZipArchive(zip({ "A.txt": "x", "a.txt": "y" })), (error) => error instanceof ImportError && error.code === "IMPORT_ARCHIVE_UNSAFE");
  assert.throws(() => readZipArchive(zip({ "a\\b.txt": "x" })), (error) => error instanceof ImportError && error.code === "IMPORT_ARCHIVE_UNSAFE");
  assert.throws(() => readZipArchive(zip({ "a/../b.txt": "x" })), (error) => error instanceof ImportError && error.code === "IMPORT_ARCHIVE_UNSAFE");
  assert.throws(() => readZipArchive(zip({ [`${"a".repeat(241)}.txt`]: "x" })), (error) => error instanceof ImportError && error.code === "IMPORT_ARCHIVE_UNSAFE");
  assert.throws(() => readZipArchive(zip({ "huge.txt": "x".repeat(70 * 1024) }), { allow: () => true }), (error) => error instanceof ImportError && error.code === "IMPORT_ZIP_BOMB");
  // 压缩比护栏只对 >=64KiB 的条目生效，轻量 XML/小文本不应被误杀。
  const smallRatio = readZipArchive(zip({ "small.txt": "x".repeat(10 * 1024) }), { allow: () => true });
  assert.equal(smallRatio.entries.length, 1);
  assert.throws(() => gunzipManuscript(Buffer.from("not gzip")), (error) => error instanceof ImportError && error.code === "IMPORT_UNSUPPORTED_FORMAT");
  const gzText = "第一章 风起\n内容一\n\n第二章 雨落\n内容二";
  assert.equal(new TextDecoder().decode(gunzipManuscript(gzipSync(strToU8(gzText)))), gzText);
  const tarLike = new Uint8Array(512);
  tarLike.set(strToU8("ustar"), 257);
  assert.throws(() => gunzipManuscript(gzipSync(tarLike)), (error) => error instanceof ImportError && error.code === "IMPORT_UNSUPPORTED_FORMAT");

  // I04: manuscript / Markdown.
  const md = parseManuscriptText("# 第一卷\n\n## 第一章 风起\n内容一\n\n## 第二章 雨落\n内容二", { format: "md", fileName: "book.md" });
  assert.deepEqual(md.map((chapter) => chapter.volumeTitle), ["第一卷", "第一卷"]);
  const single = parseManuscriptText("## 第一章\n内容一\n\n## 第二章\n内容二", { format: "md", fileName: "book.md" });
  assert.deepEqual(single.map((chapter) => chapter.volumeTitle), [undefined, undefined]);
  assert.throws(() => parseManuscriptText("正文", { format: "txt", fileName: "a.txt", regex: "[" }), (error) => error instanceof ImportError && error.code === "IMPORT_INVALID_REGEX");

  // I05: HTML sanitize / XML DOCTYPE.
  const clean = sanitizeImportedHtml('<p>hello<img src="https://x.test/a.png"><script>alert(1)</script><iframe src="x"></iframe><style>p{}</style><svg><text>svg</text></svg><link rel="stylesheet" href="https://x.test/a.css"><a href="https://x.test" onclick="x()">link</a></p>');
  assert.ok(clean.includes("hello"));
  assert.ok(clean.includes("link"));
  assert.ok(!/(<img|<script|<iframe|<style|<svg|<link|href=|onclick=|https?:)/i.test(clean));
  assert.ok(prepareXml('<!DOCTYPE html><html><body>ok</body></html>').includes("ok"));
  assert.throws(() => prepareXml('<!DOCTYPE html [<!ENTITY x "y">]><html/>'), (error) => error instanceof ImportError && error.code === "IMPORT_XML_UNSAFE");
  assert.throws(() => prepareXml('<!ENTITY x "y"><html/>'), (error) => error instanceof ImportError && error.code === "IMPORT_XML_UNSAFE");

  // I06: DOCX headings.
  const docxXml = `<w:document><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一卷</w:t></w:r></w:p>
    <w:p><w:r><w:t>卷首说明</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>第一章</w:t></w:r></w:p>
    <w:p><w:r><w:t>正文一</w:t></w:r><w:br/><w:r><w:t>换行</w:t></w:r></w:p>
  </w:body></w:document>`;
  const docx = parseDocx(zip({ "word/document.xml": docxXml }), "book.docx");
  const docxChapter = docx.chapters.find((chapter) => chapter.title === "第一章");
  assert.ok(docxChapter);
  assert.equal(docxChapter.volumeTitle, "第一卷");
  assert.ok(docxChapter.content.includes("换行"));

  // I07: EPUB spine order (manifest order is reversed).
  const epub = parseEpub(zip({
    "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
    "OEBPS/content.opf": `<package><manifest>
      <item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
      <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
      </manifest><spine><itemref idref="c1"/><itemref idref="c2" linear="no"/></spine></package>`,
    "OEBPS/c1.xhtml": "<html><head><title>第一章</title></head><body><p>正文一</p></body></html>",
    "OEBPS/c2.xhtml": "<html><head><title>第二章</title></head><body><p>正文二</p></body></html>",
  }));
  assert.equal(epub.chapters.length, 1);
  assert.equal(epub.chapters[0].title, "第一章");
  assert.ok(!epub.chapters[0].content.includes("第一章"));
  assert.ok(epub.warnings.some((item) => item.code === "IMPORT_EPUB_NON_LINEAR_SKIPPED"));

  // I08: preview zip volume mapping.
  const preview = buildImportPreview({
    fileName: "book.zip",
    bytes: zip({
      "book/第一卷/第二章.txt": "内容二",
      "book/第一卷/第十章.txt": "内容十",
      "book/第二卷/第一章.txt": "内容一",
    }),
  });
  assert.equal(preview.format, "zip");
  assert.equal(preview.chapters.length, 3);
  assert.equal(preview.stats.volumes, 2);
  assert.ok(preview.chapters.every((chapter) => chapter.volumeTitle));
  assert.throws(
    () => buildImportPreview({ fileName: "bad.txt", bytes: strToU8("正文"), regex: "[" }),
    (error) => error instanceof ImportError && error.code === "IMPORT_INVALID_REGEX",
  );

  console.log("L2 import formats: ok");
} finally {
  await rm(dir, { recursive: true, force: true });
}

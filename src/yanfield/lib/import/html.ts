/** 导入内容 HTML 净化：剥掉图片、脚本、样式、外链与一切外部资源。 */

import sanitizeHtml from "sanitize-html";
import { decodeXmlEntities } from "./xml";

const HTML_HINT = /<(?:p|div|br|span|strong|em|h[1-6]|ul|ol|li|blockquote)\b[^>]*>/i;

export function looksLikeHtml(text: string): boolean {
  return HTML_HINT.test(text);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 纯文本 → Tiptap 兼容 HTML（空行分段，段内单换行用 <br />） */
export function textToHtml(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  return normalized
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br />")}</p>`)
    .join("");
}

const ALLOWED_TAGS = [
  "p", "h1", "h2", "h3", "br", "strong", "em", "b", "i", "u", "s",
  "blockquote", "ul", "ol", "li", "hr",
];

const NON_TEXT_TAGS = [
  "script", "style", "iframe", "object", "embed", "svg", "math", "link",
  "img", "picture", "video", "audio", "source", "form", "input", "button", "textarea",
  "head", "title", "meta", "noscript", "template",
];

export function sanitizeImportedHtml(input: string): string {
  if (!looksLikeHtml(input)) return textToHtml(input);
  return sanitizeHtml(input.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""), {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {},
    allowedSchemes: [],
    disallowedTagsMode: "discard",
    nonTextTags: NON_TEXT_TAGS,
    parser: { lowerCaseTags: true },
  }).trim();
}

/** XHTML/HTML → 纯文本（保留段落换行），供 EPUB/DOCX 预览使用。 */
export function htmlToImportedText(input: string): string {
  const clean = sanitizeHtml(input, {
    allowedTags: ["p", "div", "br", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "tr", "td", "th"],
    allowedAttributes: {},
    allowedSchemes: [],
    disallowedTagsMode: "discard",
    nonTextTags: NON_TEXT_TAGS,
    parser: { lowerCaseTags: true },
  });
  return decodeXmlEntities(
    clean
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|h[1-6]|li|blockquote|tr|td|th)>/gi, "\n\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

import sanitizeHtml from "sanitize-html";

const ALLOWED_TAGS = [
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code",
  "strong", "em", "b", "i", "u", "s", "sub", "sup", "br", "hr", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "a",
];

/** Conservative server-side sanitizer for manuscript HTML embedded as XHTML. */
export function htmlToSafeXhtml(html: string): string {
  return sanitizeHtml(html.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""), {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: { a: ["href", "title"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { a: ["http", "https", "mailto"] },
    disallowedTagsMode: "discard",
    nonTextTags: ["script", "style", "textarea", "option", "xmp", "noscript", "iframe", "object", "embed", "svg", "math", "template", "form", "input", "button"],
    parser: { lowerCaseTags: true },
  }).trim();
}

import { splitBlocks } from "@/lib/diff/blocks";
import { stripHtml } from "@/lib/ui/cn";
import type { SelectionReference } from "@/lib/editor/selection-reference";

export function escapeProse(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function writerPlainText(output: string, title: string): string {
  const text = output.trim().replace(/^```(?:html|text)?\s*\n([\s\S]*?)\n```$/i, "$1").trim();
  const prose = /^<p(?:\s[^>]*)?>[\s\S]*<\/p>$/i.test(text) ? stripHtml(text) : text;
  const newline = prose.indexOf("\n");
  return title && newline >= 0 && prose.slice(0, newline).trim().replace(/^#{1,6}\s+/, "") === title.trim()
    ? prose.slice(newline + 1).trimStart() : prose;
}

/** A single edit_prose call may never stage a multi-chapter response. */
export function singleChapterText(text: string, title: string, number: number) {
  const lines = text.split("\n")
  const heading = /^\s*(?:#{1,6}\s*)?(?:第\s*(\d+|[一二三四五六七八九十百零〇两]+)\s*[章节回]|chapter\s+(\d+)\b)\s*[.:：、—-]?\s*(.{0,60})$/i
  for (const [index, line] of lines.entries()) {
    const match = heading.exec(line)
    if (!match) continue
    const label = match[3].trim()
    if (index === 0 && +(match[1] ?? match[2]) === number && (!label || label === title)) {
      lines[0] = ""
      continue
    }
    if (!label || label === title || !/[，。！？“”‘’；,.!?]/.test(label)) return null
  }
  return lines.join("\n").trim()
}

/** Map rendered text back to the original HTML for both search and editing. */
export function indexProse(html: string) {
  const offsets: { from: number; to: number }[] = [];
  let text = "";
  let seenBlock = false;
  const add = (value: string, from: number, to: number) => {
    text += value;
    for (let i = 0; i < value.length; i++) offsets.push({ from, to });
  };
  for (const token of html.matchAll(/<[^>]*>|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);|[^<&]+|[<&]/gi)) {
    const [value] = token;
    const from = token.index;
    if (/^<(p|h[1-6]|pre)(?:\s|>)/i.test(value)) {
      if (seenBlock) add("\n", from, from);
      seenBlock = true;
    } else if (/^<br\b/i.test(value)) {
      add("\n", from, from + value.length);
    } else if (!/^<[^>]*>$/.test(value)) {
      const decoded = value.startsWith("&") ? stripHtml(value) || (value === "&nbsp;" || value === "&#160;" ? " " : value) : value;
      if (decoded !== value) add(decoded, from, from + value.length);
      else for (let i = 0; i < value.length; i++) add(value[i], from + i, from + i + 1);
    }
  }
  return { text, offsets }
}

export class ProseEditError extends Error {
  constructor(readonly code: "PATCH_NOT_LOCATED" | "PATCH_STRUCTURE") {
    super(code === "PATCH_NOT_LOCATED"
      ? "局部修改没有匹配到唯一的原文"
      : "局部替换需保持原文分段。续写请用章末追加，插入新段请指定位置。")
  }
}

/** Resolve a selection against the saved manuscript before asking the model to edit it. */
export function prepareProseEdit(html: string, original: string, range?: SelectionReference) {
  return locateExcerpt(indexProse(html), original, range)
}

function locateExcerpt({ text, offsets }: ReturnType<typeof indexProse>, original: string, range?: SelectionReference) {
  const start = range?.from ?? text.indexOf(original);
  if (start < 0 || text.slice(start, range?.to ?? start + original.length) !== original ||
      (!range && text.indexOf(original, start + 1) !== -1)) {
    if (range) throw new Error("选区已变化或无法定位，请重新选择正文")
    throw new ProseEditError("PATCH_NOT_LOCATED")
  }
  let position = start;
  const fragments = original.split("\n").flatMap((line, index) => {
    const spans = offsets.slice(position, position + line.length);
    position += line.length + 1;
    return line.trim() ? [{ id: index + 1, text: line, spans }] : [];
  });
  return {
    fragments: fragments.map(({ id, text }) => ({ id, text })),
    patches: (replacement: ReadonlyMap<number, string>) => fragments.flatMap(({id,text:line,spans}) => {
      const value = replacement.get(id);
      if (value === undefined) return [];
      const revised = value.trim()
        ? line.slice(0, line.length - line.trimStart().length) + value.trim() + line.slice(line.trimEnd().length)
        : "";
      if (line === revised) return [];
      // Preserve formatting for common prefix and suffix by editing just the changed middle.
      let prefix = 0;
      while (prefix < line.length && line[prefix] === revised[prefix]) prefix++;
      let suffix = 0;
      while (suffix < line.length - prefix && suffix < revised.length - prefix &&
        line[line.length - 1 - suffix] === revised[revised.length - 1 - suffix]) suffix++;
      const middle = spans.slice(prefix, line.length - suffix);
      const inserted = escapeProse(revised.slice(prefix, revised.length - suffix));
      if (!middle.length) {
        const at = spans[prefix]?.from ?? spans.at(-1)!.to;
        return [{ from: at, to: at, value: inserted }];
      }
      return middle.map((span,i) => ({ ...span, value: i === 0 ? inserted : "" }));
    }),
  };
}

export function applyProsePatches(html: string, patches: { from: number; to: number; value: string }[]): string {
  // All offsets refer to the same snapshot. Assemble once, even for long passages.
  const pieces: string[] = []
  let end = html.length + 1;
  for (const patch of patches.sort((a,b) => b.from - a.from)) {
    if (patch.to > end || (patch.from === end && patch.from === patch.to)) {
      throw new Error("局部修改范围重叠，请合并后重试");
    }
    pieces.push(html.slice(patch.to, end), patch.value)
    end = patch.from;
  }
  pieces.push(html.slice(0, end))
  return pieces.reverse().join("")
}

export interface ProseEdit {
  original: string;
  replacement: string;
  placement?: "before" | "after";
}

// A quoted paragraph break can be one newline or a blank line. Keep the
// original HTML offsets so empty paragraphs and hard breaks survive the edit.
function normalizeBreaks(text: string) {
  return text.replace(/[\r\n\u2028\u2029]+/g, "\n")
}

function patchIndex(html: string) {
  const { text, offsets } = indexProse(html)
  const normalized = normalizeBreaks(text)
  if (normalized.length === text.length) return { text: normalized, offsets }
  const breaks = /[\r\n\u2028\u2029]/
  return { text: normalized, offsets: offsets.filter((_, i) => !(breaks.test(text[i]) && breaks.test(text[i - 1]))) }
}

/** Apply unique excerpts without changing unrelated manuscript markup. */
export function editProse(html: string, edits: ProseEdit[]): string {
  let index: ReturnType<typeof indexProse> | undefined
  const patches = edits.flatMap(edit => {
    if (/<\/?[a-z][^>]*>/i.test(edit.replacement)) throw new Error("正文小改只接受纯文本，请用段落插入添加新段");
    if (edit.placement) {
      const blocks = splitBlocks(html);
      const matches = blocks.filter(block => /^<p(?:\s|>)/i.test(block.html) && block.text === edit.original);
      if (matches.length !== 1) throw new ProseEditError("PATCH_NOT_LOCATED")
      let offset = 0;
      for (const block of blocks) {
        offset = html.indexOf(block.html, offset);
        if (block === matches[0]) break;
        offset += block.html.length;
      }
      const at = offset + (edit.placement === "after" ? matches[0].html.length : 0);
      const lines = normalizeBreaks(edit.replacement).split("\n").map(line => line.trim()).filter(Boolean)
      // An insertion already keeps its anchor. Request an unambiguous delta
      // instead of silently removing text from a proposed passage.
      const adjacent = edit.placement === "after" ? lines[0] : lines.at(-1)
      if (lines.length > 1 && adjacent === edit.original) throw new Error("插入内容重复了定位段落，请只提交新增段落")
      const value = lines.map(line => `<p>${escapeProse(line)}</p>`).join("");
      if (!value) throw new Error("内容没有变化");
      return [{ from: at, to: at, value }];
    }
    const original = normalizeBreaks(edit.original)
    const lines = normalizeBreaks(edit.replacement).split("\n")
    const excerpt = locateExcerpt(index ??= patchIndex(html), original)
    if (lines.length !== original.split("\n").length || excerpt.fragments.length !== lines.length) {
      throw new ProseEditError("PATCH_STRUCTURE")
    }
    return excerpt.patches(new Map(lines.map((line, i) => [i + 1, line])))
  });
  return applyProsePatches(html, patches);
}

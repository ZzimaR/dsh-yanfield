import type { TrialComment, TrialParagraph } from "@/lib/types";

/**
 * Pure comment relocation. The importer never trusts stored offsets alone:
 * exact range, paragraph fingerprint, normalized unique match, then a bounded
 * fuzzy pass. Ambiguous matches become orphan comments instead of guessing.
 */

export type RelocateMode = "exact" | "paragraph" | "fuzzy" | "orphan";

export interface RelocateResult {
  startOffset: number;
  endOffset: number;
  quote: string;
  anchorState: "valid" | "stale";
  mode: RelocateMode;
}

interface NormalizedText {
  value: string;
  starts: number[];
  ends: number[];
}

interface Candidate {
  startOffset: number;
  endOffset: number;
  score: number;
  context: number;
}

const FUZZY_MIN_QUOTE = 6;
const FUZZY_THRESHOLD = 0.82;

function orphan(): RelocateResult {
  return { startOffset: 0, endOffset: 1, quote: "", anchorState: "stale", mode: "orphan" };
}

function uniqueIndex(text: string, quote: string): number {
  const first = text.indexOf(quote);
  if (first < 0) return -1;
  return text.indexOf(quote, first + Math.max(1, quote.length)) < 0 ? first : -1;
}

export function normalizeParagraph(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ");
}

function normalizedForMatch(value: string): string {
  return value.normalize("NFC").replace(/[\s\p{P}\p{S}]/gu, "");
}

function normalizedWithMap(value: string, baseOffset: number): NormalizedText {
  let normalized = "";
  const starts: number[] = [];
  const ends: number[] = [];
  for (let index = 0; index < value.length;) {
    const codePoint = value.codePointAt(index);
    if (codePoint === undefined) break;
    const char = String.fromCodePoint(codePoint);
    const clean = normalizedForMatch(char);
    if (clean) {
      normalized += clean;
      starts.push(baseOffset + index);
      ends.push(baseOffset + index + char.length);
    }
    index += char.length;
  }
  return { value: normalized, starts, ends };
}

function occurrences(haystack: string, needle: string, limit = 80): number[] {
  if (!needle) return [];
  const found: number[] = [];
  let index = haystack.indexOf(needle);
  while (index >= 0 && found.length < limit) {
    found.push(index);
    index = haystack.indexOf(needle, index + Math.max(1, Math.floor(needle.length / 2)));
  }
  return found;
}

function bigrams(value: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (let index = 0; index < value.length - 1; index += 1) {
    const pair = value.slice(index, index + 2);
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

function dice(left: string, right: string): number {
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) return 0;
  const leftPairs = bigrams(left);
  const rightPairs = bigrams(right);
  let overlap = 0;
  for (const [pair, count] of leftPairs) overlap += Math.min(count, rightPairs.get(pair) ?? 0);
  return (2 * overlap) / ((left.length - 1) + (right.length - 1));
}

function commonSuffix(left: string, right: string): number {
  let count = 0;
  while (count < left.length && count < right.length && left[left.length - 1 - count] === right[right.length - 1 - count]) count += 1;
  return count;
}

function longestCommonSubstringRatio(left: string, right: string): number {
  if (!left.length || !right.length || left.length * right.length > 250_000) return 0;
  let previous = new Uint16Array(right.length + 1);
  let current = new Uint16Array(right.length + 1);
  let best = 0;
  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      current[j] = left[i - 1] === right[j - 1] ? previous[j - 1] + 1 : 0;
      if (current[j] > best) best = current[j];
    }
    [previous, current] = [current, previous];
    current.fill(0);
  }
  return best / left.length;
}

function commonPrefix(left: string, right: string): number {
  let count = 0;
  while (count < left.length && count < right.length && left[count] === right[count]) count += 1;
  return count;
}

function contextScore(text: string, start: number, end: number, prefix?: string, suffix?: string): number {
  const before = normalizedForMatch(text.slice(Math.max(0, start - 120), start));
  const after = normalizedForMatch(text.slice(end, Math.min(text.length, end + 120)));
  const wantedPrefix = normalizedForMatch(prefix ?? "");
  const wantedSuffix = normalizedForMatch(suffix ?? "");
  let total = 0;
  let count = 0;
  if (wantedPrefix) {
    total += commonSuffix(before, wantedPrefix) / wantedPrefix.length;
    count += 1;
  }
  if (wantedSuffix) {
    total += commonPrefix(after, wantedSuffix) / wantedSuffix.length;
    count += 1;
  }
  return count ? total / count : 0;
}

function addCandidate(candidates: Map<string, Candidate>, text: string, start: number, end: number, score: number, comment: TrialComment): void {
  if (start < 0 || end <= start || end > text.length) return;
  const key = `${start}:${end}`;
  const candidate: Candidate = { startOffset: start, endOffset: end, score, context: contextScore(text, start, end, comment.prefix, comment.suffix) };
  const previous = candidates.get(key);
  if (!previous || candidate.score > previous.score || (candidate.score === previous.score && candidate.context > previous.context)) {
    candidates.set(key, candidate);
  }
}

/** Best score wins; overlapping windows of the same occurrence are not ambiguity. */
function chooseCandidate(candidates: Candidate[], text: string): RelocateResult {
  const ordered = [...candidates].sort((a, b) => b.score - a.score || b.context - a.context || a.startOffset - b.startOffset);
  const best = ordered[0];
  if (!best || best.score < FUZZY_THRESHOLD) return orphan();
  const rival = ordered.find((candidate) => {
    const overlap = Math.min(best.endOffset, candidate.endOffset) - Math.max(best.startOffset, candidate.startOffset);
    const minLength = Math.min(best.endOffset - best.startOffset, candidate.endOffset - candidate.startOffset);
    return overlap / Math.max(1, minLength) < 0.75;
  });
  if (rival && best.score - rival.score < 0.015 && Math.abs(best.context - rival.context) < 0.05) return orphan();
  return {
    startOffset: best.startOffset,
    endOffset: best.endOffset,
    quote: text.slice(best.startOffset, best.endOffset),
    anchorState: "stale",
    mode: "fuzzy",
  };
}

function paragraphCandidate(text: string, paragraphs: TrialParagraph[], comment: TrialComment): RelocateResult | null {
  if (!comment.paragraphHash || !comment.quote) return null;
  const matches: RelocateResult[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph.hash !== comment.paragraphHash
      || paragraph.startOffset < 0 || paragraph.endOffset <= paragraph.startOffset || paragraph.endOffset > text.length) continue;
    const block = text.slice(paragraph.startOffset, paragraph.endOffset);
    const local = uniqueIndex(block, comment.quote);
    if (local < 0) continue;
    const startOffset = paragraph.startOffset + local;
    matches.push({
      startOffset,
      endOffset: startOffset + comment.quote.length,
      quote: comment.quote,
      anchorState: "valid",
      mode: "paragraph",
    });
  }
  return matches.length === 1 ? matches[0] : null;
}

export function relocateComment(input: { text: string; paragraphs: TrialParagraph[]; comment: TrialComment }): RelocateResult {
  const { text, paragraphs, comment } = input;
  if (!comment.quote || !text) return orphan();

  if (Number.isInteger(comment.startOffset) && Number.isInteger(comment.endOffset)
    && comment.startOffset >= 0 && comment.endOffset > comment.startOffset
    && comment.endOffset <= text.length && text.slice(comment.startOffset, comment.endOffset) === comment.quote) {
    return {
      startOffset: comment.startOffset,
      endOffset: comment.endOffset,
      quote: comment.quote,
      anchorState: "valid",
      mode: "exact",
    };
  }

  const paragraph = paragraphCandidate(text, paragraphs, comment);
  if (paragraph) return paragraph;

  const quote = normalizedForMatch(comment.quote);
  if (quote.length < 4) return orphan();
  const full = normalizedWithMap(text, 0);
  if (!full.value) return orphan();
  const candidates = new Map<string, Candidate>();

  // A whitespace/punctuation-only edit still gives a unique normalized hit.
  for (const position of occurrences(full.value, quote)) {
    const localStart = position;
    const localEnd = position + quote.length;
    addCandidate(candidates, text, full.starts[localStart], full.ends[localEnd - 1], 1, comment);
  }
  if (candidates.size === 1) {
    const only = [...candidates.values()][0];
    return { startOffset: only.startOffset, endOffset: only.endOffset, quote: text.slice(only.startOffset, only.endOffset), anchorState: "stale", mode: "fuzzy" };
  }
  if (quote.length >= FUZZY_MIN_QUOTE) {
    const anchorLength = Math.min(10, Math.max(4, Math.floor(quote.length / 5)));
    const anchorStarts = [...new Set([
      0,
      Math.max(0, Math.floor(quote.length / 4) - Math.floor(anchorLength / 2)),
      Math.max(0, Math.floor(quote.length / 2) - Math.floor(anchorLength / 2)),
      Math.max(0, Math.floor((quote.length * 3) / 4) - Math.floor(anchorLength / 2)),
      Math.max(0, quote.length - anchorLength),
    ])];
    for (const paragraph of paragraphs) {
      if (paragraph.startOffset < 0 || paragraph.endOffset <= paragraph.startOffset || paragraph.endOffset > text.length) continue;
      const segment = normalizedWithMap(text.slice(paragraph.startOffset, paragraph.endOffset), paragraph.startOffset);
      if (!segment.value) continue;
      const evaluate = (localStart: number) => {
        if (localStart < 0 || localStart >= segment.value.length) return;
        const localEnd = Math.min(segment.value.length, localStart + quote.length);
        const window = segment.value.slice(localStart, localEnd);
        if (window.length < Math.max(4, Math.floor(quote.length * 0.7))) return;
        const score = Math.max(dice(quote, window), longestCommonSubstringRatio(quote, window));
        addCandidate(candidates, text, segment.starts[localStart], segment.ends[localEnd - 1], score, comment);
      };
      evaluate(0);
      for (const anchorStart of anchorStarts) {
        const anchor = quote.slice(anchorStart, anchorStart + anchorLength);
        for (const position of occurrences(segment.value, anchor)) evaluate(position - anchorStart);
      }
    }
  }

  return chooseCandidate([...candidates.values()], text);
}

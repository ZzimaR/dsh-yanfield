import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, queryParam, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import { normalizeManuscript, sha256 } from "@/lib/provenance/hash";
import * as review from "@/lib/review/repo";
import type { ReaderComment } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { parentId: "str|null", startOffset: "num", endOffset: "num", quote: "str", body: "str", authorName: "str", status: "str" } as const;

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  if (!core.getNovel(novelId)) return bad("作品不存在", 404);
  const items = review.listReaderComments(novelId, queryParam(request, "chapterId") || undefined);
  const tree = core.getNovelTree(novelId, true);
  const hashes = new Map((tree ? tree.volumes.flatMap((volume) => volume.chapters).concat(tree.looseChapters) : []).map((chapter) => [chapter.id, sha256(normalizeManuscript(chapter.content))]));
  return ok({ items: items.map((comment) => ({ ...comment, anchorState: hashes.get(comment.chapterId) === comment.contentHash ? "valid" as const : "stale" as const })) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const chapterId = requireString(body, "chapterId", "chapterId");
  const chapter = core.getChapter(chapterId);
  if (!chapter || chapter.novelId !== novelId) return bad("章节不存在或不属于该作品");
  const input = pickFields<ReaderComment>(body, FIELDS);
  const text = normalizeManuscript(chapter.content);
  let quote = input.quote ?? "";
  let startOffset = input.startOffset;
  let endOffset = input.endOffset;
  const overview = !quote.trim();
  if (overview) {
    quote = "";
    startOffset = 0;
    endOffset = 1;
  } else {
    if (startOffset === undefined || endOffset === undefined) {
      const matches: number[] = [];
      let index = text.indexOf(quote);
      while (index >= 0) { matches.push(index); index = text.indexOf(quote, index + Math.max(1, quote.length)) }
      if (matches.length !== 1) return bad("批注引用无法唯一定位");
      startOffset = matches[0];
      endOffset = startOffset + quote.length;
    }
    const from = Number(startOffset);
    const to = Number(endOffset);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > text.length) return bad("批注文本范围无效");
    startOffset = from;
    endOffset = to;
    if (quote !== text.slice(from, to)) return bad("批注引用与正文不匹配");
  }
  if (!input.body?.trim() || input.body.length > 4000) return bad("批注内容不能为空且不能超过 4000 字");
  if (!input.authorName?.trim() || input.authorName.length > 80) return bad("批注者名称无效");
  if (input.status !== undefined && input.status !== "open" && input.status !== "resolved") return bad("批注状态无效");
  if (input.parentId) {
    const parent = review.getReaderComment(input.parentId);
    if (!parent || parent.novelId !== novelId || parent.chapterId !== chapterId || parent.parentId) return bad("父批注不存在或不属于当前章节");
  }
  return ok(review.createReaderComment({
    novelId,
    chapterId,
    parentId: input.parentId ?? null,
    startOffset: startOffset as number,
    endOffset: endOffset as number,
    quote,
    body: input.body.trim(),
    authorName: input.authorName.trim(),
    externalId: null,
    contentHash: overview ? "" : sha256(text),
    anchorState: overview ? "stale" : "valid",
    status: input.status ?? "open",
  }), { status: 201 });
});

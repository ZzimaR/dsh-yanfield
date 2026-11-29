import type { AuditFinding, Chapter, ChapterBlueprint, Character, Foreshadow, StoryArchive, WorldSetting } from "@/lib/types";
import { normalizeManuscript } from "@/lib/provenance/hash";

export interface AuditRuleInput {
  novelId: string;
  chapters: Chapter[];
  blueprints: ChapterBlueprint[];
  archives: StoryArchive[];
  foreshadows: Foreshadow[];
  characters: Character[];
  world: WorldSetting[];
}

function quoteAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 50);
  const end = Math.min(text.length, index + length + 50);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

export function runRuleAudit(input: AuditRuleInput): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const order = new Map(input.chapters.map((chapter, index) => [chapter.id, index + 1]));
  const titles = new Map(input.chapters.map((chapter) => [chapter.id, chapter.title]));
  const add = (finding: Omit<AuditFinding, "id" | "status">) => {
    findings.push({ ...finding, id: `rule-${findings.length + 1}-${finding.code}`, status: "open" });
  };

  for (const archive of input.archives) {
    const chapterId = archive.chapterId;
    for (const conflict of archive.conflicts) {
      add({
        chapterId,
        kind: "continuity",
        code: "archive-conflict",
        params: { topic: conflict.topic, title: archive.chapterTitle || titles.get(chapterId ?? "") || "" },
        severity: "warning",
        confidence: 100,
        title: "档案存在待确认冲突",
        detail: conflict.detail,
        suggestion: "核对相关章节与资料卡，确认哪个版本为作者事实。",
        evidence: [{ sourceId: archive.id, sourceTitle: archive.chapterTitle || titles.get(chapterId ?? "") || "档案", quote: conflict.detail, chapterId: chapterId ?? undefined }],
      });
    }
    if (archive.status === "stale") {
      add({
        chapterId,
        kind: "continuity",
        code: "archive-stale",
        params: { title: archive.chapterTitle || titles.get(chapterId ?? "") || "" },
        severity: "info",
        confidence: 100,
        title: "故事档案已过期",
        detail: "正文在档案生成后发生变化，旧状态可能不再可靠。",
        suggestion: "重新生成本章档案后再继续一致性判断。",
        evidence: [{ sourceId: archive.id, sourceTitle: archive.chapterTitle || "档案", quote: archive.chapterSummary.slice(0, 240), chapterId: chapterId ?? undefined }],
      });
    }
  }

  for (const item of input.foreshadows) {
    const planted = item.plantedChapterId ? order.get(item.plantedChapterId) : undefined;
    const payoff = item.payoffChapterId ? order.get(item.payoffChapterId) : undefined;
    if (item.plantedChapterId && planted === undefined) add({
      chapterId: null, kind: "foreshadow", code: "foreshadow-missing-planted", params: { title: item.title }, severity: "warning", confidence: 100,
      title: "伏笔埋设章节已失效", detail: "伏笔指向的埋设章节不存在。", suggestion: "重新指定埋设章节，或删除无效伏笔。",
      evidence: [{ sourceId: item.id, sourceTitle: item.title, quote: item.description }],
    });
    if (item.payoffChapterId && payoff === undefined) add({
      chapterId: null, kind: "foreshadow", code: "foreshadow-missing-payoff", params: { title: item.title }, severity: "warning", confidence: 100,
      title: "伏笔回收章节已失效", detail: "伏笔指向的回收章节不存在。", suggestion: "重新指定回收章节，或清除失效链接。",
      evidence: [{ sourceId: item.id, sourceTitle: item.title, quote: item.description }],
    });
    if (planted !== undefined && payoff !== undefined && payoff < planted) add({
      chapterId: item.payoffChapterId, kind: "foreshadow", code: "foreshadow-payoff-before-planted", params: { title: item.title }, severity: "critical", confidence: 100,
      title: "伏笔回收早于埋设", detail: "按全书章节顺序，回收发生在埋设之前。", suggestion: "交换章节链接，或调整伏笔状态。",
      evidence: [{ sourceId: item.id, sourceTitle: item.title, quote: item.description, chapterId: item.payoffChapterId ?? undefined }],
    });
    if (item.status === "paid" && !item.payoffChapterId) add({
      chapterId: null, kind: "foreshadow", code: "foreshadow-paid-without-payoff", params: { title: item.title }, severity: "warning", confidence: 100,
      title: "已回收伏笔缺少回收章节", detail: "状态为已回收，但没有指定回收章节。", suggestion: "补充回收章节，或把状态改回推进中。",
      evidence: [{ sourceId: item.id, sourceTitle: item.title, quote: item.description }],
    });
    if (item.status === "advanced" && !item.plantedChapterId) add({
      chapterId: null, kind: "foreshadow", code: "foreshadow-advanced-without-planted", params: { title: item.title }, severity: "warning", confidence: 100,
      title: "推进中伏笔缺少埋设章节", detail: "状态为推进中，但没有指定埋设章节。", suggestion: "补充埋设章节，或把状态改回已埋设。",
      evidence: [{ sourceId: item.id, sourceTitle: item.title, quote: item.description }],
    });
  }

  const revealable = [
    ...input.characters.map((item) => ({ id: item.id, title: item.name, names: [item.name, ...item.aliases], revealAtChapter: item.revealAtChapter, kind: "character" as const })),
    ...input.world.map((item) => ({ id: item.id, title: item.title, names: [item.title], revealAtChapter: item.revealAtChapter, kind: "setting" as const })),
  ];
  for (const chapter of input.chapters) {
    const chapterOrder = order.get(chapter.id)!;
    const text = normalizeManuscript(chapter.content);
    const lower = text.toLowerCase();
    for (const item of revealable) {
      if (item.revealAtChapter === null || item.revealAtChapter <= chapterOrder) continue;
      for (const name of item.names) {
        const index = lower.indexOf(name.toLowerCase());
        if (index < 0 || !name.trim()) continue;
        add({
          chapterId: chapter.id,
          kind: item.kind === "character" ? "spoiler" : "setting",
          code: "reveal-before-chapter",
          params: { title: item.title, name, chapter: chapter.title, chapterOrder, reveal: item.revealAtChapter },
          severity: "warning",
          confidence: 65,
          title: "资料可能在计划揭示章节前出现",
          detail: `“${name}”出现在第 ${chapterOrder} 章，但计划从第 ${item.revealAtChapter} 章开始揭示。`,
          suggestion: "确认这是有意的伏笔，还是需要调整揭示章节/资料设置。",
          evidence: [{ sourceId: item.id, sourceTitle: item.title, quote: quoteAround(text, index, name.length), chapterId: chapter.id }],
        });
        break;
      }
    }
  }
  return findings;
}

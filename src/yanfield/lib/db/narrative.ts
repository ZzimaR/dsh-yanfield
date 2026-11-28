import * as repo from "@/lib/repo";
import { isAiVisibleAtChapter } from "@/lib/ai/context";
import type {
  ChapterBlueprint,
  NarrativeChapter,
  NarrativeForeshadow,
  NarrativeIssue,
  NarrativeOverview,
  ScenePack,
  ScenePackEntry,
  StoryArchive,
} from "@/lib/types";

function normalize(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase();
}

function preview(value: string, max = 500): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function authoredBlueprint(blueprint: ChapterBlueprint): boolean {
  return Boolean(
    blueprint.goal || blueprint.pov || blueprint.conflict || blueprint.emotionalArc ||
    blueprint.plotPoints.length || blueprint.hooks.length || blueprint.scenes.length || blueprint.notes,
  );
}

function intensityOf(chapter: NarrativeChapter): number | null {
  if (!chapter.hasBlueprint || !chapter.suspense || !chapter.twist) return null;
  const tension = { low: 1, medium: 2, high: 3 } as const;
  const target = chapter.targetWords > 0 ? chapter.targetWords : 2500;
  const words = Math.min(2, chapter.wordCount / target * 2);
  const conflicts = Math.min(2, chapter.conflictCount);
  return Math.round((tension[chapter.suspense] + tension[chapter.twist] + words + conflicts) * 10) / 10;
}

export function buildNarrativeOverview(novelId: string): NarrativeOverview {
  const tree = repo.getNovelTree(novelId, false);
  if (!tree) throw new Error("作品不存在");
  const ordered: Array<{ chapter: ReturnType<typeof repo.listChapters>[number]; volumeTitle: string }> = [];
  for (const volume of tree.volumes) {
    for (const chapter of volume.chapters) ordered.push({ chapter, volumeTitle: volume.title });
  }
  for (const chapter of tree.looseChapters) ordered.push({ chapter, volumeTitle: "" });
  const order = new Map(ordered.map(({ chapter }, index) => [chapter.id, index]));
  const title = new Map(ordered.map(({ chapter }) => [chapter.id, chapter.title]));
  const blueprints = new Map(repo.listBlueprints(novelId).map((blueprint) => [blueprint.chapterId, blueprint]));
  const archives = repo.listArchives(novelId);
  const archiveByChapter = new Map<string, StoryArchive>();
  const issues: NarrativeIssue[] = [];
  for (const archive of archives) {
    if (!archive.chapterId || !order.has(archive.chapterId)) {
      issues.push({ code: "orphan-archive", title: archive.chapterTitle, chapterId: archive.chapterId ?? undefined });
      continue;
    }
    if (archiveByChapter.has(archive.chapterId)) {
      issues.push({ code: "duplicate-archive", title: title.get(archive.chapterId) ?? archive.chapterTitle, chapterId: archive.chapterId });
      continue;
    }
    archiveByChapter.set(archive.chapterId, archive);
  }

  const rawForeshadows = repo.listForeshadows(novelId);
  const plantedCounts = new Map<string, number>();
  const payoffCounts = new Map<string, number>();
  const foreshadows: NarrativeForeshadow[] = rawForeshadows.map((item) => {
    const plantedOrder = item.plantedChapterId && order.has(item.plantedChapterId) ? order.get(item.plantedChapterId)! : null;
    const payoffOrder = item.payoffChapterId && order.has(item.payoffChapterId) ? order.get(item.payoffChapterId)! : null;
    if (item.plantedChapterId && plantedOrder === null) issues.push({ code: "missing-planted-chapter", title: item.title, foreshadowId: item.id, chapterId: item.plantedChapterId });
    if (item.payoffChapterId && payoffOrder === null) issues.push({ code: "missing-payoff-chapter", title: item.title, foreshadowId: item.id, chapterId: item.payoffChapterId });
    if (plantedOrder !== null && payoffOrder !== null && payoffOrder < plantedOrder) issues.push({ code: "payoff-before-planted", title: item.title, foreshadowId: item.id });
    if (item.status === "paid" && !item.payoffChapterId) issues.push({ code: "paid-without-payoff", title: item.title, foreshadowId: item.id });
    if (item.status === "advanced" && !item.plantedChapterId) issues.push({ code: "advanced-without-planted", title: item.title, foreshadowId: item.id });
    if (item.plantedChapterId && plantedOrder !== null) plantedCounts.set(item.plantedChapterId, (plantedCounts.get(item.plantedChapterId) ?? 0) + 1);
    if (item.payoffChapterId && payoffOrder !== null) payoffCounts.set(item.payoffChapterId, (payoffCounts.get(item.payoffChapterId) ?? 0) + 1);
    return {
      ...item,
      plantedOrder,
      payoffOrder,
      plantedTitle: item.plantedChapterId ? title.get(item.plantedChapterId) ?? null : null,
      payoffTitle: item.payoffChapterId ? title.get(item.payoffChapterId) ?? null : null,
      span: plantedOrder !== null && payoffOrder !== null && payoffOrder >= plantedOrder ? payoffOrder - plantedOrder : null,
      hasValidEndpoints: (!item.plantedChapterId || plantedOrder !== null) && (!item.payoffChapterId || payoffOrder !== null),
    };
  });

  const chapters: NarrativeChapter[] = ordered.map(({ chapter, volumeTitle }, orderIndex) => {
    const blueprint = blueprints.get(chapter.id);
    const hasBlueprint = blueprint ? authoredBlueprint(blueprint) : false;
    const archive = archiveByChapter.get(chapter.id);
    const value: NarrativeChapter = {
      id: chapter.id,
      title: chapter.title,
      volumeId: chapter.volumeId,
      volumeTitle,
      orderIndex,
      status: chapter.status,
      wordCount: chapter.wordCount,
      targetWords: blueprint?.targetWords ?? 0,
      hasBlueprint,
      sceneCount: blueprint?.scenes.length ?? 0,
      goal: blueprint?.goal ?? "",
      hasConflict: Boolean(blueprint?.conflict),
      suspense: hasBlueprint ? blueprint!.suspense : null,
      twist: hasBlueprint ? blueprint!.twist : null,
      conflictCount: archive?.conflicts.length ?? 0,
      archiveStatus: archive?.status ?? null,
      plantedCount: plantedCounts.get(chapter.id) ?? 0,
      payoffCount: payoffCounts.get(chapter.id) ?? 0,
      intensity: null,
    };
    value.intensity = intensityOf(value);
    return value;
  });
  return { novelId, chapters, foreshadows, issues };
}

function matches(value: string, names: string[], aliases: string[] = []): boolean {
  const normalized = normalize(value);
  return Boolean(normalized) && [names, aliases].some((group) => group.some((name) => normalize(name) === normalized));
}

function priorArchive(archives: StoryArchive[], order: Map<string, number>, currentOrder: number): StoryArchive | undefined {
  return archives
    .filter((archive) => archive.chapterId && order.has(archive.chapterId) && order.get(archive.chapterId)! < currentOrder)
    .sort((a, b) => order.get(a.chapterId!)! - order.get(b.chapterId!)!).at(-1);
}

export function buildScenePack(novelId: string, chapterId: string): ScenePack {
  const chapter = repo.getChapter(chapterId);
  if (!chapter || chapter.novelId !== novelId) throw new Error("章节不属于该作品");
  const tree = repo.getNovelTree(novelId, false);
  if (!tree) throw new Error("作品不存在");
  const ordered: Array<{ id: string; title: string }> = [];
  for (const volume of tree.volumes) for (const item of volume.chapters) ordered.push({ id: item.id, title: item.title });
  for (const item of tree.looseChapters) ordered.push({ id: item.id, title: item.title });
  const order = new Map(ordered.map((item, index) => [item.id, index]));
  const currentOrder = order.get(chapterId)!;
  const chapterIndex = currentOrder + 1;
  const blueprint = repo.listBlueprints(novelId).find((item) => item.chapterId === chapterId);
  const scenes = blueprint?.scenes ?? [];
  const sceneText = normalize([
    blueprint?.goal, blueprint?.conflict, blueprint?.emotionalArc, blueprint?.notes,
    ...scenes.flatMap((scene) => [scene.title, scene.summary, scene.purpose, scene.location, ...scene.characters]),
  ].filter(Boolean).join(" "));
  const requestedCharacters = [...new Set(scenes.flatMap((scene) => scene.characters).map((name) => name.trim()).filter(Boolean))];
  const requestedLocations = [...new Set(scenes.map((scene) => scene.location.trim()).filter(Boolean))];
  const entries: ScenePackEntry[] = [];
  const unresolved: string[] = [];

  const allCharacters = repo.listCharacters(novelId);
  const characters = allCharacters.filter((item) => isAiVisibleAtChapter(item, chapterIndex));
  const previous = priorArchive(repo.listArchives(novelId), order, currentOrder);
  for (const name of requestedCharacters) {
    const character = allCharacters.find((item) => matches(name, [item.name], item.aliases));
    if (!character) { unresolved.push(name); continue; }
    if (!characters.includes(character)) continue;
    if (entries.some((entry) => entry.kind === "character" && entry.id === character.id)) continue;
    const state = previous?.characterStates.find((item) => normalize(item.name) === normalize(character.name));
    entries.push({
      kind: "character", id: character.id, title: character.name,
      summary: preview([character.identity, state?.state, state?.changes, state ? undefined : character.currentState].filter(Boolean).join("；")),
    });
  }

  const allLocations = repo.listLocations(novelId);
  const locations = allLocations.filter((item) => isAiVisibleAtChapter(item, chapterIndex));
  for (const name of requestedLocations) {
    const location = allLocations.find((item) => matches(name, [item.name], item.aliases));
    if (!location) { unresolved.push(name); continue; }
    if (!locations.includes(location)) continue;
    if (entries.some((entry) => entry.kind === "location" && entry.id === location.id)) continue;
    entries.push({ kind: "location", id: location.id, title: location.name, summary: preview([location.summary, location.currentState].filter(Boolean).join("；")) });
  }

  const world = repo.listWorld(novelId).filter((item) => isAiVisibleAtChapter(item, chapterIndex)).filter((item) => {
    if (item.importance === "high") return true;
    const terms = [item.title, ...item.tags].map(normalize).filter((term) => term.length >= 2);
    return terms.some((term) => sceneText.includes(term));
  });
  for (const item of world.slice(0, 8)) {
    entries.push({ kind: "world", id: item.id, title: item.title, summary: preview(item.summary || item.content) });
  }

  const foreshadows = repo.listForeshadows(novelId).filter((item) => {
    if (item.status !== "planted" && item.status !== "advanced") return false;
    if (!item.plantedChapterId) return false;
    const planted = order.get(item.plantedChapterId);
    return planted !== undefined && planted <= currentOrder;
  });
  for (const item of foreshadows.slice(0, 12)) {
    entries.push({ kind: "foreshadow", id: item.id, title: item.title, summary: preview(item.description) });
  }
  if (previous?.chapterSummary) {
    entries.push({ kind: "archive", id: previous.id, title: previous.chapterTitle, summary: preview(previous.chapterSummary) });
  }
  return {
    novelId,
    chapterId,
    chapterTitle: chapter.title,
    goal: blueprint?.goal ?? "",
    conflict: blueprint?.conflict ?? "",
    emotionalArc: blueprint?.emotionalArc ?? "",
    scenes,
    entries: entries.slice(0, 60),
    unresolved: [...new Set(unresolved)],
  };
}

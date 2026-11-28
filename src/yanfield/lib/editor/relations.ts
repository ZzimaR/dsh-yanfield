/** Build a read-only structured relationship graph and chapter-ordered timeline. */
import * as repo from "@/lib/repo";
import type { GraphEdge, GraphIssue, GraphNode, GraphTimelineEntry, NovelGraph } from "@/lib/types";

export function buildNovelGraph(novelId: string): NovelGraph {
  const tree = repo.getNovelTree(novelId, false);
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const issues: GraphIssue[] = [];
  const timeline: GraphTimelineEntry[] = [];
  if (!tree) return { novelId, nodes, edges, timeline, issues };

  const chapters: Array<{ id: string; title: string; volumeTitle: string; order: number }> = [];
  let order = 0;
  for (const volume of tree.volumes) {
    for (const chapter of volume.chapters) {
      order += 1;
      chapters.push({ id: chapter.id, title: chapter.title, volumeTitle: volume.title, order });
      nodes.push({ id: `chapter:${chapter.id}`, kind: "chapter", entityId: chapter.id, label: chapter.title, subtitle: volume.title, chapterId: chapter.id, orderIndex: order });
    }
  }
  for (const chapter of tree.looseChapters) {
    order += 1;
    chapters.push({ id: chapter.id, title: chapter.title, volumeTitle: "", order });
    nodes.push({ id: `chapter:${chapter.id}`, kind: "chapter", entityId: chapter.id, label: chapter.title, chapterId: chapter.id, orderIndex: order })
  }
  const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const nodeIds = new Set(nodes.map((node) => node.id));

  const characters = repo.listCharacters(novelId);
  for (const character of characters) {
    nodes.push({ id: `character:${character.id}`, kind: "character", entityId: character.id, label: character.name, subtitle: character.identity || character.role })
    nodeIds.add(`character:${character.id}`)
  }
  for (const character of characters) {
    for (const [index, relation] of character.relations.entries()) {
      const targetId = `character:${relation.targetId}`;
      if (!nodeIds.has(targetId)) {
        issues.push({ code: "missing-target", message: `角色「${character.name}」的关系目标已不存在`, sourceId: `character:${character.id}`, sourceTitle: character.name, targetId: relation.targetId })
        continue
      }
      edges.push({ id: `character:${character.id}:${index}`, sourceId: `character:${character.id}`, targetId, kind: "character-relation", label: relation.relation, note: relation.note })
    }
  }

  for (const world of repo.listWorld(novelId)) {
    nodes.push({ id: `world:${world.id}`, kind: "world", entityId: world.id, label: world.title, subtitle: world.summary || world.category })
    nodeIds.add(`world:${world.id}`)
  }
  for (const world of repo.listWorld(novelId)) {
    if (!world.parentId) continue
    const targetId = `world:${world.parentId}`;
    if (!nodeIds.has(targetId)) {
      issues.push({ code: "missing-target", message: `设定「${world.title}」的父设定已不存在`, sourceId: `world:${world.id}`, sourceTitle: world.title, targetId: world.parentId })
      continue
    }
    edges.push({ id: `world-parent:${world.id}`, sourceId: `world:${world.id}`, targetId, kind: "world-parent" })
  }

  for (const location of repo.listLocations(novelId)) {
    nodes.push({ id: `location:${location.id}`, kind: "location", entityId: location.id, label: location.name, subtitle: location.summary || location.kind })
    nodeIds.add(`location:${location.id}`)
  }
  for (const location of repo.listLocations(novelId)) {
    if (!location.parentId) continue
    const targetId = `location:${location.parentId}`;
    if (!nodeIds.has(targetId)) {
      issues.push({ code: "missing-target", message: `地点「${location.name}」的父地点已不存在`, sourceId: `location:${location.id}`, sourceTitle: location.name, targetId: location.parentId })
      continue
    }
    edges.push({ id: `location-parent:${location.id}`, sourceId: `location:${location.id}`, targetId, kind: "location-parent" })
  }

  for (const foreshadow of repo.listForeshadows(novelId)) {
    nodes.push({ id: `foreshadow:${foreshadow.id}`, kind: "foreshadow", entityId: foreshadow.id, label: foreshadow.title, subtitle: foreshadow.description, status: foreshadow.status })
    nodeIds.add(`foreshadow:${foreshadow.id}`)
    for (const [kind, chapterId] of [["foreshadow-planted", foreshadow.plantedChapterId], ["foreshadow-payoff", foreshadow.payoffChapterId]] as const) {
      if (!chapterId) continue
      const targetId = `chapter:${chapterId}`;
      if (!nodeIds.has(targetId)) {
        issues.push({ code: "missing-target", message: `伏笔「${foreshadow.title}」关联的章节已不存在`, sourceId: `foreshadow:${foreshadow.id}`, sourceTitle: foreshadow.title, targetId: chapterId })
        continue
      }
      edges.push({ id: `${kind}:${foreshadow.id}`, sourceId: `foreshadow:${foreshadow.id}`, targetId, kind })
    }
  }

  const seenArchives = new Set<string>();
  for (const archive of repo.listArchives(novelId)) {
    const chapter = archive.chapterId ? chapterById.get(archive.chapterId) : undefined;
    if (!archive.chapterId || !chapter) {
      issues.push({ code: "orphan-archive", message: `档案「${archive.chapterTitle}」未关联有效章节`, sourceId: archive.id, sourceTitle: archive.chapterTitle })
    } else if (seenArchives.has(archive.chapterId)) {
      issues.push({ code: "duplicate-archive", message: `章节「${chapter.title}」存在多份档案`, sourceId: archive.id, sourceTitle: chapter.title, targetId: archive.chapterId })
    }
    if (archive.chapterId) seenArchives.add(archive.chapterId)
    const entries = archive.timeline.length ? archive.timeline : archive.chapterSummary ? [{ storyTime: "", event: archive.chapterSummary }] : []
    entries.forEach((entry, index) => {
      timeline.push({
        id: `${archive.id}:${index}`,
        archiveId: archive.id,
        chapterId: chapter?.id ?? null,
        chapterTitle: chapter?.title || archive.chapterTitle,
        chapterOrder: chapter?.order ?? Number.MAX_SAFE_INTEGER,
        storyTime: entry.storyTime,
        event: entry.event,
        archiveStatus: archive.status,
      })
    })
  }
  timeline.sort((a, b) => a.chapterOrder - b.chapterOrder)
  return { novelId, nodes, edges, timeline, issues };
}

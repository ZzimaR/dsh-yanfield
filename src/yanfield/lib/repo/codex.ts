/**
 * 角色 / 世界观 / 伏笔 / 地点 / 故事档案 仓储
 */
import { all, get, nowIso, numOrNull, parseJson, run, toJson, tx, type Row } from "../db";
import { getBookMemoryDb, hasBookMemoryDb, hasBookWorkspace } from "../memory/db";
import {
  formatCharacterProfileMarkdown,
  formatLocationProfileMarkdown,
  formatWorldProfileMarkdown,
  writeBibleEntityMarkdown,
} from "../memory/disk-writer";
import {
  archiveMemoryEntityIfIndexed,
  getMemoryEntityBaseState,
  upsertMemoryEntity,
  upsertMemoryHook,
} from "../memory/repo";
import type {
  ArchiveStatus,
  Character,
  CharacterRelation,
  CharacterRole,
  Foreshadow,
  ForeshadowStatus,
  ID,
  Location,
  LocationKind,
  MemoryEntityType,
  MemoryHookState,
  StoryArchive,
  WorldCategory,
  WorldImportance,
  WorldSetting,
} from "../types";
import { uid } from "../ui/cn";
import { getChapter } from "./manuscript";
import { b, n, patch, s, type KeptIdentity } from "./shared";

function syncEntityIfMemoryActive(
  novelId: ID,
  entity: {
    id: string;
    type: MemoryEntityType;
    name: string;
    aliases: string[];
    defaultBaseState: Record<string, unknown>;
    createdAt: string;
    updatedAt: string;
  },
  profileMarkdown: string,
): void {
  if (!hasBookWorkspace(novelId)) return;
  const baseState = getMemoryEntityBaseState(novelId, entity.id) ?? entity.defaultBaseState;
  const relPath = writeBibleEntityMarkdown(
    novelId,
    {
      id: entity.id,
      type: entity.type,
      name: entity.name,
      aliases: entity.aliases,
      isArchived: false,
      baseState,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    },
    profileMarkdown,
  );
  if (hasBookMemoryDb(novelId)) {
    upsertMemoryEntity(novelId, {
      id: entity.id,
      type: entity.type,
      name: entity.name,
      aliases: entity.aliases,
      l1DocPath: relPath,
      baseState,
    });
  }
}

function syncForeshadowIfMemoryActive(f: Foreshadow): void {
  if (!hasBookMemoryDb(f.novelId) || !f.plantedChapterId) return;
  const db = getBookMemoryDb(f.novelId);
  const planted = db.prepare("SELECT seq_order FROM chapters WHERE id = ?").get(f.plantedChapterId) as { seq_order: number } | undefined;
  if (!planted) return;
  const stateMap: Record<ForeshadowStatus, MemoryHookState> = {
    planted: "open",
    advanced: "triggered",
    paid: "closed",
    dropped: "abandoned",
  };
  let closedSeqOrder: number | null = null;
  if (f.payoffChapterId) {
    const closedRow = db.prepare("SELECT seq_order FROM chapters WHERE id = ?").get(f.payoffChapterId) as { seq_order: number } | undefined;
    closedSeqOrder = closedRow ? Number(closedRow.seq_order) : null;
  }
  upsertMemoryHook(f.novelId, {
    id: f.id,
    title: f.title,
    description: f.description || f.notes || "",
    plantedChapterId: f.plantedChapterId,
    plantedSeqOrder: Number(planted.seq_order),
    state: stateMap[f.status] ?? "open",
    closedChapterId: f.payoffChapterId,
    closedSeqOrder,
  });
}

/* ============================== 角色 ============================== */

const CHAR_COLS: Record<string, string> = {
  name: "name", aliases: "aliases", role: "role", gender: "gender", age: "age", identity: "identity",
  appearance: "appearance", personality: "personality", goals: "goals", secrets: "secrets", arc: "arc",
  speechStyle: "speech_style", relations: "relations", currentState: "current_state",
  aiVisible: "ai_visible", revealAtChapter: "reveal_at_chapter", tags: "tags", pinned: "pinned",
};

function characterFromRow(r: Row): Character {
  return {
    id: s(r.id),
    novelId: s(r.novel_id),
    name: s(r.name),
    aliases: parseJson<string[]>(r.aliases, []),
    role: s(r.role, "supporting") as CharacterRole,
    gender: s(r.gender),
    age: s(r.age),
    identity: s(r.identity),
    appearance: s(r.appearance),
    personality: s(r.personality),
    goals: s(r.goals),
    secrets: s(r.secrets),
    arc: s(r.arc),
    speechStyle: s(r.speech_style),
    relations: parseJson<CharacterRelation[]>(r.relations, []),
    currentState: s(r.current_state),
    aiVisible: b(r.ai_visible),
    revealAtChapter: numOrNull(r.reveal_at_chapter),
    tags: parseJson<string[]>(r.tags, []),
    pinned: b(r.pinned),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function listCharacters(novelId: ID): Character[] {
  return all<Row>("SELECT * FROM characters WHERE novel_id = ? ORDER BY pinned DESC, created_at", [novelId]).map(characterFromRow);
}

export function getCharacter(id: ID): Character | undefined {
  const row = get<Row>("SELECT * FROM characters WHERE id = ?", [id]);
  return row ? characterFromRow(row) : undefined;
}

export function createCharacter(novelId: ID, input: Partial<Character> & { name: string }, keep?: KeptIdentity): Character {
  const now = nowIso();
  const id = keep?.id ?? uid("char");
  const base: Character = {
    id, novelId, name: input.name, aliases: [], role: "supporting", gender: "", age: "",
    identity: "", appearance: "", personality: "", goals: "", secrets: "", arc: "", speechStyle: "",
    relations: [], currentState: "", aiVisible: true, revealAtChapter: null, tags: [], pinned: false,
    createdAt: now, updatedAt: now,
  };
  const c: Character = { ...base, ...input, id, novelId };
  run(
    `INSERT INTO characters (id,novel_id,name,aliases,role,gender,age,identity,appearance,personality,goals,secrets,arc,speech_style,relations,current_state,ai_visible,reveal_at_chapter,tags,pinned,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [c.id, c.novelId, c.name, toJson(c.aliases), c.role, c.gender, c.age, c.identity, c.appearance, c.personality, c.goals, c.secrets, c.arc, c.speechStyle, toJson(c.relations), c.currentState, c.aiVisible ? 1 : 0, c.revealAtChapter, toJson(c.tags), c.pinned ? 1 : 0, keep?.createdAt ?? now, keep?.updatedAt ?? now],
  );
  const created = keep ? { ...c, createdAt: keep.createdAt, updatedAt: keep.updatedAt } : c;
  syncEntityIfMemoryActive(
    created.novelId,
    {
      id: created.id,
      type: "character",
      name: created.name,
      aliases: created.aliases,
      defaultBaseState: { role: created.role, identity: created.identity, currentState: created.currentState },
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    },
    formatCharacterProfileMarkdown(created),
  );
  return created;
}

export function updateCharacter(id: ID, data: Partial<Character>): Character {
  patch("characters", id, CHAR_COLS, data as Record<string, unknown>, ["aliases", "relations", "tags"]);
  const next = getCharacter(id);
  if (!next) throw new Error(`character not found: ${id}`);
  syncEntityIfMemoryActive(
    next.novelId,
    {
      id: next.id,
      type: "character",
      name: next.name,
      aliases: next.aliases,
      defaultBaseState: { role: next.role, identity: next.identity, currentState: next.currentState },
      createdAt: next.createdAt,
      updatedAt: next.updatedAt,
    },
    formatCharacterProfileMarkdown(next),
  );
  return next;
}

export function deleteCharacter(id: ID): void {
  const existing = getCharacter(id);
  run("DELETE FROM characters WHERE id = ?", [id]);
  if (existing) archiveMemoryEntityIfIndexed(existing.novelId, existing.id);
}

export function reorderCharacters(ids: ID[]): void {
  tx(() => ids.forEach((id, i) => run("UPDATE characters SET pinned = ? WHERE id = ?", [i === 0 ? 1 : 0, id])));
}

/* ============================== 世界观设定 ============================== */

const WORLD_COLS: Record<string, string> = {
  parentId: "parent_id", title: "title", category: "category", importance: "importance", summary: "summary", content: "content",
  tags: "tags", aiVisible: "ai_visible", revealAtChapter: "reveal_at_chapter", orderIndex: "order_index", pinned: "pinned",
};

function worldFromRow(r: Row): WorldSetting {
  return {
    id: s(r.id),
    novelId: s(r.novel_id),
    parentId: r.parent_id ? s(r.parent_id) : null,
    title: s(r.title),
    category: s(r.category, "custom") as WorldCategory,
    importance: (["high", "medium", "low"].includes(s(r.importance)) ? s(r.importance) : "medium") as WorldImportance,
    summary: s(r.summary),
    content: s(r.content),
    tags: parseJson<string[]>(r.tags, []),
    aiVisible: b(r.ai_visible),
    revealAtChapter: numOrNull(r.reveal_at_chapter),
    orderIndex: n(r.order_index),
    pinned: b(r.pinned),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function listWorld(novelId: ID): WorldSetting[] {
  return all<Row>("SELECT * FROM world_settings WHERE novel_id = ? ORDER BY order_index, created_at", [novelId]).map(worldFromRow);
}

export function getWorld(id: ID): WorldSetting | undefined {
  const row = get<Row>("SELECT * FROM world_settings WHERE id = ?", [id]);
  return row ? worldFromRow(row) : undefined;
}

export function createWorld(novelId: ID, input: Partial<WorldSetting> & { title: string }, keep?: KeptIdentity): WorldSetting {
  const now = nowIso();
  const count = n(get<{ c: number }>("SELECT COUNT(*) AS c FROM world_settings WHERE novel_id = ?", [novelId])?.c);
  const id = keep?.id ?? uid("world");
  const base: WorldSetting = {
    id, novelId, parentId: null, title: input.title, category: "custom", importance: "medium", summary: "",
    content: "", tags: [], aiVisible: true, revealAtChapter: null, orderIndex: count, pinned: false,
    createdAt: now, updatedAt: now,
  };
  const w: WorldSetting = { ...base, ...input, id, novelId, orderIndex: input.orderIndex ?? count };
  run(
    `INSERT INTO world_settings (id,novel_id,parent_id,title,category,importance,summary,content,tags,ai_visible,reveal_at_chapter,order_index,pinned,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [w.id, w.novelId, w.parentId, w.title, w.category, w.importance, w.summary, w.content, toJson(w.tags), w.aiVisible ? 1 : 0, w.revealAtChapter, w.orderIndex, w.pinned ? 1 : 0, keep?.createdAt ?? now, keep?.updatedAt ?? now],
  );
  const created = keep ? { ...w, createdAt: keep.createdAt, updatedAt: keep.updatedAt } : w;
  syncEntityIfMemoryActive(
    created.novelId,
    {
      id: created.id,
      type: created.category === "item" ? "item" : "concept",
      name: created.title,
      aliases: [],
      defaultBaseState: { category: created.category, importance: created.importance },
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    },
    formatWorldProfileMarkdown(created),
  );
  return created;
}

export function updateWorld(id: ID, data: Partial<WorldSetting>): WorldSetting {
  patch("world_settings", id, WORLD_COLS, data as Record<string, unknown>, ["tags"]);
  const next = getWorld(id);
  if (!next) throw new Error(`world setting not found: ${id}`);
  syncEntityIfMemoryActive(
    next.novelId,
    {
      id: next.id,
      type: next.category === "item" ? "item" : "concept",
      name: next.title,
      aliases: [],
      defaultBaseState: { category: next.category, importance: next.importance },
      createdAt: next.createdAt,
      updatedAt: next.updatedAt,
    },
    formatWorldProfileMarkdown(next),
  );
  return next;
}

export function deleteWorld(id: ID): void {
  const existing = getWorld(id);
  run("DELETE FROM world_settings WHERE id = ?", [id]);
  if (existing) archiveMemoryEntityIfIndexed(existing.novelId, existing.id);
}

/* ============================== 伏笔 ============================== */

const FORE_COLS: Record<string, string> = {
  title: "title", description: "description", plantedChapterId: "planted_chapter_id",
  payoffChapterId: "payoff_chapter_id", status: "status", notes: "notes",
};

function foreshadowFromRow(r: Row): Foreshadow {
  return {
    id: s(r.id),
    novelId: s(r.novel_id),
    title: s(r.title),
    description: s(r.description),
    plantedChapterId: r.planted_chapter_id ? s(r.planted_chapter_id) : null,
    payoffChapterId: r.payoff_chapter_id ? s(r.payoff_chapter_id) : null,
    status: s(r.status, "planted") as ForeshadowStatus,
    notes: s(r.notes),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function listForeshadows(novelId: ID): Foreshadow[] {
  return all<Row>("SELECT * FROM foreshadows WHERE novel_id = ? ORDER BY created_at", [novelId]).map(foreshadowFromRow);
}

export function createForeshadow(novelId: ID, input: Partial<Foreshadow> & { title: string }, keep?: KeptIdentity): Foreshadow {
  const now = nowIso();
  const id = keep?.id ?? uid("fore");
  const base: Foreshadow = {
    id, novelId, title: input.title, description: "", plantedChapterId: null,
    payoffChapterId: null, status: "planted", notes: "", createdAt: now, updatedAt: now,
  };
  const f: Foreshadow = { ...base, ...input, id, novelId };
  run(
    `INSERT INTO foreshadows (id,novel_id,title,description,planted_chapter_id,payoff_chapter_id,status,notes,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [f.id, f.novelId, f.title, f.description, f.plantedChapterId, f.payoffChapterId, f.status, f.notes, keep?.createdAt ?? now, keep?.updatedAt ?? now],
  );
  const created = keep ? { ...f, createdAt: keep.createdAt, updatedAt: keep.updatedAt } : f;
  syncForeshadowIfMemoryActive(created);
  return created;
}

export function updateForeshadow(id: ID, data: Partial<Foreshadow>): Foreshadow {
  patch("foreshadows", id, FORE_COLS, data as Record<string, unknown>);
  const row = get<Row>("SELECT * FROM foreshadows WHERE id = ?", [id]);
  if (!row) throw new Error(`foreshadow not found: ${id}`);
  const next = foreshadowFromRow(row);
  syncForeshadowIfMemoryActive(next);
  return next;
}

export function deleteForeshadow(id: ID): void {
  const row = get<Row>("SELECT * FROM foreshadows WHERE id = ?", [id]);
  run("DELETE FROM foreshadows WHERE id = ?", [id]);
  if (row) {
    const existing = foreshadowFromRow(row);
    syncForeshadowIfMemoryActive({ ...existing, status: "dropped" });
  }
}

/* ============================== 地点 ============================== */

const LOCATION_COLS: Record<string, string> = {
  parentId: "parent_id", name: "name", aliases: "aliases", kind: "kind", importance: "importance",
  summary: "summary", sensory: "sensory", layout: "layout", occupants: "occupants", rules: "rules",
  storyRole: "story_role", currentState: "current_state", tags: "tags", aiVisible: "ai_visible",
  revealAtChapter: "reveal_at_chapter", pinned: "pinned",
};

const LOCATION_KIND_SET = new Set<string>(["continent", "country", "region", "city", "town", "village", "building", "interior", "route", "wild", "other"]);

function locationFromRow(r: Row): Location {
  const kind = s(r.kind, "other");
  return {
    id: s(r.id),
    novelId: s(r.novel_id),
    parentId: r.parent_id ? s(r.parent_id) : null,
    name: s(r.name),
    aliases: parseJson<string[]>(r.aliases, []),
    kind: (LOCATION_KIND_SET.has(kind) ? kind : "other") as LocationKind,
    importance: (["high", "medium", "low"].includes(s(r.importance)) ? s(r.importance) : "medium") as Location["importance"],
    summary: s(r.summary),
    sensory: s(r.sensory),
    layout: s(r.layout),
    occupants: s(r.occupants),
    rules: s(r.rules),
    storyRole: s(r.story_role),
    currentState: s(r.current_state),
    tags: parseJson<string[]>(r.tags, []),
    aiVisible: b(r.ai_visible),
    revealAtChapter: numOrNull(r.reveal_at_chapter),
    pinned: b(r.pinned),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function listLocations(novelId: ID): Location[] {
  return all<Row>("SELECT * FROM locations WHERE novel_id = ? ORDER BY pinned DESC, created_at", [novelId]).map(locationFromRow);
}

export function getLocation(id: ID): Location | undefined {
  const row = get<Row>("SELECT * FROM locations WHERE id = ?", [id]);
  return row ? locationFromRow(row) : undefined;
}

export function locationParentError(parentId: string | null | undefined, novelId: ID, selfId?: ID): string | null {
  if (!parentId) return null;
  if (parentId === selfId) return "父级地点不能是自身";
  const seen = new Set<string>(selfId ? [selfId] : []);
  let current: string | null = parentId;
  while (current) {
    if (seen.has(current)) return "地点父级形成循环";
    seen.add(current);
    const parent = getLocation(current);
    if (!parent || parent.novelId !== novelId) return "父级地点不存在或不属于该作品";
    current = parent.parentId;
  }
  return null;
}

export function createLocation(novelId: ID, input: Partial<Location> & { name: string }, keep?: KeptIdentity): Location {
  const now = nowIso();
  const id = keep?.id ?? uid("loc");
  const base: Location = {
    id, novelId, parentId: null, name: input.name, aliases: [], kind: "other", importance: "medium",
    summary: "", sensory: "", layout: "", occupants: "", rules: "", storyRole: "", currentState: "",
    tags: [], aiVisible: true, revealAtChapter: null, pinned: false, createdAt: now, updatedAt: now,
  };
  const place: Location = { ...base, ...input, id, novelId };
  run(
    `INSERT INTO locations (id,novel_id,parent_id,name,aliases,kind,importance,summary,sensory,layout,occupants,rules,story_role,current_state,tags,ai_visible,reveal_at_chapter,pinned,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [place.id, place.novelId, place.parentId, place.name, toJson(place.aliases), place.kind, place.importance, place.summary, place.sensory, place.layout, place.occupants, place.rules, place.storyRole, place.currentState, toJson(place.tags), place.aiVisible ? 1 : 0, place.revealAtChapter, place.pinned ? 1 : 0, keep?.createdAt ?? now, keep?.updatedAt ?? now],
  );
  const created = keep ? { ...place, createdAt: keep.createdAt, updatedAt: keep.updatedAt } : place;
  syncEntityIfMemoryActive(
    created.novelId,
    {
      id: created.id,
      type: "location",
      name: created.name,
      aliases: created.aliases,
      defaultBaseState: { kind: created.kind, currentState: created.currentState },
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    },
    formatLocationProfileMarkdown(created),
  );
  return created;
}

export function updateLocation(id: ID, data: Partial<Location>): Location {
  patch("locations", id, LOCATION_COLS, data as Record<string, unknown>, ["aliases", "tags"]);
  const next = getLocation(id);
  if (!next) throw new Error(`location not found: ${id}`);
  syncEntityIfMemoryActive(
    next.novelId,
    {
      id: next.id,
      type: "location",
      name: next.name,
      aliases: next.aliases,
      defaultBaseState: { kind: next.kind, currentState: next.currentState },
      createdAt: next.createdAt,
      updatedAt: next.updatedAt,
    },
    formatLocationProfileMarkdown(next),
  );
  return next;
}

export function deleteLocation(id: ID): void {
  const existing = getLocation(id);
  run("DELETE FROM locations WHERE id = ?", [id]);
  if (existing) archiveMemoryEntityIfIndexed(existing.novelId, existing.id);
}

/* ============================== 故事档案 ============================== */

const ARCHIVE_COLS: Record<string, string> = {
  chapterId: "chapter_id", chapterTitle: "chapter_title", orderIndex: "order_index",
  chapterSummary: "chapter_summary", characterStates: "character_states", settingStates: "setting_states",
  ledger: "ledger", timeline: "timeline", foreshadows: "foreshadows", conflicts: "conflicts",
  status: "status", sourceWordCount: "source_word_count", generatedBy: "generated_by", model: "model",
};

function archiveFromRow(r: Row): StoryArchive {
  return {
    id: s(r.id),
    novelId: s(r.novel_id),
    chapterId: r.chapter_id ? s(r.chapter_id) : null,
    chapterTitle: s(r.chapter_title),
    orderIndex: n(r.order_index),
    chapterSummary: s(r.chapter_summary),
    characterStates: parseJson<StoryArchive["characterStates"]>(r.character_states, []),
    settingStates: parseJson<StoryArchive["settingStates"]>(r.setting_states, []),
    ledger: parseJson<StoryArchive["ledger"]>(r.ledger, []),
    timeline: parseJson<StoryArchive["timeline"]>(r.timeline, []),
    foreshadows: parseJson<StoryArchive["foreshadows"]>(r.foreshadows, []),
    conflicts: parseJson<StoryArchive["conflicts"]>(r.conflicts, []),
    status: s(r.status, "fresh") as ArchiveStatus,
    sourceWordCount: n(r.source_word_count),
    generatedBy: s(r.generated_by, "ai") === "manual" ? "manual" : "ai",
    model: s(r.model),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function listArchives(novelId: ID): StoryArchive[] {
  return all<Row>("SELECT * FROM story_archives WHERE novel_id = ? ORDER BY order_index, created_at", [novelId]).map(archiveFromRow);
}

export function getArchiveByChapter(chapterId: ID): StoryArchive | undefined {
  const row = get<Row>("SELECT * FROM story_archives WHERE chapter_id = ?", [chapterId]);
  return row ? archiveFromRow(row) : undefined;
}

export function getArchive(id: ID): StoryArchive | undefined {
  const row = get<Row>("SELECT * FROM story_archives WHERE id = ?", [id]);
  return row ? archiveFromRow(row) : undefined;
}

export function upsertArchive(
  input: Partial<StoryArchive> & { novelId: ID; chapterId: ID | null },
): StoryArchive {
  const existing = input.chapterId ? getArchiveByChapter(input.chapterId) : undefined;
  const now = nowIso();
  if (existing) {
    patch("story_archives", existing.id, ARCHIVE_COLS, input as Record<string, unknown>, [
      "characterStates", "settingStates", "ledger", "timeline", "foreshadows", "conflicts",
    ]);
    return getArchive(existing.id)!;
  }
  const chapter = input.chapterId ? getChapter(input.chapterId) : undefined;
  const order = chapter ? n(get<{ c: number }>("SELECT COUNT(*) AS c FROM chapters WHERE novel_id = ? AND order_index <= ?", [input.novelId, chapter.orderIndex])?.c) : 0;
  const data: StoryArchive = {
    id: uid("arch"),
    novelId: input.novelId,
    chapterId: input.chapterId,
    chapterTitle: input.chapterTitle ?? chapter?.title ?? "",
    orderIndex: input.orderIndex ?? order,
    chapterSummary: input.chapterSummary ?? "",
    characterStates: input.characterStates ?? [],
    settingStates: input.settingStates ?? [],
    ledger: input.ledger ?? [],
    timeline: input.timeline ?? [],
    foreshadows: input.foreshadows ?? [],
    conflicts: input.conflicts ?? [],
    status: input.status ?? "fresh",
    sourceWordCount: input.sourceWordCount ?? chapter?.wordCount ?? 0,
    generatedBy: input.generatedBy ?? "ai",
    model: input.model ?? "",
    createdAt: now,
    updatedAt: now,
  };
  run(
    `INSERT INTO story_archives (id,novel_id,chapter_id,chapter_title,order_index,chapter_summary,character_states,setting_states,ledger,timeline,foreshadows,conflicts,status,source_word_count,generated_by,model,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [data.id, data.novelId, data.chapterId, data.chapterTitle, data.orderIndex, data.chapterSummary, toJson(data.characterStates), toJson(data.settingStates), toJson(data.ledger), toJson(data.timeline), toJson(data.foreshadows), toJson(data.conflicts), data.status, data.sourceWordCount, data.generatedBy, data.model, now, now],
  );
  return data;
}

export function deleteArchive(id: ID): void {
  run("DELETE FROM story_archives WHERE id = ?", [id]);
}

/** 当第 N 章被改动后，把后续章节的档案标记过期（AI 档案基于旧文本） */
export function markArchivesStaleAfter(novelId: ID, chapterOrderIndex: number): void {
  run("UPDATE story_archives SET status = 'stale', updated_at = ? WHERE novel_id = ? AND order_index > ? AND status = 'fresh'", [
    nowIso(), novelId, chapterOrderIndex,
  ]);
}

/** 单章内容大幅变化时标记自身档案过期 */
export function markArchiveStale(chapterId: ID): void {
  run("UPDATE story_archives SET status = 'stale', updated_at = ? WHERE chapter_id = ? AND status = 'fresh'", [nowIso(), chapterId]);
}

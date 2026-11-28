import { all, get, nowIso, parseJson, run, toJson, type Row } from "@/lib/db";
import { getNovelTree } from "@/lib/repo";
import { uid } from "@/lib/ui/cn";
import type {
  AssetFile,
  ItemLedgerAction,
  ItemLedgerEntry,
  MapLocation,
  MigrationEvent,
  Moodboard,
  MoodboardCard,
  StoryItem,
  Universe,
  UniverseEntity,
  UniverseEntityKind,
  UniverseMember,
} from "@/lib/types";

const s = (value: unknown, fallback = ""): string => typeof value === "string" ? value : value == null ? fallback : String(value);
const n = (value: unknown, fallback = 0): number => Number.isFinite(Number(value)) ? Number(value) : fallback;

function patchRow(table: string, id: string, columns: Record<string, string>, data: Record<string, unknown>, jsonKeys: string[] = []): void {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(columns)) {
    let value = data[key];
    if (value === undefined) continue;
    if (jsonKeys.includes(key) && value !== null && typeof value !== "string") value = toJson(value);
    sets.push(`"${column}" = ?`);
    values.push(value);
  }
  if (!sets.length) return;
  sets.push("updated_at = ?");
  values.push(nowIso(), id);
  run(`UPDATE ${table} SET ${sets.join(",")} WHERE id = ?`, values);
}

function universeFromRow(row: Row): Universe {
  return { id: s(row.id), name: s(row.name), description: s(row.description), rules: parseJson<string[]>(row.rules, []), createdAt: s(row.created_at), updatedAt: s(row.updated_at) };
}
function memberFromRow(row: Row): UniverseMember {
  return { id: s(row.id), universeId: s(row.universe_id), novelId: s(row.novel_id), note: s(row.note), createdAt: s(row.created_at), updatedAt: s(row.updated_at) };
}
function entityFromRow(row: Row): UniverseEntity {
  return {
    id: s(row.id), universeId: s(row.universe_id), kind: s(row.kind) as UniverseEntityKind,
    name: s(row.name), summary: s(row.summary), details: parseJson<Record<string, unknown>>(row.details, {}),
    sourceNovelId: row.source_novel_id ? s(row.source_novel_id) : null,
    sourceEntityId: row.source_entity_id ? s(row.source_entity_id) : null,
    createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}
function locationFromRow(row: Row): MapLocation {
  return {
    id: s(row.id), novelId: row.novel_id ? s(row.novel_id) : null, universeId: row.universe_id ? s(row.universe_id) : null,
    parentId: row.parent_id ? s(row.parent_id) : null, sourceLocationId: row.source_location_id ? s(row.source_location_id) : null, name: s(row.name), summary: s(row.summary),
    x: n(row.x), y: n(row.y), createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}
function migrationFromRow(row: Row): MigrationEvent {
  return {
    id: s(row.id), novelId: s(row.novel_id), characterId: s(row.character_id),
    chapterId: row.chapter_id ? s(row.chapter_id) : null,
    fromLocationId: row.from_location_id ? s(row.from_location_id) : null,
    toLocationId: row.to_location_id ? s(row.to_location_id) : null,
    storyTime: s(row.story_time), note: s(row.note), createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}
function itemFromRow(row: Row): StoryItem {
  return { id: s(row.id), novelId: s(row.novel_id), sourceWorldId: row.source_world_id ? s(row.source_world_id) : null, name: s(row.name), description: s(row.description), tags: parseJson<string[]>(row.tags, []), createdAt: s(row.created_at), updatedAt: s(row.updated_at) };
}
function ledgerFromRow(row: Row): ItemLedgerEntry {
  return {
    id: s(row.id), novelId: s(row.novel_id), itemId: s(row.item_id),
    chapterId: row.chapter_id ? s(row.chapter_id) : null,
    actorCharacterId: row.actor_character_id ? s(row.actor_character_id) : null,
    holderCharacterId: row.holder_character_id ? s(row.holder_character_id) : null,
    action: s(row.action, "changed") as ItemLedgerAction, state: s(row.state), storyTime: s(row.story_time), note: s(row.note),
    createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}
function boardFromRow(row: Row): Moodboard {
  return { id: s(row.id), novelId: s(row.novel_id), title: s(row.title), description: s(row.description), createdAt: s(row.created_at), updatedAt: s(row.updated_at) };
}
function cardFromRow(row: Row): MoodboardCard {
  return {
    id: s(row.id), novelId: s(row.novel_id), moodboardId: s(row.moodboard_id), assetId: row.asset_id ? s(row.asset_id) : null,
    title: s(row.title), note: s(row.note), tags: parseJson<string[]>(row.tags, []),
    x: n(row.x), y: n(row.y), width: n(row.width, 220), height: n(row.height, 180), createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}
function assetFromRow(row: Row): AssetFile {
  return {
    id: s(row.id), novelId: s(row.novel_id), name: s(row.name), relativePath: s(row.relative_path), mime: s(row.mime),
    size: n(row.size), sha256: s(row.sha256), width: row.width == null ? null : n(row.width), height: row.height == null ? null : n(row.height), createdAt: s(row.created_at),
  };
}

const UNIVERSE_COLS = { name: "name", description: "description", rules: "rules" };
const MEMBER_COLS = { note: "note" };
const ENTITY_COLS = { kind: "kind", name: "name", summary: "summary", details: "details", sourceNovelId: "source_novel_id", sourceEntityId: "source_entity_id" };
const MAP_COLS = { parentId: "parent_id", sourceLocationId: "source_location_id", name: "name", summary: "summary", x: "x", y: "y" };
const MIGRATION_COLS = { chapterId: "chapter_id", fromLocationId: "from_location_id", toLocationId: "to_location_id", storyTime: "story_time", note: "note" };
const ITEM_COLS = { sourceWorldId: "source_world_id", name: "name", description: "description", tags: "tags" };
const LEDGER_COLS = { chapterId: "chapter_id", actorCharacterId: "actor_character_id", holderCharacterId: "holder_character_id", action: "action", state: "state", storyTime: "story_time", note: "note" };
const BOARD_COLS = { title: "title", description: "description" };
const CARD_COLS = { assetId: "asset_id", title: "title", note: "note", tags: "tags", x: "x", y: "y", width: "width", height: "height" };

export function listUniverses(): Universe[] {
  return all<Row>("SELECT * FROM universes ORDER BY updated_at DESC").map(universeFromRow);
}
export function getUniverse(id: string): Universe | undefined {
  const row = get<Row>("SELECT * FROM universes WHERE id = ?", [id]);
  return row ? universeFromRow(row) : undefined;
}
export function createUniverse(input: Pick<Universe, "name" | "description" | "rules">): Universe {
  const now = nowIso();
  const row: Universe = { id: uid("universe"), name: input.name.trim(), description: input.description, rules: input.rules, createdAt: now, updatedAt: now };
  run("INSERT INTO universes (id,name,description,rules,created_at,updated_at) VALUES (?,?,?,?,?,?)", [row.id, row.name, row.description, toJson(row.rules), now, now]);
  return row;
}
export function updateUniverse(id: string, input: Partial<Pick<Universe, "name" | "description" | "rules">>): Universe {
  patchRow("universes", id, UNIVERSE_COLS, input as Record<string, unknown>, ["rules"]);
  return getUniverse(id)!;
}
export function deleteUniverse(id: string): void { run("DELETE FROM universes WHERE id = ?", [id]); }

export function listMembers(universeId?: string): UniverseMember[] {
  return (universeId
    ? all<Row>("SELECT * FROM universe_members WHERE universe_id = ? ORDER BY created_at", [universeId])
    : all<Row>("SELECT * FROM universe_members ORDER BY created_at")).map(memberFromRow);
}
export function getMember(id: string): UniverseMember | undefined {
  const row = get<Row>("SELECT * FROM universe_members WHERE id = ?", [id]);
  return row ? memberFromRow(row) : undefined;
}
export function addMember(universeId: string, novelId: string, note = ""): UniverseMember {
  const now = nowIso();
  const row: UniverseMember = { id: uid("um"), universeId, novelId, note, createdAt: now, updatedAt: now };
  run("INSERT INTO universe_members (id,universe_id,novel_id,note,created_at,updated_at) VALUES (?,?,?,?,?,?)", [row.id, universeId, novelId, note, now, now]);
  return row;
}
export function updateMember(id: string, note: string): UniverseMember {
  patchRow("universe_members", id, MEMBER_COLS, { note });
  return getMember(id)!;
}
export function deleteMember(id: string): void { run("DELETE FROM universe_members WHERE id = ?", [id]); }

export function listEntities(universeId: string): UniverseEntity[] {
  return all<Row>("SELECT * FROM universe_entities WHERE universe_id = ? ORDER BY kind,name", [universeId]).map(entityFromRow);
}
export function getEntity(id: string): UniverseEntity | undefined {
  const row = get<Row>("SELECT * FROM universe_entities WHERE id = ?", [id]);
  return row ? entityFromRow(row) : undefined;
}
export function createEntity(universeId: string, input: Pick<UniverseEntity, "kind" | "name" | "summary" | "details" | "sourceNovelId" | "sourceEntityId">): UniverseEntity {
  const now = nowIso();
  const row: UniverseEntity = { id: uid("ue"), universeId, ...input, name: input.name.trim(), createdAt: now, updatedAt: now };
  run("INSERT INTO universe_entities (id,universe_id,kind,name,summary,details,source_novel_id,source_entity_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", [row.id, universeId, row.kind, row.name, row.summary, toJson(row.details), row.sourceNovelId, row.sourceEntityId, now, now]);
  return row;
}
export function updateEntity(id: string, input: Partial<Pick<UniverseEntity, "kind" | "name" | "summary" | "details" | "sourceNovelId" | "sourceEntityId">>): UniverseEntity {
  patchRow("universe_entities", id, ENTITY_COLS, input as Record<string, unknown>, ["details"]);
  return getEntity(id)!;
}
export function deleteEntity(id: string): void { run("DELETE FROM universe_entities WHERE id = ?", [id]); }

export function listMapLocations(scope: { novelId?: string; universeId?: string }): MapLocation[] {
  if (scope.novelId) return all<Row>("SELECT * FROM map_locations WHERE novel_id = ? ORDER BY name", [scope.novelId]).map(locationFromRow);
  if (scope.universeId) return all<Row>("SELECT * FROM map_locations WHERE universe_id = ? ORDER BY name", [scope.universeId]).map(locationFromRow);
  return all<Row>("SELECT * FROM map_locations ORDER BY name").map(locationFromRow);
}
export function getMapLocation(id: string): MapLocation | undefined {
  const row = get<Row>("SELECT * FROM map_locations WHERE id = ?", [id]);
  return row ? locationFromRow(row) : undefined;
}
export function createMapLocation(input: Pick<MapLocation, "novelId" | "universeId" | "parentId" | "sourceLocationId" | "name" | "summary" | "x" | "y">): MapLocation {
  const now = nowIso();
  const row: MapLocation = { id: uid("map"), ...input, name: input.name.trim(), createdAt: now, updatedAt: now };
  run("INSERT INTO map_locations (id,novel_id,universe_id,parent_id,source_location_id,name,summary,x,y,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [row.id, row.novelId, row.universeId, row.parentId, row.sourceLocationId, row.name, row.summary, row.x, row.y, now, now]);
  return row;
}
export function updateMapLocation(id: string, input: Partial<Pick<MapLocation, "parentId" | "name" | "summary" | "x" | "y">>): MapLocation {
  patchRow("map_locations", id, MAP_COLS, input as Record<string, unknown>);
  return getMapLocation(id)!;
}
export function deleteMapLocation(id: string): void { run("DELETE FROM map_locations WHERE id = ?", [id]); }
export function countMigrationLocationReferences(id: string): number {
  return Number(get<{ count: number }>("SELECT COUNT(*) AS count FROM migration_events WHERE from_location_id = ? OR to_location_id = ?", [id, id])?.count ?? 0);
}
export function countMigrationCharacterReferences(id: string): number {
  return Number(get<{ count: number }>("SELECT COUNT(*) AS count FROM migration_events WHERE character_id = ?", [id])?.count ?? 0);
}
export function countLedgerItemReferences(id: string): number {
  return Number(get<{ count: number }>("SELECT COUNT(*) AS count FROM item_ledger_entries WHERE item_id = ?", [id])?.count ?? 0);
}

function chapterOrder(novelId: string): Map<string, number> {
  const tree = getNovelTree(novelId, false);
  const order = new Map<string, number>();
  if (!tree) return order;
  let index = 0;
  for (const volume of tree.volumes) for (const chapter of volume.chapters) order.set(chapter.id, index++);
  for (const chapter of tree.looseChapters) order.set(chapter.id, index++);
  return order;
}

function compareStoryRows<T extends { chapterId: string | null; storyTime: string; createdAt: string }>(a: T, b: T, order: Map<string, number>): number {
  const aOrder = a.chapterId ? order.get(a.chapterId) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
  const bOrder = b.chapterId ? order.get(b.chapterId) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
  return aOrder - bOrder || a.storyTime.localeCompare(b.storyTime, undefined, { numeric: true }) || a.createdAt.localeCompare(b.createdAt);
}

export function listMigrations(novelId: string): MigrationEvent[] {
  const order = chapterOrder(novelId);
  return all<Row>("SELECT * FROM migration_events WHERE novel_id = ?", [novelId]).map(migrationFromRow).sort((a, b) => compareStoryRows(a, b, order));
}
export function getMigration(id: string): MigrationEvent | undefined {
  const row = get<Row>("SELECT * FROM migration_events WHERE id = ?", [id]);
  return row ? migrationFromRow(row) : undefined;
}
export function createMigration(novelId: string, input: Omit<MigrationEvent, "id" | "novelId" | "createdAt" | "updatedAt">): MigrationEvent {
  const now = nowIso();
  const row: MigrationEvent = { id: uid("migration"), novelId, ...input, createdAt: now, updatedAt: now };
  run("INSERT INTO migration_events (id,novel_id,character_id,chapter_id,from_location_id,to_location_id,story_time,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", [row.id, novelId, row.characterId, row.chapterId, row.fromLocationId, row.toLocationId, row.storyTime, row.note, now, now]);
  return row;
}
export function updateMigration(id: string, input: Partial<Omit<MigrationEvent, "id" | "novelId" | "createdAt" | "updatedAt">>): MigrationEvent {
  patchRow("migration_events", id, MIGRATION_COLS, input as Record<string, unknown>);
  return getMigration(id)!;
}
export function deleteMigration(id: string): void { run("DELETE FROM migration_events WHERE id = ?", [id]); }

export function listItems(novelId: string): StoryItem[] {
  return all<Row>("SELECT * FROM story_items WHERE novel_id = ? ORDER BY name", [novelId]).map(itemFromRow);
}
export function getItem(id: string): StoryItem | undefined {
  const row = get<Row>("SELECT * FROM story_items WHERE id = ?", [id]);
  return row ? itemFromRow(row) : undefined;
}
export function createItem(novelId: string, input: Pick<StoryItem, "sourceWorldId" | "name" | "description" | "tags">): StoryItem {
  const now = nowIso();
  const row: StoryItem = { id: uid("item"), novelId, ...input, name: input.name.trim(), createdAt: now, updatedAt: now };
  run("INSERT INTO story_items (id,novel_id,source_world_id,name,description,tags,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)", [row.id, novelId, row.sourceWorldId, row.name, row.description, toJson(row.tags), now, now]);
  return row;
}
export function updateItem(id: string, input: Partial<Pick<StoryItem, "name" | "description" | "tags">>): StoryItem {
  patchRow("story_items", id, ITEM_COLS, input as Record<string, unknown>, ["tags"]);
  return getItem(id)!;
}
export function deleteItem(id: string): void { run("DELETE FROM story_items WHERE id = ?", [id]); }

export function listLedger(novelId: string, itemId?: string): ItemLedgerEntry[] {
  const order = chapterOrder(novelId);
  return (itemId
    ? all<Row>("SELECT * FROM item_ledger_entries WHERE novel_id = ? AND item_id = ?", [novelId, itemId])
    : all<Row>("SELECT * FROM item_ledger_entries WHERE novel_id = ?", [novelId])).map(ledgerFromRow).sort((a, b) => compareStoryRows(a, b, order));
}
export function getLedgerEntry(id: string): ItemLedgerEntry | undefined {
  const row = get<Row>("SELECT * FROM item_ledger_entries WHERE id = ?", [id]);
  return row ? ledgerFromRow(row) : undefined;
}
export function createLedgerEntry(novelId: string, input: Omit<ItemLedgerEntry, "id" | "novelId" | "createdAt" | "updatedAt">): ItemLedgerEntry {
  const now = nowIso();
  const row: ItemLedgerEntry = { id: uid("ledger"), novelId, ...input, createdAt: now, updatedAt: now };
  run("INSERT INTO item_ledger_entries (id,novel_id,item_id,chapter_id,actor_character_id,holder_character_id,action,state,story_time,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", [row.id, novelId, row.itemId, row.chapterId, row.actorCharacterId, row.holderCharacterId, row.action, row.state, row.storyTime, row.note, now, now]);
  return row;
}
export function updateLedgerEntry(id: string, input: Partial<Omit<ItemLedgerEntry, "id" | "novelId" | "createdAt" | "updatedAt">>): ItemLedgerEntry {
  patchRow("item_ledger_entries", id, LEDGER_COLS, input as Record<string, unknown>);
  return getLedgerEntry(id)!;
}
export function deleteLedgerEntry(id: string): void { run("DELETE FROM item_ledger_entries WHERE id = ?", [id]); }

export function listBoards(novelId: string): Moodboard[] {
  return all<Row>("SELECT * FROM moodboards WHERE novel_id = ? ORDER BY updated_at DESC", [novelId]).map(boardFromRow);
}
export function getBoard(id: string): Moodboard | undefined {
  const row = get<Row>("SELECT * FROM moodboards WHERE id = ?", [id]);
  return row ? boardFromRow(row) : undefined;
}
export function createBoard(novelId: string, input: Pick<Moodboard, "title" | "description">): Moodboard {
  const now = nowIso();
  const row: Moodboard = { id: uid("mood"), novelId, ...input, title: input.title.trim(), createdAt: now, updatedAt: now };
  run("INSERT INTO moodboards (id,novel_id,title,description,created_at,updated_at) VALUES (?,?,?,?,?,?)", [row.id, novelId, row.title, row.description, now, now]);
  return row;
}
export function updateBoard(id: string, input: Partial<Pick<Moodboard, "title" | "description">>): Moodboard {
  patchRow("moodboards", id, BOARD_COLS, input as Record<string, unknown>);
  return getBoard(id)!;
}
export function deleteBoard(id: string): void { run("DELETE FROM moodboards WHERE id = ?", [id]); }

export function listCards(moodboardId: string): MoodboardCard[] {
  return all<Row>("SELECT * FROM moodboard_cards WHERE moodboard_id = ? ORDER BY created_at,rowid", [moodboardId]).map(cardFromRow);
}
export function getCard(id: string): MoodboardCard | undefined {
  const row = get<Row>("SELECT * FROM moodboard_cards WHERE id = ?", [id]);
  return row ? cardFromRow(row) : undefined;
}
export function createCard(moodboardId: string, novelId: string, input: Omit<MoodboardCard, "id" | "novelId" | "moodboardId" | "createdAt" | "updatedAt">): MoodboardCard {
  const now = nowIso();
  const row: MoodboardCard = { id: uid("mc"), novelId, moodboardId, ...input, createdAt: now, updatedAt: now };
  run("INSERT INTO moodboard_cards (id,novel_id,moodboard_id,asset_id,title,note,tags,x,y,width,height,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", [row.id, novelId, moodboardId, row.assetId, row.title, row.note, toJson(row.tags), row.x, row.y, row.width, row.height, now, now]);
  return row;
}
export function updateCard(id: string, input: Partial<Omit<MoodboardCard, "id" | "novelId" | "moodboardId" | "createdAt" | "updatedAt">>): MoodboardCard {
  patchRow("moodboard_cards", id, CARD_COLS, input as Record<string, unknown>, ["tags"]);
  return getCard(id)!;
}
export function deleteCard(id: string): void { run("DELETE FROM moodboard_cards WHERE id = ?", [id]); }
export function countAssetReferences(assetId: string): number {
  return Number(get<{ count: number }>("SELECT COUNT(*) AS count FROM moodboard_cards WHERE asset_id = ?", [assetId])?.count ?? 0);
}

export function listAssets(novelId: string): AssetFile[] {
  return all<Row>("SELECT * FROM asset_files WHERE novel_id = ? ORDER BY created_at DESC", [novelId]).map(assetFromRow);
}
export function listAllAssets(): AssetFile[] {
  return all<Row>("SELECT * FROM asset_files ORDER BY created_at DESC").map(assetFromRow);
}
export function getAsset(id: string): AssetFile | undefined {
  const row = get<Row>("SELECT * FROM asset_files WHERE id = ?", [id]);
  return row ? assetFromRow(row) : undefined;
}
export function insertAsset(input: Omit<AssetFile, "id" | "createdAt"> & { id?: string }): AssetFile {
  const row: AssetFile = { id: input.id ?? uid("asset"), ...input, createdAt: nowIso() };
  run("INSERT INTO asset_files (id,novel_id,name,relative_path,mime,size,sha256,width,height,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", [row.id, row.novelId, row.name, row.relativePath, row.mime, row.size, row.sha256, row.width, row.height, row.createdAt]);
  return row;
}
export function deleteAsset(id: string): void { run("DELETE FROM asset_files WHERE id = ?", [id]); }

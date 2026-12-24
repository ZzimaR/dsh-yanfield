import { z } from "zod";
import type { EntityKind, Fields } from "./types";

// Selections and review substitutions must stay within a single prose line.
export const inlineProse = z.string().refine(text => !/[\r\n\u2028\u2029]|<\/?[a-z][^>]*>/i.test(text))

export const MAX_TEXT_LENGTH = 100000
const text = z.string().max(MAX_TEXT_LENGTH)
const name = z.string().trim().min(1).max(200);
const list = z.array(z.string().max(5000)).max(100);
const scene = z.object({
  id: z.string(), title: text, summary: text, purpose: text, emotion: text,
  characters: list.describe("Names as the author writes them. Use names in this text field."),
  location: text.describe("Place name as the author writes it. Use the name in this text field."),
});
export const patchSchemas = {
  chapter: z.object({ title: name, content: text, summary: text, notes: text, volumeId: z.string().nullable(), orderIndex: z.number().int().nonnegative() }).partial().strict(),
  blueprint: z.object({ goal: text, pov: text, conflict: text, emotionalArc: text, scenes: z.array(scene).max(30), plotPoints: list, hooks: list, suspense: z.enum(["low", "medium", "high"]), twist: z.enum(["low", "medium", "high"]), targetWords: z.number().int().min(100).max(20000), notes: text }).partial().strict(),
  character: z.object({ name, aliases: list, role: z.enum(["protagonist", "antagonist", "supporting", "mentor", "ensemble", "other"]), gender: text, age: text, identity: text, appearance: text, personality: text, goals: text, secrets: text, arc: text, speechStyle: text, currentState: text, tags: list }).partial().strict(),
  world: z.object({ title: name, category: z.enum(["power", "faction", "item", "rule", "history", "custom"]), importance: z.enum(["high", "medium", "low"]), parentId: z.string().nullable(), summary: text, content: text, tags: list }).partial().strict(),
  location: z.object({ name, aliases: list, kind: z.enum(["continent", "country", "region", "city", "town", "village", "building", "interior", "route", "wild", "other"]), importance: z.enum(["high", "medium", "low"]), parentId: z.string().nullable(), summary: text, sensory: text, layout: text, occupants: text, rules: text, storyRole: text, currentState: text, tags: list }).partial().strict(),
  foreshadow: z.object({
    plantedChapterId: z.string().min(1).nullable().describe("Saved chapter ID where the clue was planted. Use an ID from read/search, never a chapter number."),
    payoffChapterId: z.string().min(1).nullable().describe("Saved payoff chapter ID. Omit if unspecified, null only to clear."),
    title: name, description: text, notes: text, status: z.enum(["planted", "advanced", "paid", "dropped"]) }).partial().strict(),
  outline: z.object({ premise: text, theme: text, tone: text, mainPlot: text, subplots: list, characterArcs: z.array(z.object({character: text, arc: text})), worldRules: list, ending: text, hooks: list }).partial().strict(),
  "volume-outline": z.object({ summary: text, arcGoal: text, keyEvents: list, foreshadowPlan: list }).partial().strict(),
} satisfies Record<EntityKind, z.ZodType>;

export function validatePatch(kind: EntityKind, value: unknown): Fields {
  const parsed = patchSchemas[kind].parse(value) as Fields;
  if (!Object.keys(parsed).length) throw new Error("没有可修改的字段");
  return parsed;
}

/** AI prose is always plain text. Never accept executable HTML from a model. */
export function proseHtml(value: string): string {
  return value.trim().split(/\n+/).filter(Boolean).map(p => `<p>${p.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}</p>`).join("");
}
export function sameFields(a: unknown, b: unknown): boolean {
  const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical) : v && typeof v === "object"
    ? Object.fromEntries(Object.entries(v).sort(([x],[y]) => x.localeCompare(y)).map(([k,val]) => [k,canonical(val)])) : v;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

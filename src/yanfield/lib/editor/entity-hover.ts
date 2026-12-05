/**
 * ProseMirror 实体 Hover Decoration 插件（P2-2）
 *
 * 硬红线：
 * 1. 仅生成纯视图层 Decoration.inline，严禁修改文档内容或 Mark，确保 chapter_locks 偏移 100% 完好；
 * 2. showInlineHints 关闭时直接返回 DecorationSet.empty 并跳过扫描；
 * 3. 主名与别名按长度降序贪心匹配，不产生重叠或嵌套 Decoration；
 * 4. !tr.docChanged 且字典未变时直接复用上次 DecorationSet；IME 组合态下暂缓重建。
 */
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface EntityHoverDictionaryItem {
  id: string;
  name: string;
  aliases?: string[];
}

export interface EntityHoverMeta {
  enabled?: boolean;
  entities?: EntityHoverDictionaryItem[];
  composing?: boolean;
}

interface CompiledTerm {
  entityId: string;
  term: string;
}

interface EntityHoverPluginState {
  enabled: boolean;
  composing: boolean;
  entities: EntityHoverDictionaryItem[];
  terms: CompiledTerm[];
  decorations: DecorationSet;
}

export const entityHoverKey = new PluginKey<EntityHoverPluginState>("yanfieldEntityHover");

function compileTerms(entities: EntityHoverDictionaryItem[]): CompiledTerm[] {
  const seen = new Set<string>();
  const terms: CompiledTerm[] = [];
  for (const entity of entities) {
    const candidates = [entity.name, ...(entity.aliases ?? [])];
    for (const raw of candidates) {
      const term = raw.trim();
      if (term.length < 2) continue;
      if (seen.has(term)) continue;
      seen.add(term);
      terms.push({ entityId: entity.id, term });
    }
  }
  // 长度降序贪心匹配，长名称优先于短别名
  terms.sort((a, b) => b.term.length - a.term.length || a.term.localeCompare(b.term));
  return terms;
}

function buildEntityDecorations(doc: ProseMirrorNode, terms: CompiledTerm[]): DecorationSet {
  if (terms.length === 0) return DecorationSet.empty;
  const decorations: Decoration[] = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const text = node.text;
    const occupied: Array<[number, number]> = [];

    for (const { entityId, term } of terms) {
      let searchFrom = 0;
      while (searchFrom <= text.length - term.length) {
        const idx = text.indexOf(term, searchFrom);
        if (idx === -1) break;
        const end = idx + term.length;
        const overlaps = occupied.some(([s, e]) => idx < e && end > s);
        if (!overlaps) {
          occupied.push([idx, end]);
          decorations.push(
            Decoration.inline(pos + idx, pos + end, {
              class: "yf-entity-hint",
              "data-entity-id": entityId,
            }),
          );
        }
        searchFrom = end;
      }
    }
  });

  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

export const EntityHoverHighlight = Extension.create({
  name: "yanfieldEntityHover",
  addProseMirrorPlugins() {
    return [
      new Plugin<EntityHoverPluginState>({
        key: entityHoverKey,
        state: {
          init: (): EntityHoverPluginState => ({
            enabled: false,
            composing: false,
            entities: [],
            terms: [],
            decorations: DecorationSet.empty,
          }),
          apply(tr, prev): EntityHoverPluginState {
            const meta = tr.getMeta(entityHoverKey) as EntityHoverMeta | undefined;
            const enabled = meta?.enabled !== undefined ? meta.enabled : prev.enabled;
            const composing = meta?.composing !== undefined ? meta.composing : prev.composing;
            const entitiesChanged = meta?.entities !== undefined && meta.entities !== prev.entities;
            const entities = entitiesChanged ? meta.entities! : prev.entities;
            const terms = entitiesChanged ? compileTerms(entities) : prev.terms;

            if (!enabled || terms.length === 0) {
              if (prev.decorations === DecorationSet.empty && prev.enabled === enabled && prev.composing === composing && !entitiesChanged) {
                return prev;
              }
              return { enabled, composing, entities, terms, decorations: DecorationSet.empty };
            }

            // IME 组合输入期间暂缓重扫，仅映射既有 Decoration 位置防闪烁
            if (composing) {
              const mapped = tr.docChanged ? prev.decorations.map(tr.mapping, tr.doc) : prev.decorations;
              return { enabled, composing, entities, terms, decorations: mapped };
            }

            const needRebuild =
              tr.docChanged ||
              entitiesChanged ||
              (enabled && !prev.enabled) ||
              (!composing && prev.composing);

            if (!needRebuild) {
              return prev;
            }

            return {
              enabled,
              composing,
              entities,
              terms,
              decorations: buildEntityDecorations(tr.doc, terms),
            };
          },
        },
        props: {
          decorations: (state) => entityHoverKey.getState(state)?.decorations ?? DecorationSet.empty,
          handleDOMEvents: {
            compositionstart(view) {
              view.dispatch(view.state.tr.setMeta(entityHoverKey, { composing: true } satisfies EntityHoverMeta));
              return false;
            },
            compositionend(view) {
              view.dispatch(view.state.tr.setMeta(entityHoverKey, { composing: false } satisfies EntityHoverMeta));
              return false;
            },
          },
        },
      }),
    ];
  },
});

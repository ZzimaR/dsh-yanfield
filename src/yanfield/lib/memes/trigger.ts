/**
 * `/梗` 触发器（纯函数）。
 *
 * 只识别光标前、位于行首或空白之后的 `/梗`，后面可跟搜索词。
 * 编辑器插件负责在 IME composition 期间跳过调用。
 */

export interface MemeTriggerMatch {
  /** 触发文本 `/` 在 textBeforeCursor 里的下标。 */
  start: number;
  /** 光标位置（textBeforeCursor.length）。 */
  end: number;
  /** `/梗` 后面的过滤词（不含空格）。 */
  query: string;
}

const TRIGGER = /(^|[\s\u3000])\/梗([^\s\u3000]{0,24})$/u;

export function detectMemeTrigger(textBeforeCursor: string): MemeTriggerMatch | null {
  const text = String(textBeforeCursor ?? "");
  const match = TRIGGER.exec(text);
  if (!match) return null;
  return {
    start: match.index + match[1].length,
    end: text.length,
    query: match[2] ?? "",
  };
}

/** 已经输入 `/梗` 但还在 IME 组词时，不打开选择器。 */
export function shouldOpenMemePicker(textBeforeCursor: string, composing: boolean): MemeTriggerMatch | null {
  return composing ? null : detectMemeTrigger(textBeforeCursor);
}

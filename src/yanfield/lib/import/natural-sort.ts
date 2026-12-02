/** 文件/章节自然排序；支持阿拉伯数字与常见中文章序号。 */

const CN_DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const CN_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
const ORDINAL = /第\s*([0-9零〇一二三四五六七八九十百千万两]+)\s*[章回节卷篇集]/u;
const COLLATOR = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

function chineseToInt(source: string): number | null {
  if (/^\d+$/.test(source)) return Number(source);
  let total = 0;
  let section = 0;
  let number = 0;
  let seen = false;
  for (const char of source) {
    if (char in CN_DIGIT) {
      number = CN_DIGIT[char];
      seen = true;
      continue;
    }
    const unit = CN_UNIT[char];
    if (!unit) return null;
    seen = true;
    if (unit === 10000) {
      total += (section + number) * unit;
      section = 0;
      number = 0;
    } else {
      section += (number || 1) * unit;
      number = 0;
    }
  }
  if (!seen) return null;
  return total + section + number;
}

/** 「第 2 章」「第十章」「第 一百 回」→ 整数；无法识别返回 null。 */
export function parseChapterOrdinal(value: string): number | null {
  const match = ORDINAL.exec(String(value ?? "").normalize("NFKC"));
  return match ? chineseToInt(match[1]) : null;
}

export function compareNatural(a: string, b: string): number {
  const left = String(a ?? "");
  const right = String(b ?? "");
  const leftOrdinal = parseChapterOrdinal(left);
  const rightOrdinal = parseChapterOrdinal(right);
  if (leftOrdinal !== null && rightOrdinal !== null && leftOrdinal !== rightOrdinal) {
    return leftOrdinal - rightOrdinal;
  }
  const collated = COLLATOR.compare(left, right);
  if (collated !== 0) return collated;
  return left < right ? -1 : left > right ? 1 : 0;
}

export function sortNatural<T>(items: readonly T[], key: (item: T) => string): T[] {
  return [...items].sort((a, b) => compareNatural(key(a), key(b)));
}

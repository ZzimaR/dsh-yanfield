import type { Translate } from "@/lib/i18n"

export function volumeName(title: string): string {
  return title.trim().replace(
    /^(?:第[\s0-9０-９〇零一二三四五六七八九十百千万两]+卷|(?:volume|vol\.?)\s+[0-9]+)(?:[\s·、,，.。:：\-—]+|$)/i,
    "",
  ).trim()
}

export function suggestedVolumeName(title: string): string | undefined {
  const name = volumeName(title)
  if (name !== title.trim()) return name || undefined
  return /^第[0-9０-９〇零一二三四五六七八九十百千万两]+卷(\p{Script=Han}.*)$/u.exec(name)?.[1]
}

export function volumeLabel(title: string, position: number, tr: Translate): string {
  const name = volumeName(title)
  if (position < 1) return name || tr("未命名卷")
  const number = tr("第 {index} 卷", { index: position })
  return name ? `${number} · ${name}` : number
}

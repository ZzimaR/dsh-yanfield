/** A parent must not be the entry itself or one of its descendants. */
export function excludedWorldParents(entries: readonly { id: string; parentId: string | null }[], id?: string) {
  const children = new Map<string, string[]>()
  for (const entry of entries) {
    if (!entry.parentId) continue
    const group = children.get(entry.parentId) ?? []
    group.push(entry.id)
    children.set(entry.parentId, group)
  }
  const excluded = new Set<string>(id ? [id] : [])
  for (const parent of excluded) {
    for (const child of children.get(parent) ?? []) excluded.add(child)
  }
  return excluded
}

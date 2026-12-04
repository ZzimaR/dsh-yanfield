import { name, version } from "@/package.json"
import type { PluginUpdateCheck, PluginUpdateHost } from "@/components/settings/PluginUpdates"

interface PublishedVersion {
  version: string
  bundle: boolean
  prerelease: boolean
  deprecated?: string
  incompatible?: unknown
}

interface RemotePluginManager {
  listVersions?: (packageName: string, options: Record<string, never>, signal: AbortSignal) => Promise<
    { ok: true; value: { status: "listed"; versions: PublishedVersion[] } | { status: "refused"; problem?: string } } | { ok: false }
  >
}

const day = 24 * 60 * 60 * 1000
const key = `yanfield:version-check:${version}`

/** The host already sorts the registry results and evaluates compatibility. */
function isNewerStable(candidate: string): boolean {
  const next = /^(\d+)\.(\d+)\.(\d+)(?:\+[\w.-]+)?$/.exec(candidate)
  const current = /^(\d+)\.(\d+)\.(\d+)(?:([-+]).*)?$/.exec(version)
  if (!next || !current) return false
  for (let index = 1; index <= 3; index++) {
    const difference = Number(next[index]) - Number(current[index])
    if (difference) return difference > 0
  }
  return current[4] === "-"
}

export function pluginUpdates(get: (service: string) => unknown): PluginUpdateHost {
  let pending: Promise<PluginUpdateCheck> | undefined
  const lookup = async (): Promise<PluginUpdateCheck> => {
    try {
      const remote = get("remote") as { pluginManager?: RemotePluginManager } | undefined
      const manager = (get("remote.pluginManager") as RemotePluginManager | undefined) ?? remote?.pluginManager
      if (typeof manager?.listVersions !== "function") return { status: "unavailable" }
      const response = await manager.listVersions(name, {}, AbortSignal.timeout(15_000))
      if (!response.ok) return { status: "error" }
      if (response.value.status === "refused") {
        return { status: response.value.problem === "not-updatable" ? "unavailable" : "error" }
      }
      const update = response.value.versions.find(candidate =>
        candidate.bundle && !candidate.prerelease && !candidate.deprecated && !candidate.incompatible && isNewerStable(candidate.version))
      return update ? { status: "available", version: update.version } : { status: "current" }
    } catch {
      return { status: "error" }
    }
  }

  return {
    check(force = false) {
      if (pending) return pending
      if (!force) {
        try {
          const cached = JSON.parse(window.localStorage.getItem(key) ?? "null") as { checkedAt: number; result: PluginUpdateCheck } | null
          if (cached && Date.now() - cached.checkedAt < day &&
              (cached.result.status === "current" || (cached.result.status === "available" && isNewerStable(cached.result.version)))) {
            return Promise.resolve(cached.result)
          }
        } catch { /* Storage is optional. */ }
      }
      pending = lookup().then(result => {
        if (result.status === "current" || result.status === "available") {
          try { window.localStorage.setItem(key, JSON.stringify({ checkedAt: Date.now(), result })) } catch { /* Storage is optional. */ }
        }
        return result
      }).finally(() => { pending = undefined })
      return pending
    },
    open() {
      const navigation = get("pluginNavigation") as { openBundle?: (name: string) => void } | undefined
      try {
        if (typeof navigation?.openBundle === "function") {
          navigation.openBundle(name)
          return true
        }
      } catch { /* Fall back to the installed plugin list. */ }
      try {
        const layout = get("layout") as { selectPanel?: (id: string) => void } | undefined
        if (typeof layout?.selectPanel !== "function") return false
        layout.selectPanel("plugins")
        return true
      } catch {
        return false
      }
    },
  }
}

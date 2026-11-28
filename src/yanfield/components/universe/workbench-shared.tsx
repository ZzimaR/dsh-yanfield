"use client"

import * as React from "react"
import { Button, Spinner, useToast } from "@/components/ui/kit"
import { ApiError, apiGet, apiPatch } from "@/lib/client/api"
import { useT } from "@/lib/i18n"

export interface ItemsResponse<T> {
  items: T[]
}

interface ResourceState<T> {
  data: T | undefined
  error: string | null
  loading: boolean
  refresh: () => Promise<void>
  setData: React.Dispatch<React.SetStateAction<T | undefined>>
}

/** API reads are aborted when the scope changes or a panel unmounts. */
export function useUniverseResource<T>(url: string | null): ResourceState<T> {
  const tr = useT()
  const [data, setData] = React.useState<T | undefined>()
  const [error, setError] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(Boolean(url))
  const version = React.useRef(0)
  const controller = React.useRef<AbortController | null>(null)

  const refresh = React.useCallback(async () => {
    const ticket = ++version.current
    controller.current?.abort()
    if (!url) {
      setData(undefined)
      setError(null)
      setLoading(false)
      return
    }
    const nextController = new AbortController()
    controller.current = nextController
    setLoading(true)
    try {
      const result = await apiGet<T>(url, { signal: nextController.signal })
      if (ticket !== version.current) return
      setData(result)
      setError(null)
    } catch (cause) {
      if (ticket !== version.current || (cause instanceof Error && cause.name === "AbortError")) return
      setError(cause instanceof Error ? cause.message : tr("请求失败，请稍后重试"))
    } finally {
      if (ticket === version.current) setLoading(false)
    }
  }, [tr, url])

  React.useEffect(() => {
    void refresh()
    return () => {
      version.current += 1
      controller.current?.abort()
    }
  }, [refresh])

  return { data, error, loading, refresh, setData }
}

export function useUniverseList<T>(url: string | null) {
  const resource = useUniverseResource<ItemsResponse<T>>(url)
  const items = resource.data?.items ?? []
  const setItems = React.useCallback((updater: T[] | ((prev: T[]) => T[])) => {
    resource.setData((prev) => ({
      items: typeof updater === "function" ? updater(prev?.items ?? []) : updater,
    }))
  }, [resource.setData])
  return { ...resource, items, setItems }
}

interface UpdatedRecord {
  updatedAt: string
}

export type UniverseWrite = ReturnType<typeof useUniverseWrite>

export function useUniverseWrite() {
  const tr = useT()
  const { toast } = useToast()

  const fail = React.useCallback((cause: unknown) => {
    toast({
      title: tr("操作失败"),
      description: cause instanceof Error ? cause.message : tr("请求失败，请稍后重试"),
      tone: "error",
      duration: 6000,
    })
  }, [toast, tr])

  const success = React.useCallback((title: string) => {
    toast({ title, tone: "success" })
  }, [toast])

  const create = React.useCallback(async <T,>(operation: () => Promise<T>, title: string): Promise<T | null> => {
    try {
      const result = await operation()
      success(title)
      return result
    } catch (cause) {
      fail(cause)
      return null
    }
  }, [fail, success])

  /** A 409 refreshes the source of truth and asks the author to review; it never retries. */
  const update = React.useCallback(async <T extends UpdatedRecord,>(
    url: string,
    current: T,
    patch: Record<string, unknown>,
    refresh: () => Promise<unknown>,
    title: string,
    onConflict?: () => void,
  ): Promise<T | null> => {
    try {
      const result = await apiPatch<T>(url, { ...patch, expectedUpdatedAt: current.updatedAt })
      success(title)
      return result
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        await refresh().catch(() => undefined)
        toast({
          title: tr("保存冲突"),
          description: tr("资料已有新修改，已刷新，请核对后再保存。"),
          tone: "error",
          duration: 7000,
        })
        onConflict?.()
      } else {
        fail(cause)
      }
      return null
    }
  }, [fail, success, toast, tr])

  const remove = React.useCallback(async (operation: () => Promise<unknown>, title: string): Promise<boolean> => {
    try {
      await operation()
      success(title)
      return true
    } catch (cause) {
      fail(cause)
      return false
    }
  }, [fail, success])

  return { create, update, remove, fail, success }
}

export function WorkbenchError({ message, onRetry }: { message: string; onRetry: () => Promise<unknown> }) {
  const tr = useT()
  return (
    <div role="alert" className="rounded-md border border-danger/25 bg-danger/5 p-3 text-[12px] text-danger">
      <p className="break-words">{message}</p>
      <Button variant="ghost" size="sm" className="mt-2" onClick={() => void onRetry()}>{tr("重新加载")}</Button>
    </div>
  )
}

export function WorkbenchLoading() {
  const tr = useT()
  return <div className="flex items-center gap-2 p-4 text-[12px] text-ink-3" role="status"><Spinner size="sm" />{tr("加载中…")}</div>
}

export function splitList(value: string): string[] {
  return value.split(/[\n,，]/).map((item) => item.trim()).filter(Boolean)
}

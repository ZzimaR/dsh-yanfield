/**
 * Yanfield standalone local server (M0).
 *
 * Runs the same route table as the DSH plugin, but on a private loopback
 * HTTP server with a local auth adapter instead of Harness session auth.
 * The browser half is served as static files; API stays under /yanfield so
 * the shared client API layer needs no changes.
 *
 * Model access: no Harness bridge is installed, so /api/providers/harness
 * reports no routes and the direct DeepSeek / demo providers are used.
 *
 * CLI: node dist/standalone/server.mjs
 *   YANFIELD_PORT      port to listen on (default 4780, 0 = ephemeral)
 *   YANFIELD_DB_PATH   database file (default: system user data directory)
 *
 * The desktop shell imports startLocalServer() and runs it in-process.
 */
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { handleHttp } from "../src/http"
import { ensureReady } from "../src/yanfield/lib/seed"
import { reconcileInterruptedRuns } from "../src/yanfield/lib/db/runtime-reconcile"
import { startBackupScheduler } from "../src/yanfield/lib/backup-schedule"
import { reconcileRecoveryJournals } from "../src/yanfield/lib/backup/recovery-reconcile"
import { mcpManager } from "../src/yanfield/lib/mcp/manager"

const PREFIX = "/yanfield"

const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/icon.svg": { file: "icon.svg", type: "image/svg+xml" },
}

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name]
  return Array.isArray(raw) ? raw[0] ?? "" : raw ?? ""
}

/**
 * Local auth adapter: only loopback hosts, and any browser-sent Origin must
 * be this server's own origin (blocks cross-site requests and DNS rebinding).
 */
function createLocalConnection(port: () => number) {
  return {
    requestRejection({ headers }: { headers: Record<string, string | string[] | undefined> }): number | null {
      const host = headerValue(headers, "host").split(":")[0].toLowerCase()
      if (host !== "127.0.0.1" && host !== "localhost" && host !== "[::1]") return 403
      const origin = headerValue(headers, "origin")
      if (origin) {
        const allowed = [`http://127.0.0.1:${port()}`, `http://localhost:${port()}`]
        if (!allowed.includes(origin.replace(/\/$/, ""))) return 403
      }
      return null
    },
  }
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, staticDir: string, entry: { file: string; type: string }): void {
  let body: Buffer
  try {
    body = fs.readFileSync(path.join(staticDir, entry.file))
  } catch {
    res.statusCode = 500
    res.setHeader("content-type", "application/json; charset=utf-8")
    res.end(JSON.stringify({ error: "独立版静态资源缺失，请先运行 npm run build:standalone" }))
    return
  }
  res.statusCode = 200
  res.setHeader("content-type", entry.type)
  res.setHeader("cache-control", "no-store")
  res.setHeader("content-length", body.length)
  if (req.method === "HEAD") res.end()
  else res.end(body)
}

export interface LocalServerOptions {
  /** Default 4780; 0 picks an ephemeral port. */
  port?: number
  /** Directory holding index.html / app.js / icon.svg. Defaults to the bundle's own directory. */
  staticDir?: string
  /** Print the machine-readable ready line (CLI and smoke). Default true. */
  announce?: boolean
}

export interface LocalServerHandle {
  url: string
  port: number
  close(): Promise<void>
}

export async function startLocalServer(options: LocalServerOptions = {}): Promise<LocalServerHandle> {
  const requestedPort = options.port ?? 4780
  const staticDir = options.staticDir ?? path.dirname(fileURLToPath(import.meta.url))
  let actualPort = requestedPort
  const connection = createLocalConnection(() => actualPort)
  const ctx = { get: (name: string) => (name === "connection" ? connection : undefined) }

  await ensureReady()
  await reconcileRecoveryJournals().catch(() => undefined)
  reconcileInterruptedRuns()

  const server = http.createServer((req, res) => {
    const url = (req.url ?? "/").split("?")[0]
    if (url.startsWith(PREFIX)) {
      void handleHttp(ctx, req, res, PREFIX)
      return
    }
    const entry = STATIC_FILES[url]
    if (entry && (req.method === "GET" || req.method === "HEAD")) {
      serveStatic(req, res, staticDir, entry)
      return
    }
    res.statusCode = 404
    res.setHeader("content-type", "application/json; charset=utf-8")
    res.end(JSON.stringify({ error: "接口不存在" }))
  })

  await new Promise<void>((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.removeListener("listening", onListening)
      reject(error)
    }
    const onListening = () => {
      server.removeListener("error", onError)
      resolve()
    }
    server.once("error", onError)
    server.once("listening", onListening)
    server.listen(requestedPort, "127.0.0.1")
  })

  const address = server.address()
  actualPort = typeof address === "object" && address ? address.port : requestedPort
  const stopBackupScheduler = startBackupScheduler()
  const url = `http://127.0.0.1:${actualPort}`
  if (options.announce !== false) {
    // Machine-readable line for scripts; no absolute user paths in logs.
    console.log(JSON.stringify({ event: "yanfield-standalone-ready", url }))
    console.log(`[yanfield] 砚田独立版已启动：${url}（数据目录见「设置 → 数据」）`)
  }

  return {
    url,
    port: actualPort,
    close: async () => {
      stopBackupScheduler()
      await mcpManager.shutdown()
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        setTimeout(() => resolve(), 3000).unref()
      })
    },
  }
}

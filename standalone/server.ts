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
 * Usage: node dist/standalone/server.mjs
 *   YANFIELD_PORT      port to listen on (default 4780, 0 = ephemeral)
 *   YANFIELD_DB_PATH   database file (default: system user data directory)
 */
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { handleHttp } from "../src/http"
import { ensureReady } from "../src/yanfield/lib/seed"

const PREFIX = "/yanfield"
const staticDir = path.dirname(fileURLToPath(import.meta.url))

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

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, entry: { file: string; type: string }): void {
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

async function main(): Promise<void> {
  const rawPort = Number(process.env.YANFIELD_PORT ?? "4780")
  const requestedPort = Number.isInteger(rawPort) && rawPort >= 0 && rawPort <= 65535 ? rawPort : 4780
  let actualPort = requestedPort
  const connection = createLocalConnection(() => actualPort)
  const ctx = { get: (name: string) => (name === "connection" ? connection : undefined) }

  await ensureReady()

  const server = http.createServer((req, res) => {
    const url = (req.url ?? "/").split("?")[0]
    if (url.startsWith(PREFIX)) {
      void handleHttp(ctx, req, res, PREFIX)
      return
    }
    const entry = STATIC_FILES[url]
    if (entry && (req.method === "GET" || req.method === "HEAD")) {
      serveStatic(req, res, entry)
      return
    }
    res.statusCode = 404
    res.setHeader("content-type", "application/json; charset=utf-8")
    res.end(JSON.stringify({ error: "接口不存在" }))
  })

  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(`[yanfield] 端口 ${requestedPort} 已被占用：可能已有一个砚田独立版在运行。可设置 YANFIELD_PORT 换一个端口。`)
    } else {
      console.error("[yanfield] 本地服务启动失败：", error.message)
    }
    process.exit(1)
  })

  server.listen(requestedPort, "127.0.0.1", () => {
    const address = server.address()
    actualPort = typeof address === "object" && address ? address.port : requestedPort
    const url = `http://127.0.0.1:${actualPort}`
    // Machine-readable line for scripts; no absolute user paths in logs.
    console.log(JSON.stringify({ event: "yanfield-standalone-ready", url }))
    console.log(`[yanfield] 砚田独立版已启动：${url}（数据目录见「设置 → 数据」）`)
  })

  const shutdown = () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 3000).unref()
  }
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

void main()

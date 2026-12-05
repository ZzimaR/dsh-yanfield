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
import { randomBytes, timingSafeEqual } from "node:crypto"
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
const SESSION_COOKIE = "yf_session"

const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/theme-init.js": { file: "theme-init.js", type: "text/javascript; charset=utf-8" },
  "/icon.svg": { file: "icon.svg", type: "image/svg+xml" },
}

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name]
  return Array.isArray(raw) ? raw[0] ?? "" : raw ?? ""
}

function tokensMatch(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false
  const left = Buffer.from(candidate, "utf8")
  const right = Buffer.from(expected, "utf8")
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function parseHost(rawHost: string): { hostname: string; port: string } | null {
  const value = rawHost.trim()
  if (!value || /[\s/@\\]/.test(value)) return null
  try {
    const parsed = new URL(`http://${value}`)
    const hostname = parsed.hostname.toLowerCase()
    if (hostname !== "127.0.0.1" && hostname !== "localhost" && hostname !== "[::1]") return null
    return { hostname, port: parsed.port }
  } catch {
    return null
  }
}

function extractToken(headers: Record<string, string | string[] | undefined>): string {
  const headerToken = headerValue(headers, "x-yanfield-token").trim()
  if (headerToken) return headerToken
  const auth = headerValue(headers, "authorization").trim()
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim()
  const cookieHeader = headerValue(headers, "cookie")
  if (cookieHeader) {
    for (const part of cookieHeader.split(";")) {
      const idx = part.indexOf("=")
      if (idx <= 0) continue
      const key = part.slice(0, idx).trim()
      if (key === SESSION_COOKIE) return part.slice(idx + 1).trim()
    }
  }
  return ""
}

function applySecurityHeaders(res: http.ServerResponse, isHtml: boolean): void {
  res.setHeader("x-content-type-options", "nosniff")
  res.setHeader("x-frame-options", "DENY")
  res.setHeader("referrer-policy", "no-referrer")
  if (isHtml) {
    res.setHeader(
      "content-security-policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    )
  }
}

/**
 * Local auth adapter: only loopback hosts, same-origin checks, and a per-run
 * CSPRNG session token (cookie or header) to block cross-site / local CSRF/RCE.
 */
function createLocalConnection(port: () => number, sessionToken: string) {
  return {
    requestRejection({ headers }: { headers: Record<string, string | string[] | undefined> }): number | null {
      const parsedHost = parseHost(headerValue(headers, "host"))
      if (!parsedHost) return 403
      const currentPort = String(port())
      if (parsedHost.port && parsedHost.port !== currentPort) return 403
      const origin = headerValue(headers, "origin").trim()
      if (origin) {
        const allowed = [
          `http://127.0.0.1:${currentPort}`,
          `http://localhost:${currentPort}`,
          `http://[::1]:${currentPort}`,
        ]
        if (!allowed.includes(origin.replace(/\/$/, ""))) return 403
      }
      const secFetchSite = headerValue(headers, "sec-fetch-site").trim().toLowerCase()
      if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") return 403
      if (!tokensMatch(extractToken(headers), sessionToken)) return 401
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
    applySecurityHeaders(res, false)
    res.setHeader("content-type", "application/json; charset=utf-8")
    res.end(JSON.stringify({ error: "独立版静态资源缺失，请先运行 npm run build:standalone" }))
    return
  }
  res.statusCode = 200
  applySecurityHeaders(res, entry.type.startsWith("text/html"))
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
  /** Optional explicit per-run session token. */
  authToken?: string
}

export interface LocalServerHandle {
  url: string
  authUrl: string
  token: string
  port: number
  close(): Promise<void>
}

export async function startLocalServer(options: LocalServerOptions = {}): Promise<LocalServerHandle> {
  const requestedPort = options.port ?? 4780
  const staticDir = options.staticDir ?? path.dirname(fileURLToPath(import.meta.url))
  const sessionToken = options.authToken?.trim() || process.env.YANFIELD_LOCAL_TOKEN?.trim() || randomBytes(32).toString("hex")
  let actualPort = requestedPort
  const connection = createLocalConnection(() => actualPort, sessionToken)
  const ctx = { get: (name: string) => (name === "connection" ? connection : undefined) }

  await ensureReady()
  await reconcileRecoveryJournals().catch(() => undefined)
  reconcileInterruptedRuns()

  const server = http.createServer((req, res) => {
    const parsedHost = parseHost(headerValue(req.headers, "host"))
    if (!parsedHost || (parsedHost.port && parsedHost.port !== String(actualPort))) {
      res.statusCode = 403
      applySecurityHeaders(res, false)
      res.setHeader("content-type", "application/json; charset=utf-8")
      res.end(JSON.stringify({ error: "拒绝非本机回环 Host 访问" }))
      return
    }
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1")
    const pathname = parsedUrl.pathname
    if (pathname.startsWith(PREFIX)) {
      void handleHttp(ctx, req, res, PREFIX)
      return
    }
    const entry = STATIC_FILES[pathname]
    if (entry && (req.method === "GET" || req.method === "HEAD")) {
      if (pathname === "/" || pathname === "/index.html") {
        const queryToken = parsedUrl.searchParams.get("token") ?? ""
        if (req.method === "GET" && tokensMatch(queryToken, sessionToken)) {
          res.statusCode = 302
          applySecurityHeaders(res, false)
          res.setHeader("set-cookie", `${SESSION_COOKIE}=${sessionToken}; HttpOnly; SameSite=Strict; Path=/`)
          res.setHeader("location", "/")
          res.setHeader("cache-control", "no-store")
          res.end()
          return
        }
        if (!tokensMatch(extractToken(req.headers), sessionToken)) {
          const unauthorizedHtml = Buffer.from(
            "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\" /><title>未授权</title></head><body><h1>需要本地会话令牌</h1><p>请使用启动终端中打印的完整带令牌链接访问砚田独立版。</p></body></html>",
            "utf8",
          )
          res.statusCode = 401
          applySecurityHeaders(res, true)
          res.setHeader("content-type", "text/html; charset=utf-8")
          res.setHeader("cache-control", "no-store")
          res.setHeader("content-length", unauthorizedHtml.length)
          if (req.method === "HEAD") res.end()
          else res.end(unauthorizedHtml)
          return
        }
      }
      serveStatic(req, res, staticDir, entry)
      return
    }
    res.statusCode = 404
    applySecurityHeaders(res, false)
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
  const authUrl = `${url}/?token=${sessionToken}`
  if (options.announce !== false) {
    // Machine-readable line for scripts; no absolute user paths in logs.
    console.log(JSON.stringify({ event: "yanfield-standalone-ready", url, authUrl, token: sessionToken }))
    console.log(`[yanfield] 砚田独立版已启动：${authUrl}（数据目录见「设置 → 数据」）`)
  }

  return {
    url,
    authUrl,
    token: sessionToken,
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

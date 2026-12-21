import { Readable } from "node:stream"

// Drive the real plugin handler without opening a port. Both smoke tests and live evaluations use this adapter.
export function hostRequest(handler, method, url, body, requestHeaders = body ? { "content-type": "application/json" } : {}, peer) {
  const req = Readable.from(body ? [Buffer.from(body)] : [])
  req.method = method
  req.url = url
  req.headers = requestHeaders
  const chunks = []
  let status = 0
  const headers = {}
  const res = {
    statusCode: 0,
    setHeader(name, value) { headers[name.toLowerCase()] = value },
    write(chunk) { chunks.push(Buffer.from(chunk)); return true },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      status = this.statusCode
    },
    on() {},
    off() {},
    get destroyed() { return false },
    get headersSent() { return false },
  }
  return handler(req, res, peer).then(() => {
    const buffer = Buffer.concat(chunks)
    const text = buffer.toString("utf8")
    return { status: status || res.statusCode, body: text, buffer, headers }
  })
}

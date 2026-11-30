/**
 * Build the desktop shell into dist/desktop/ (main.cjs + generated icons).
 * Run after scripts/build-standalone.mjs: the shell serves dist/standalone.
 * The DSH plugin artifacts are not touched.
 */
import { build } from "esbuild"
import { existsSync, statSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import zlib from "node:zlib"
import { assertOfflineArtifacts } from "./offline-resources.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const outDir = path.join(root, "dist", "desktop")
const resourcesDir = path.join(outDir, "resources")

if (!existsSync(path.join(root, "dist", "standalone", "server.mjs"))) {
  console.error("[yanfield] 缺少 dist/standalone：请先运行 npm run build:standalone")
  process.exit(1)
}

/* ------------------------------ tiny PNG encoder ------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, "ascii"), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function encodePNG(size, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8  // bit depth
  ihdr[9] = 6  // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

/** 宣纸底 + 朱红田字格 + 一点墨，与 icon.svg 同一意象。 */
function drawIcon(size) {
  const px = Buffer.alloc(size * size * 4)
  const paper = [247, 243, 234, 255]
  const red = [176, 58, 46, 255]
  const ink = [43, 43, 43, 255]
  const set = (x, y, c) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    px.set(c, (y * size + x) * 4)
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) set(x, y, paper)
  const m = Math.max(1, Math.round(size * 0.08))
  const w = Math.max(1, Math.round(size * 0.045))
  for (let x = m; x < size - m; x++) for (let t = 0; t < w; t++) { set(x, m + t, red); set(x, size - m - 1 - t, red) }
  for (let y = m; y < size - m; y++) for (let t = 0; t < w; t++) { set(m + t, y, red); set(size - m - 1 - t, y, red) }
  const mid = Math.floor(size / 2)
  const dash = Math.max(2, Math.round(size * 0.06))
  const half = Math.max(1, Math.floor(w / 2))
  for (let x = m + w; x < size - m - w; x++) {
    if (Math.floor((x - m) / dash) % 2 === 0) for (let t = 0; t < half; t++) set(x, mid + t, red)
  }
  for (let y = m + w; y < size - m - w; y++) {
    if (Math.floor((y - m) / dash) % 2 === 0) for (let t = 0; t < half; t++) set(mid + t, y, red)
  }
  const cx = Math.floor(size * 0.72)
  const cy = Math.floor(size * 0.72)
  const r = Math.max(2, Math.round(size * 0.09))
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
    if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) set(x, y, ink)
  }
  return px
}

/* ------------------------------ bundle ------------------------------ */

await mkdir(resourcesDir, { recursive: true })
await writeFile(path.join(resourcesDir, "icon.png"), encodePNG(256, drawIcon(256)))
await writeFile(path.join(resourcesDir, "tray.png"), encodePNG(32, drawIcon(32)))

await build({
  entryPoints: [path.join(root, "desktop", "main.ts")],
  outfile: path.join(outDir, "main.cjs"),
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node22",
  external: ["electron"],
  alias: {
    "next/server": path.join(root, "src", "shims", "next-server.ts"),
  },
  plugins: [{
    name: "yanfield-at",
    setup(build) {
      build.onResolve({ filter: /^@\// }, (args) => {
        const deskRoot = path.join(root, "src", "yanfield")
        if (args.path === "@/package.json") return { path: path.join(root, "package.json") }
        const base = path.join(deskRoot, args.path.slice(2))
        const candidates = [
          base,
          ...[".tsx", ".ts", ".jsx", ".js", ".mjs", ".css"].map((ext) => base + ext),
          ...["tsx", "ts", "js"].map((ext) => path.join(base, `index.${ext}`)),
        ]
        const found = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile())
        if (!found) return { errors: [{ text: `找不到 ${args.path}` }] }
        return { path: found }
      })
    },
  }],
  legalComments: "none",
  logLevel: "info",
  // The desktop shell always passes staticDir; no CLI auto-run lives in server.ts.
  define: { "import.meta.url": '""' },
  banner: { js: "// yanfield desktop shell. Built by scripts/build-desktop.mjs." },
})

await build({
  entryPoints: [path.join(root, "desktop", "preload.ts")],
  outfile: path.join(outDir, "preload.cjs"),
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node22",
  external: ["electron"],
  legalComments: "none",
  logLevel: "info",
})

await assertOfflineArtifacts(outDir, root)
console.log("[yanfield] built dist/desktop (main.cjs + preload.cjs + resources; offline resource gate ok)")

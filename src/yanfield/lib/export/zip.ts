import { zipSync, type Zippable } from "fflate";

export interface ZipEntry {
  name: string;
  data: Buffer | string;
  /** EPUB requires the first mimetype entry to be stored. Other entries may compress. */
  compress?: boolean;
}

function validateName(name: string): void {
  if (!name || name.length > 240 || name.includes("\0") || name.includes("\\") || name.startsWith("/") || name.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("ZIP 文件名不安全");
  }
  if (Buffer.byteLength(name, "utf8") > 240) throw new Error("ZIP 文件名过长");
}

/** Deterministic ZIP writer for local document exports. No encryption or ZIP64. */
export function createZip(entries: ZipEntry[]): Buffer {
  if (!entries.length || entries.length > 10000) throw new Error("ZIP 条目数量无效");
  const files: Zippable = {};
  let totalInput = 0;
  for (const entry of entries) {
    validateName(entry.name);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    totalInput += data.length;
    if (totalInput > 128 * 1024 * 1024) throw new Error("ZIP 内容过大");
    files[entry.name] = [data, { level: entry.compress === false ? 0 : 6 }];
  }
  return Buffer.from(zipSync(files, { level: 6, mtime: new Date("1980-01-01T00:00:00Z") }));
}

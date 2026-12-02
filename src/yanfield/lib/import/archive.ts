/** ZIP/GZ 安全读取：全程内存，不落盘。 */

import { gunzipSync } from "node:zlib";
import { unzipSync } from "fflate";
import {
  MAX_IMPORT_ENTRY,
  MAX_IMPORT_FILE,
  MAX_IMPORT_TEXT,
  MAX_IMPORT_ZIP_ENTRIES,
  MAX_ZIP_RATIO,
  ZIP_RATIO_MIN_BYTES,
} from "./limits";
import { ImportError, type ImportWarning } from "./types";

export interface SafeZipEntry {
  name: string;
  bytes: Uint8Array;
}

export interface ZipReadResult {
  entries: SafeZipEntry[];
  warnings: ImportWarning[];
}

const SYSTEM_PATHS = [".ds_store", "thumbs.db"];

export function isSystemArchiveEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith("__macosx/") || SYSTEM_PATHS.some((file) => lower === file || lower.endsWith(`/${file}`));
}

/** 只接受归档内相对 POSIX 路径；目录由调用方先过滤。 */
export function safeArchivePath(name: string): string {
  if (!name || name.includes("\\") || name.includes("\0") || /[\u0000-\u001f]/.test(name)) {
    throw new ImportError("压缩包包含不安全的文件路径", "IMPORT_ARCHIVE_UNSAFE");
  }
  if (name.startsWith("/") || /^[a-zA-Z]:/.test(name) || name.startsWith("//")) {
    throw new ImportError("压缩包包含绝对路径", "IMPORT_ARCHIVE_UNSAFE");
  }
  if (Buffer.byteLength(name, "utf8") > 240) {
    throw new ImportError("压缩包内文件名过长", "IMPORT_ARCHIVE_UNSAFE");
  }
  const parts = name.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new ImportError("压缩包包含路径穿越片段", "IMPORT_ARCHIVE_UNSAFE");
  }
  return parts.join("/");
}

function assertZipSize(bytes: Uint8Array): void {
  if (bytes.length > MAX_IMPORT_FILE) {
    throw new ImportError("文件过大，最大支持 31MB", "IMPORT_FILE_TOO_LARGE", 413);
  }
}

export function readZipArchive(
  bytes: Uint8Array,
  options: { allow?: (name: string) => boolean; maxEntries?: number; warnUnsupported?: boolean } = {},
): ZipReadResult {
  assertZipSize(bytes);
  const warnings: ImportWarning[] = [];
  let entryCount = 0;
  let totalOriginal = 0;
  const seen = new Set<string>();
  let extracted: Record<string, Uint8Array>;
  try {
    extracted = unzipSync(bytes, {
      filter: (info) => {
        entryCount += 1;
        if (entryCount > (options.maxEntries ?? MAX_IMPORT_ZIP_ENTRIES)) {
          throw new ImportError("压缩包条目过多", "IMPORT_ARCHIVE_TOO_LARGE", 413);
        }
        if (info.name.endsWith("/")) return false;
        const safe = safeArchivePath(info.name);
        const lower = safe.toLowerCase();
        if (seen.has(lower)) {
          throw new ImportError("压缩包包含大小写重名文件", "IMPORT_ARCHIVE_UNSAFE");
        }
        seen.add(lower);
        if (isSystemArchiveEntry(safe)) {
          warnings.push({ code: "IMPORT_IGNORED_SYSTEM_FILE", message: "已跳过系统文件", sourcePath: safe });
          return false;
        }
        if (info.originalSize > MAX_IMPORT_ENTRY) {
          throw new ImportError("压缩包单文件解压后超过 32MB", "IMPORT_ARCHIVE_TOO_LARGE", 413);
        }
        totalOriginal += info.originalSize;
        if (totalOriginal > MAX_IMPORT_TEXT) {
          throw new ImportError("压缩包解压后内容超过安全上限", "IMPORT_ARCHIVE_TOO_LARGE", 413);
        }
        if (
          info.originalSize >= ZIP_RATIO_MIN_BYTES &&
          info.size > 0 &&
          info.originalSize / info.size > MAX_ZIP_RATIO
        ) {
          throw new ImportError("压缩包压缩比异常，已按 Zip Bomb 拒绝", "IMPORT_ZIP_BOMB", 413);
        }
        if (options.allow && !options.allow(safe)) {
          if (options.warnUnsupported !== false) {
            warnings.push({ code: "IMPORT_IGNORED_UNSUPPORTED_ENTRY", message: "已跳过不支持的文件", sourcePath: safe });
          }
          return false;
        }
        return true;
      },
    });
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(
      error instanceof Error ? `压缩包无法解析：${error.message}` : "压缩包无法解析",
      "IMPORT_ARCHIVE_UNSAFE",
    );
  }

  const entries = Object.entries(extracted).map(([name, content]) => ({ name: safeArchivePath(name), bytes: content }));
  if (!entries.length) throw new ImportError("压缩包中没有可导入的文本文件", "IMPORT_EMPTY");
  return { entries, warnings };
}

export function gunzipManuscript(bytes: Uint8Array): Uint8Array {
  if (bytes.length > MAX_IMPORT_FILE) {
    throw new ImportError("文件过大，最大支持 31MB", "IMPORT_FILE_TOO_LARGE", 413);
  }
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    throw new ImportError("不是有效的 gzip 文件", "IMPORT_UNSUPPORTED_FORMAT");
  }
  let output: Uint8Array;
  try {
    output = gunzipSync(bytes, { maxOutputLength: MAX_IMPORT_TEXT });
  } catch {
    throw new ImportError("gzip 解压失败或解压后超过安全上限", "IMPORT_ARCHIVE_TOO_LARGE", 413);
  }
  if (output.length >= 262) {
    const marker = new TextDecoder("latin1").decode(output.subarray(257, 262));
    if (marker === "ustar") throw new ImportError("不支持 tar 归档，请解压后上传文本", "IMPORT_UNSUPPORTED_FORMAT");
  }
  return output;
}

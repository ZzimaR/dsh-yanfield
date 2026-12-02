/** BOM / UTF-8 / GB18030 解码，禁止静默 U+FFFD。 */

import { ImportError, type ImportEncoding, type ImportWarning } from "./types";

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];
const UTF16BE_BOM = [0xfe, 0xff];

function hasPrefix(bytes: Uint8Array, prefix: number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

function hasNul(bytes: Uint8Array): boolean {
  for (const byte of bytes) if (byte === 0) return true;
  return false;
}

function decode(bytes: Uint8Array, encoding: ImportEncoding): string {
  const label = encoding === "gb18030" ? "gb18030" : encoding;
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch {
    throw new ImportError("无法识别文件编码（支持 UTF-8 / UTF-16 / GB18030）", "IMPORT_ENCODING_FAILED");
  }
}

export interface DecodedImportText {
  text: string;
  encoding: ImportEncoding;
  warnings: ImportWarning[];
}

export function decodeImportText(bytes: Uint8Array): DecodedImportText {
  if (!bytes.length) throw new ImportError("文件内容为空", "IMPORT_EMPTY");

  if (hasPrefix(bytes, UTF8_BOM)) {
    return { text: decode(bytes.subarray(3), "utf-8"), encoding: "utf-8", warnings: [] };
  }
  if (hasPrefix(bytes, UTF16LE_BOM)) {
    return { text: decode(bytes.subarray(2), "utf-16le"), encoding: "utf-16le", warnings: [] };
  }
  if (hasPrefix(bytes, UTF16BE_BOM)) {
    return { text: decode(bytes.subarray(2), "utf-16be"), encoding: "utf-16be", warnings: [] };
  }

  if (hasNul(bytes)) {
    throw new ImportError("文件看起来是二进制内容，不能作为文稿导入", "IMPORT_BINARY_CONTENT");
  }

  try {
    return { text: decode(bytes, "utf-8"), encoding: "utf-8", warnings: [] };
  } catch {
    // UTF-8 失败后按中文旧稿常见的 GB18030 再试一次。
  }
  try {
    return {
      text: decode(bytes, "gb18030"),
      encoding: "gb18030",
      warnings: [{
        code: "IMPORT_ENCODING_FALLBACK",
        message: "文件不是有效 UTF-8，已按 GB18030 解码，请核对中文是否正常",
      }],
    };
  } catch {
    throw new ImportError("无法识别文件编码（支持 UTF-8 / UTF-16 / GB18030）", "IMPORT_ENCODING_FAILED");
  }
}

/** XML 只接受 UTF-8（BOM 可有可无），并拒绝 NUL。 */
export function decodeXmlText(bytes: Uint8Array): string {
  const source = hasPrefix(bytes, UTF8_BOM) ? bytes.subarray(3) : bytes;
  if (hasNul(source)) throw new ImportError("XML 内容包含 NUL，无法解析", "IMPORT_XML_UNSAFE");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(source);
  } catch {
    throw new ImportError("XML 不是有效 UTF-8", "IMPORT_XML_UNSAFE");
  }
}

import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { getDbPath } from "@/lib/db";
import { uid } from "@/lib/ui/cn";
import type { AssetFile } from "@/lib/types";
import { assetRelativePath, validAssetMetadata } from "./asset-policy";
import { deleteAsset, getAsset, insertAsset, listAssets } from "./repo";

const MAX_IMAGE_DIMENSION = 20_000;
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_NOVEL_ASSET_BYTES = 100 * 1024 * 1024;
const MAX_NOVEL_ASSETS = 100;

function dataRoot(): string {
  return path.dirname(getDbPath());
}

function safeAssetPath(relativePath: string): string {
  const root = path.resolve(dataRoot());
  const target = path.resolve(root, relativePath);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error("资产路径不安全");
  return target;
}

function safeName(value: string): string {
  const name = path.basename(value).replace(/[\u0000-\u001f<>:"/\\|?*]/g, "_").trim();
  return (name || "image").slice(0, 120);
}

function matchesMime(bytes: Buffer, mime: string): boolean {
  if (mime === "image/png") return bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && bytes.toString("ascii", 12, 16) === "IHDR" && bytes.subarray(-12).equals(Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]));
  if (mime === "image/jpeg") return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
  if (mime === "image/webp") return bytes.length >= 20 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) === bytes.length - 8;
  return false;
}

function pngDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 33 || bytes.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function jpegDimensions(bytes: Buffer): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1];
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    if (offset + 2 > bytes.length) return null;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return null;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (length < 7) return null;
      return { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) };
    }
    offset += length;
  }
  return null;
}

function webpDimensions(bytes: Buffer): { width: number; height: number } | null {
  const type = bytes.toString("ascii", 12, 16);
  if (type === "VP8X" && bytes.length >= 30) return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
  if (type === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
    const b1 = bytes[21], b2 = bytes[22], b3 = bytes[23], b4 = bytes[24];
    return { width: 1 + b1 + ((b2 & 0x3f) << 8), height: 1 + (b2 >> 6) + (b3 << 2) + ((b4 & 0x0f) << 10) };
  }
  if (type === "VP8 " && bytes.length >= 30 && bytes.subarray(23, 26).equals(Buffer.from([0x9d, 0x01, 0x2a]))) {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

function imageDimensions(bytes: Buffer, mime: string): { width: number; height: number } {
  const dimensions = mime === "image/png" ? pngDimensions(bytes) : mime === "image/jpeg" ? jpegDimensions(bytes) : webpDimensions(bytes);
  if (!dimensions || dimensions.width <= 0 || dimensions.height <= 0 || dimensions.width > MAX_IMAGE_DIMENSION || dimensions.height > MAX_IMAGE_DIMENSION || dimensions.width * dimensions.height > MAX_IMAGE_PIXELS) {
    throw new Error("图片尺寸无效或像素过多");
  }
  return dimensions;
}

export function validAssetBytes(asset: AssetFile, bytes: Buffer): boolean {
  try {
    return bytes.length === asset.size
      && matchesMime(bytes, asset.mime)
      && createHash("sha256").update(bytes).digest("hex") === asset.sha256
      && Boolean(imageDimensions(bytes, asset.mime));
  } catch {
    return false;
  }
}

function decodeImage(dataBase64: string, mime: string): Buffer {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(dataBase64) || dataBase64.length > 7_000_000) throw new Error("图片数据无效");
  const bytes = Buffer.from(dataBase64, "base64");
  if (!bytes.length || bytes.toString("base64").replace(/=+$/, "") !== dataBase64.replace(/=+$/, "")) throw new Error("图片数据无效");
  if (!matchesMime(bytes, mime)) throw new Error("图片格式与内容不匹配");
  imageDimensions(bytes, mime);
  return bytes;
}

async function ensureSafeParent(target: string): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true });
  const root = await realpath(dataRoot());
  const expected = path.join(root, "assets");
  const actual = await realpath(path.dirname(target));
  if (actual !== expected) throw new Error("资产目录不安全");
}

async function ensureRegularFile(target: string): Promise<void> {
  const info = await lstat(target);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("资产文件不安全");
}

export async function saveAssetImage(input: { novelId: string; name: string; mime: string; dataBase64: string; width?: number | null; height?: number | null }): Promise<AssetFile> {
  const bytes = decodeImage(input.dataBase64, input.mime);
  const existing = listAssets(input.novelId);
  if (existing.length >= MAX_NOVEL_ASSETS || existing.reduce((sum, asset) => sum + asset.size, 0) + bytes.length > MAX_NOVEL_ASSET_BYTES) throw new Error("作品资产数量或容量已达上限");
  const id = uid("asset");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const relativePath = assetRelativePath(id, input.mime, sha256);
  if (!relativePath) throw new Error("不支持的图片格式");
  const dimensions = imageDimensions(bytes, input.mime);
  if (!validAssetMetadata({ id, mime: input.mime, size: bytes.length, sha256, relativePath })) throw new Error("图片元数据无效");
  const target = safeAssetPath(relativePath);
  await ensureSafeParent(target);
  try {
    await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
  } catch {
    throw new Error("无法写入图片资产");
  }
  try {
    return insertAsset({
      id, novelId: input.novelId, name: safeName(input.name), relativePath, mime: input.mime,
      size: bytes.length, sha256, width: dimensions.width, height: dimensions.height,
    });
  } catch (error) {
    await unlink(target).catch(() => undefined);
    throw error;
  }
}

export async function readAssetBytes(id: string): Promise<{ asset: AssetFile; bytes: Buffer } | null> {
  const asset = getAsset(id);
  if (!asset || !validAssetMetadata({ id: asset.id, mime: asset.mime, size: asset.size, sha256: asset.sha256, relativePath: asset.relativePath })) return null;
  try {
    const target = safeAssetPath(asset.relativePath);
    await ensureSafeParent(target);
    await ensureRegularFile(target);
    const bytes = await readFile(target);
    if (bytes.length !== asset.size || createHash("sha256").update(bytes).digest("hex") !== asset.sha256) return null;
    return { asset, bytes };
  } catch {
    return null;
  }
}

export async function removeAssetFile(id: string): Promise<void> {
  const asset = getAsset(id);
  if (!asset) return;
  if (!validAssetMetadata({ id: asset.id, mime: asset.mime, size: asset.size, sha256: asset.sha256, relativePath: asset.relativePath })) throw new Error("资产元数据不安全");
  const target = safeAssetPath(asset.relativePath);
  await ensureSafeParent(target);
  try {
    await ensureRegularFile(target);
    await unlink(target).catch(() => undefined);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  deleteAsset(id);
}

export async function removeAssetFiles(assets: AssetFile[]): Promise<void> {
  for (const asset of assets) {
    if (!validAssetMetadata({ id: asset.id, mime: asset.mime, size: asset.size, sha256: asset.sha256, relativePath: asset.relativePath })) continue;
    const target = safeAssetPath(asset.relativePath);
    try { await ensureSafeParent(target) } catch { continue }
    await unlink(target).catch(() => undefined);
  }
}

export async function removeNovelAssetFiles(novelId: string): Promise<void> {
  await removeAssetFiles(listAssets(novelId));
}

export async function restoreAssetBytes(asset: AssetFile, dataBase64: string): Promise<boolean> {
  if (!validAssetMetadata({ id: asset.id, mime: asset.mime, size: asset.size, sha256: asset.sha256, relativePath: asset.relativePath })) return false;
  try {
    const bytes = decodeImage(dataBase64, asset.mime);
    if (bytes.length !== asset.size || createHash("sha256").update(bytes).digest("hex") !== asset.sha256) return false;
    const target = safeAssetPath(asset.relativePath);
    await ensureSafeParent(target);
    try { await ensureRegularFile(target) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
    }
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
      await rename(temp, target);
      return true;
    } finally {
      await unlink(temp).catch(() => undefined);
    }
  } catch {
    return false;
  }
}

export async function assetBytesForBackup(asset: AssetFile): Promise<string | null> {
  const result = await readAssetBytes(asset.id);
  return result ? result.bytes.toString("base64") : null;
}

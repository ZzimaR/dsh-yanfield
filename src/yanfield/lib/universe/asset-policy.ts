import { MOODBOARD_IMAGE_MAX_BYTES, MOODBOARD_IMAGE_TYPES } from "./image-upload";

const EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export function assetRelativePath(id: string, mime: string, sha256: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(id) || !/^[a-f0-9]{64}$/.test(sha256)) return null;
  const extension = EXTENSION[mime];
  return extension ? `assets/${id}-${sha256}.${extension}` : null;
}

export function isSafeAssetRelativePath(value: string): boolean {
  return /^assets\/[A-Za-z0-9_-]+-[a-f0-9]{64}\.(png|jpg|webp)$/.test(value);
}

export function validAssetMetadata(input: { id?: string; mime: string; size: number; sha256: string; relativePath: string }): boolean {
  return MOODBOARD_IMAGE_TYPES.has(input.mime)
    && Number.isInteger(input.size)
    && input.size > 0
    && input.size <= MOODBOARD_IMAGE_MAX_BYTES
    && /^[a-f0-9]{64}$/.test(input.sha256)
    && isSafeAssetRelativePath(input.relativePath)
    && (input.id === undefined || assetRelativePath(input.id, input.mime, input.sha256) === input.relativePath);
}

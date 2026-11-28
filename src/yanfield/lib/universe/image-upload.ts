export const MOODBOARD_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const MOODBOARD_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export type MoodboardImageRead =
  | { ok: true; name: string; mime: string; dataBase64: string; width: number; height: number }
  | { ok: false; reason: "type" | "size" | "read" };

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("read failed"));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

function readDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error("image decode failed"));
    image.src = dataUrl;
  });
}

export async function readMoodboardImage(file: File): Promise<MoodboardImageRead> {
  if (!MOODBOARD_IMAGE_TYPES.has(file.type)) return { ok: false, reason: "type" };
  if (file.size <= 0 || file.size > MOODBOARD_IMAGE_MAX_BYTES) return { ok: false, reason: "size" };
  try {
    const dataUrl = await readAsDataUrl(file);
    const dimensions = await readDimensions(dataUrl);
    return {
      ok: true,
      name: file.name,
      mime: file.type,
      dataBase64: dataUrl.slice(dataUrl.indexOf(",") + 1),
      ...dimensions,
    };
  } catch {
    return { ok: false, reason: "read" };
  }
}

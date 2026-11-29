import { getDbPath } from "@/lib/db";
import { listProviders } from "@/lib/repo";

export function assertExternalTextSafe(text: string): void {
  const dbPath = getDbPath();
  if (dbPath && text.includes(dbPath)) throw new Error("导出内容包含本地路径，请先移除");
  for (const provider of listProviders()) {
    if (provider.apiKey && provider.apiKey.length >= 8 && text.includes(provider.apiKey)) throw new Error("导出内容包含 API Key，请先移除");
  }
}

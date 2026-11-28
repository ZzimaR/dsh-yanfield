import fs from "node:fs";
import path from "node:path";

export function assetDirectory(dbPath: string): string {
  return path.join(path.dirname(dbPath), "assets");
}

export function copyAssetDirectory(sourceDbPath: string, targetDbPath: string): void {
  const source = assetDirectory(sourceDbPath);
  if (!fs.existsSync(source)) return;
  const target = assetDirectory(targetDbPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true, force: true });
}

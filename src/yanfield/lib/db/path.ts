import { resolveDbPath } from "./data-path.mjs";

/** 当前进程实际使用的数据库文件绝对路径 */
let pluginDbPath: { file: string; custom: boolean } | undefined;

export function setPluginDbPath(file: string, custom: boolean): void {
  pluginDbPath = { file, custom };
}

export function hasCustomDbPath(): boolean {
  return pluginDbPath?.custom ?? Boolean(process.env.YANFIELD_DB_PATH?.trim());
}

export function getDbPath(): string {
  return pluginDbPath?.file ?? resolveDbPath();
}

import { get, nowIso, run } from "@/lib/db";
import type { McpServerConfig } from "@/lib/types";

const KEY = "mcpServers";

function sanitize(input: unknown): McpServerConfig[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const servers: McpServerConfig[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const value = item as Record<string, unknown>;
    if (typeof value.id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(value.id) || seen.has(value.id)
      || typeof value.name !== "string" || !value.name.trim() || value.name.length > 120
      || value.transport !== "stdio" || typeof value.command !== "string" || !value.command.trim() || value.command.length > 1000
      || !Array.isArray(value.args) || value.args.length > 20 || value.args.some((arg) => typeof arg !== "string" || arg.length > 2000 || arg.includes("\0"))
      || !Array.isArray(value.allowedTools) || value.allowedTools.length > 100 || value.allowedTools.some((tool) => typeof tool !== "string" || !/^[A-Za-z0-9_.:-]{1,120}$/.test(tool))) continue;
    seen.add(value.id);
    servers.push({
      id: value.id,
      name: value.name.trim(),
      transport: "stdio",
      command: value.command.trim(),
      args: value.args as string[],
      enabled: value.enabled === true,
      trusted: value.trusted === true,
      allowManuscript: value.allowManuscript === true,
      allowedTools: [...new Set(value.allowedTools as string[])],
      timeoutMs: Number.isInteger(value.timeoutMs) ? Math.max(1000, Math.min(120000, Number(value.timeoutMs))) : 30000,
      maxOutputBytes: Number.isInteger(value.maxOutputBytes) ? Math.max(1024, Math.min(262144, Number(value.maxOutputBytes))) : 65536,
    });
  }
  return servers.slice(0, 20);
}

export function getMcpServers(): McpServerConfig[] {
  const row = get<{ value: string }>("SELECT value FROM app_settings WHERE key = ?", [KEY]);
  if (!row) return [];
  try { return sanitize(JSON.parse(row.value)) } catch { return [] }
}

export function saveMcpServers(value: unknown): McpServerConfig[] {
  const servers = sanitize(value);
  run("INSERT INTO app_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at", [KEY, JSON.stringify(servers), nowIso()]);
  return servers;
}

function redactMcpArgs(args: string[]): string[] {
  return args.map((arg, index) => {
    const previous = args[index - 1] ?? "";
    if (/^sk-[A-Za-z0-9_-]{8,}$/.test(arg)) return "[redacted]";
    if (/(?:api[-_]?key|token|secret|password|authorization)$/i.test(previous)) return "[redacted]";
    return arg.replace(/((?:api[-_]?key|token|secret|password|authorization)=)[^&]+/gi, "$1[redacted]");
  });
}

export function sanitizeMcpServersForBackup(value: unknown): unknown {
  return sanitize(value).map((server) => ({ ...server, enabled: false, trusted: false, allowedTools: [], args: redactMcpArgs(server.args) }));
}

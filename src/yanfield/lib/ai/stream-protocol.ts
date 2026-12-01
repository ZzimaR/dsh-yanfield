export type SseLine =
  | { kind: "data"; payload: string }
  | { kind: "control" }
  | { kind: "malformed"; line: string };

export function parseSseLine(raw: string): SseLine {
  const line = raw.replace(/\r$/, "");
  if (!line.trim() || line.startsWith(":")) return { kind: "control" };
  if (line.startsWith("data:")) return { kind: "data", payload: line.slice(5).trimStart() };
  if (line.startsWith("event:") || line.startsWith("id:") || line.startsWith("retry:")) return { kind: "control" };
  return { kind: "malformed", line: line.slice(0, 160) };
}

export const CLIENT_TERMINAL_EVENTS = new Set([
  "done",
  "compare-done",
  "audit-done",
  "arena-done",
  "sandbox-done",
  "error",
  "aborted",
]);

export function isTerminalClientEvent(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const type = (value as { type?: unknown }).type;
  return typeof type === "string" && CLIENT_TERMINAL_EVENTS.has(type);
}

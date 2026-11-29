import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { mcpManager } from "@/lib/mcp/manager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  if (typeof body.toolName !== "string" || !body.toolName || !body.arguments || typeof body.arguments !== "object" || Array.isArray(body.arguments)) return bad("MCP 工具参数无效");
  return ok(await mcpManager.call(params.id, body.toolName, body.arguments as Record<string, unknown>, request.signal));
});

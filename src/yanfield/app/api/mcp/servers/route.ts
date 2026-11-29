import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { getMcpServers, saveMcpServers } from "@/lib/mcp/config";
import { mcpManager } from "@/lib/mcp/manager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => ok({ items: getMcpServers(), statuses: getMcpServers().map((server) => mcpManager.status(server.id)) }));
export const PUT = handle(async (request) => {
  const body = await readBody(request);
  if (!Array.isArray(body.servers) || body.servers.length > 20) return bad("MCP 配置格式无效");
  await mcpManager.shutdown();
  return ok({ items: saveMcpServers(body.servers) });
});

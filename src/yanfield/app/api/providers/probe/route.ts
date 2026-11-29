/**
 * POST /api/providers/probe
 * Probe an OpenAI-compatible endpoint before (or after) saving it. Accepts
 * either a saved providerId or unsaved form values from the setup wizard.
 */
import { ApiError, handle, ok, readJson } from "@/lib/api-utils";
import * as repo from "@/lib/repo";
import { probeProvider, withProbedModel } from "@/lib/ai/provider-probe";
import { maskProvider } from "@/app/api/_lib/providers";
import type { ModelOption, ProviderConfig, ProviderKind } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function validBaseUrl(value: string, kind: ProviderKind): boolean {
  if (kind === "demo") return true;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export const POST = handle(async (request) => {
  if (!request.headers.get("content-type")?.includes("application/json")) throw new ApiError("需要 JSON 请求", 415);
  const body = await readJson<Record<string, unknown>>(request);
  let provider: ProviderConfig;
  if (typeof body.providerId === "string" && body.providerId) {
    const saved = repo.getProvider(body.providerId);
    if (!saved) throw new ApiError("模型服务不存在", 404);
    provider = saved;
  } else {
    const kind: ProviderKind = body.kind === "demo" || body.kind === "harness" ? body.kind : "deepseek";
    const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : "模型服务";
    const models: ModelOption[] = Array.isArray(body.models)
      ? body.models.filter((item): item is ModelOption => Boolean(item && typeof item === "object" && typeof (item as ModelOption).id === "string"))
      : [];
    if (!validBaseUrl(baseUrl, kind)) throw new ApiError("接口地址必须是有效的 HTTP(S) 地址", 400);
    provider = {
      id: "probe", name, kind, baseUrl,
      apiKey: typeof body.apiKey === "string" ? body.apiKey.trim() : "",
      models, enabled: true, createdAt: "", updatedAt: "",
    };
  }
  const model = typeof body.model === "string" ? body.model.trim() : provider.models[0]?.id ?? "";
  if (!model) throw new ApiError("请先填写模型 ID", 400);
  const result = await probeProvider(provider, model);
  if (typeof body.providerId === "string" && result.ok && result.capabilities) {
    const models = withProbedModel(provider.models, model, result);
    repo.updateProvider(provider.id, { models });
    provider = repo.getProvider(provider.id) ?? provider;
  }
  return ok({ ...result, provider: maskProvider(provider) });
})

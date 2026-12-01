import type { ProviderConfig } from "@/lib/types";

export type ProviderEndpointScope = "local" | "remote" | "managed";

export interface ProviderTransportIssue {
  code: "PROVIDER_INSECURE_HTTP";
  childCode: "PROVIDER_HTTP_KEY_BLOCKED";
  message: string;
}

export function providerEndpointScope(value: string): ProviderEndpointScope {
  const base = value.trim();
  if (!base || base.startsWith("harness:") || base.startsWith("demo:")) return "managed";
  try {
    const url = new URL(base);
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "127.0.0.1" || host === "::1" ? "local" : "remote";
  } catch {
    return "remote";
  }
}

export function providerTransportIssue(baseUrl: string, apiKey: string): ProviderTransportIssue | null {
  const scope = providerEndpointScope(baseUrl);
  if (scope === "managed") return null;
  try {
    const url = new URL(baseUrl.trim());
    if (url.protocol !== "http:") return null;
    if (scope === "local") return null;
    if (!apiKey.trim()) return null;
    return {
      code: "PROVIDER_INSECURE_HTTP",
      childCode: "PROVIDER_HTTP_KEY_BLOCKED",
      message: "禁止通过未加密的远程 HTTP 发送 API Key，请改用 HTTPS 或本机回环地址",
    };
  } catch {
    return null;
  }
}

export function classifyProviderNetworkError(error: unknown, scope: ProviderEndpointScope): {
  code: "AI_LOCAL_SERVICE_UNREACHABLE" | "AI_REMOTE_NETWORK_UNREACHABLE";
  message: string;
} | null {
  if (scope === "managed") return null;
  const stack: unknown[] = [error];
  let code = "";
  for (let index = 0; index < stack.length && index < 6; index += 1) {
    const current = stack[index];
    if (!current || typeof current !== "object") continue;
    const record = current as { code?: unknown; cause?: unknown };
    if (typeof record.code === "string") { code = record.code; break; }
    if (record.cause) stack.push(record.cause);
  }
  const network = /^(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT)$/.test(code)
    || (error instanceof TypeError && /fetch failed/i.test(error.message));
  if (!network) return null;
  if (scope === "local") {
    return {
      code: "AI_LOCAL_SERVICE_UNREACHABLE",
      message: "未检测到本机推理服务（如 Ollama / LM Studio），请确认服务已启动且端口正确",
    };
  }
  return {
    code: "AI_REMOTE_NETWORK_UNREACHABLE",
    message: "当前处于离线状态或无法访问云端模型接口，请检查网络连接或切换本地模型",
  };
}

export function assertProviderTransport(provider: ProviderConfig): void {
  const issue = providerTransportIssue(provider.baseUrl, provider.apiKey);
  if (issue) {
    const error = new Error(issue.message) as Error & { code: string; childCode: string };
    error.code = issue.code;
    error.childCode = issue.childCode;
    throw error;
  }
}

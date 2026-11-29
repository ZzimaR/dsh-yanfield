/**
 * 模型服务（Provider）响应脱敏：GET/POST/PATCH 一律不回传明文 apiKey。
 */
import type { ProviderConfig, ProviderKind } from "@/lib/types";

export const PROVIDER_KINDS: readonly ProviderKind[] = ["deepseek", "demo", "harness"];

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

/** null 表示通过；否则返回可直接展示的校验错误。 */
export function providerBaseUrlError(value: string, kind: ProviderKind): string | null {
  const base = value.trim();
  if (kind === "demo") return null;
  if (kind === "harness") return /^harness:[A-Za-z0-9_-]{1,80}$/.test(base) ? null : "Harness 路由格式无效";
  try {
    const url = new URL(base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "接口地址必须是 HTTP(S) 地址";
    if (url.username || url.password) return "接口地址不能包含用户名或密码";
    if ([...url.searchParams.keys()].some((key) => /^(?:key|api[_-]?key|token|access[_-]?token|secret|password|authorization)$/i.test(key))) {
      return "接口地址不能包含密钥参数";
    }
    return null;
  } catch {
    return "接口地址必须是有效的 HTTP(S) 地址";
  }
}

/** 掩码 API Key：sk-****abcd；短 key 只显示 ****；空 key 返回空串 */
export function maskApiKey(key: string): string {
  if (!key) return "";
  if (key.length <= 12) return "****";
  return `${key.slice(0, 3)}****${key.slice(-4)}`;
}

/** 前端回传的掩码串（含 ****）不能被当成新 key 写库 */
export function isMaskedApiKey(value: string): boolean {
  return value.includes("****");
}

export type MaskedProvider = ProviderConfig & { apiKeyMasked: string; hasKey: boolean };

/** 脱敏后的 Provider：apiKey 恒为空串，另给 apiKeyMasked / hasKey */
export function maskProvider(provider: ProviderConfig): MaskedProvider {
  const { apiKey, ...rest } = provider;
  return {
    ...rest,
    apiKey: "",
    apiKeyMasked: maskApiKey(apiKey),
    hasKey: apiKey.trim().length > 0,
  };
}

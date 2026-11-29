const SECRET_QUERY = /([?&](?:key|api[_-]?key|token|access[_-]?token|secret|password|authorization)=)[^&\s]*/gi;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const SK_KEY = /\bsk-[A-Za-z0-9_-]{8,}\b/g;
const USERINFO = /(\/\/)[^/@\s]+@/g;

/** Redact common credential shapes and caller-provided secret values. */
export function redactSecrets(value: string, secrets: Array<string | null | undefined> = []): string {
  let text = String(value ?? "")
    .replace(USERINFO, "$1[redacted]@")
    .replace(SECRET_QUERY, "$1[redacted]")
    .replace(BEARER, "Bearer [redacted]")
    .replace(SK_KEY, "[redacted]");
  for (const secret of secrets) {
    const key = secret?.trim();
    if (!key || key.length < 4) continue;
    text = text.replaceAll(key, "[redacted]");
    const encoded = encodeURIComponent(key);
    if (encoded !== key) text = text.replaceAll(encoded, "[redacted]");
  }
  return text;
}

export function redactError(error: unknown, secrets: Array<string | null | undefined> = []): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  return redactSecrets(text || "服务器内部错误", secrets);
}

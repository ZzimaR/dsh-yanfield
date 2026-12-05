/**
 * 对话会话 / 消息 / 模型服务 / 提示词预设 / 应用设置 / AI 日志 仓储
 */
import { builtinAiPricing } from "../ai/deepseek-pricing";
import { normalizeProviderKind } from "../ai/provider-kind";
import { chatTitleFromMessage, isDefaultChatTitle } from "../chat-title";
import { all, get, nowIso, parseJson, run, toJson, tx, type Row } from "../db";
import { unifyModelSettings } from "../model-settings";
import { decodeSecret } from "../secrets";
import { forgetProviderApiKey, providerApiKey, rememberProviderApiKey } from "../secrets/provider-credentials";
import { redactSecrets } from "../security/redact";
import { DEFAULT_APP_SETTINGS, MAX_CONTEXT_BUDGET, MAX_OUTPUT_TOKENS } from "../types";
import type {
  AiFeature,
  AiLog,
  AiLogStatus,
  AiUsage,
  AppSettings,
  ChatMessage,
  ChatSession,
  ID,
  ModelOption,
  PromptPreset,
  ProviderConfig,
  ProviderKind,
} from "../types";
import { uid } from "../ui/cn";
import { b, n, patch, s } from "./shared";

/* ============================== 对话 ============================== */

function sessionFromRow(r: Row): ChatSession {
  return {
    id: s(r.id),
    novelId: s(r.novel_id),
    chapterId: r.chapter_id ? s(r.chapter_id) : null,
    title: isDefaultChatTitle(s(r.title)) ? chatTitleFromMessage(s(r.first_user_content)) || "新对话" : s(r.title),
    agentId: s(r.agent_id, "supervisor") as ChatSession["agentId"],
    mode: s(r.mode, "chat") === "collaborate" ? "collaborate" : "chat",
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

// Resolve legacy default titles without loading full message histories or changing ordering.
const SESSION_SELECT = `SELECT chat_sessions.*, CASE WHEN trim(title) = '' OR trim(title) = '新对话' THEN
  (SELECT substr(content, 1, 256) FROM chat_messages WHERE session_id = chat_sessions.id
   AND role = 'user' AND trim(content) <> '' ORDER BY created_at, rowid LIMIT 1)
  END AS first_user_content FROM chat_sessions`;

export function listChatSessions(novelId: ID): ChatSession[] {
  return all<Row>(`${SESSION_SELECT} WHERE novel_id = ? ORDER BY updated_at DESC`, [novelId]).map(sessionFromRow);
}

export function getChatSession(id: ID): ChatSession | undefined {
  const row = get<Row>(`${SESSION_SELECT} WHERE id = ?`, [id]);
  return row ? sessionFromRow(row) : undefined;
}

export function createChatSession(
  novelId: ID,
  input: { agentId?: ChatSession["agentId"]; chapterId?: ID | null; title?: string; mode?: ChatSession["mode"] } = {},
): ChatSession {
  const now = nowIso();
  const session: ChatSession = {
    id: uid("chat"),
    novelId,
    chapterId: input.chapterId ?? null,
    title: input.title ?? "新对话",
    agentId: input.agentId ?? "supervisor",
    mode: input.mode ?? "chat",
    createdAt: now,
    updatedAt: now,
  };
  run("INSERT INTO chat_sessions (id,novel_id,chapter_id,title,agent_id,mode,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)", [
    session.id, session.novelId, session.chapterId, session.title, session.agentId, session.mode, now, now,
  ]);
  return session;
}

export function updateChatSession(id: ID, data: Partial<ChatSession>): ChatSession {
  patch("chat_sessions", id, { title: "title", agentId: "agent_id", mode: "mode", chapterId: "chapter_id" }, data as Record<string, unknown>);
  const row = get<Row>(`${SESSION_SELECT} WHERE id = ?`, [id]);
  if (!row) throw new Error(`chat session not found: ${id}`);
  return sessionFromRow(row);
}

export function deleteChatSession(id: ID): void {
  run("DELETE FROM chat_sessions WHERE id = ?", [id]);
}

function messageFromRow(r: Row): ChatMessage {
  return {
    id: s(r.id),
    sessionId: s(r.session_id),
    role: s(r.role) === "assistant" ? "assistant" : "user",
    content: s(r.content),
    actions: parseJson<ChatMessage["actions"]>(r.actions, []),
    status: (s(r.status, "complete") as ChatMessage["status"]) ?? "complete",
    provider: s(r.provider),
    model: s(r.model),
    usage: parseJson<AiUsage | null>(r.usage, null),
    error: s(r.error),
    createdAt: s(r.created_at),
  };
}

export function listMessages(sessionId: ID): ChatMessage[] {
  return all<Row>("SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at, rowid", [sessionId]).map(messageFromRow);
}

export function listMessagesPage(
  sessionId: ID,
  beforeId: ID | null,
  limit: number,
): { items: ChatMessage[]; hasMore: boolean; beforeId: ID | null } | null {
  const cursor = beforeId
    ? get<{ rowid: number }>("SELECT rowid FROM chat_messages WHERE session_id = ? AND id = ?", [sessionId, beforeId])
    : undefined;
  if (beforeId && !cursor) return null;

  const rows = cursor
    ? all<Row>(
        "SELECT * FROM chat_messages WHERE session_id = ? AND rowid < ? ORDER BY rowid DESC LIMIT ?",
        [sessionId, cursor.rowid, limit + 1],
      )
    : all<Row>(
        "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY rowid DESC LIMIT ?",
        [sessionId, limit + 1],
      );
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map(messageFromRow).reverse();
  return { items, hasMore, beforeId: items[0]?.id ?? null };
}

export function listChatHistoryPage(
  sessionId: ID,
  limit: number,
): { items: ChatMessage[]; hasMore: boolean } {
  const rows = all<Row>(
    "SELECT * FROM chat_messages WHERE session_id = ? AND role IN ('user','assistant') AND status IN ('complete','streaming') AND trim(content) <> '' ORDER BY rowid DESC LIMIT ?",
    [sessionId, limit + 1],
  );
  const hasMore = rows.length > limit;
  return { items: rows.slice(0, limit).map(messageFromRow).reverse(), hasMore };
}

export function addMessage(
  sessionId: ID,
  input: { role: "user" | "assistant"; content?: string; actions?: ChatMessage["actions"]; status?: ChatMessage["status"]; provider?: string; model?: string; usage?: AiUsage | null; error?: string },
): ChatMessage {
  const now = nowIso();
  const msg: ChatMessage = {
    id: uid("msg"),
    sessionId,
    role: input.role,
    content: input.content ?? "",
    actions: input.actions ?? [],
    status: input.status ?? "complete",
    provider: input.provider ?? "",
    model: input.model ?? "",
    usage: input.usage ?? null,
    error: input.error ?? "",
    createdAt: now,
  };
  run("INSERT INTO chat_messages (id,session_id,role,content,actions,status,provider,model,usage,error,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [
    msg.id, sessionId, msg.role, msg.content, toJson(msg.actions), msg.status, msg.provider, msg.model, msg.usage ? toJson(msg.usage) : null, msg.error, now,
  ]);
  const title = input.role === "user" ? chatTitleFromMessage(msg.content) : "";
  run(`UPDATE chat_sessions SET updated_at = ?, title = CASE
    WHEN (trim(title) = '' OR trim(title) = '新对话') AND ? <> '' THEN ? ELSE title END WHERE id = ?`,
    [now, title, title, sessionId]);
  return msg;
}

export function updateMessage(id: ID, data: Partial<ChatMessage>): ChatMessage {
  patch("chat_messages", id, { content: "content", actions: "actions", status: "status", usage: "usage", error: "error" }, data as Record<string, unknown>, ["actions", "usage"], false);
  const row = get<Row>("SELECT * FROM chat_messages WHERE id = ?", [id]);
  if (!row) throw new Error(`message not found: ${id}`);
  return messageFromRow(row);
}

export function deleteMessage(sessionId: ID, id: ID): boolean {
  const row = get<{ id: string }>("SELECT id FROM chat_messages WHERE session_id = ? AND id = ?", [sessionId, id]);
  if (!row) return false;
  run("DELETE FROM chat_messages WHERE session_id = ? AND id = ?", [sessionId, id]);
  return true;
}

/* ============================== 模型 Provider ============================== */

function providerFromRow(r: Row): ProviderConfig {
  return {
    id: s(r.id),
    name: s(r.name),
    kind: normalizeProviderKind(r.kind),
    baseUrl: s(r.base_url),
    apiKey: providerApiKey(s(r.id), decodeSecret(s(r.api_key)), { kind: normalizeProviderKind(r.kind), baseUrl: s(r.base_url) }),
    models: parseJson<ModelOption[]>(r.models, []),
    enabled: b(r.enabled),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function listProviders(): ProviderConfig[] {
  return all<Row>("SELECT * FROM providers ORDER BY created_at").map(providerFromRow);
}

export function getProvider(id: ID): ProviderConfig | undefined {
  const row = get<Row>("SELECT * FROM providers WHERE id = ?", [id]);
  return row ? providerFromRow(row) : undefined;
}

export function createProvider(input: Partial<ProviderConfig> & { name: string; kind?: ProviderKind }): ProviderConfig {
  const now = nowIso();
  const p: ProviderConfig = {
    id: uid("prov"), name: input.name, kind: normalizeProviderKind(input.kind), baseUrl: input.baseUrl ?? "", apiKey: input.apiKey ?? "",
    models: input.models ?? [], enabled: input.enabled ?? true, createdAt: now, updatedAt: now,
  };
  if (p.apiKey) rememberProviderApiKey(p.id, p.apiKey);
  try {
    run("INSERT INTO providers (id,name,kind,base_url,api_key,models,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)", [
      p.id, p.name, p.kind, p.baseUrl, "", toJson(p.models), p.enabled ? 1 : 0, now, now,
    ]);
  } catch (error) {
    forgetProviderApiKey(p.id);
    throw error;
  }
  return p;
}

export function updateProvider(id: ID, data: Partial<ProviderConfig>): ProviderConfig {
  const current = getProvider(id);
  if (!current) throw new Error(`provider not found: ${id}`);
  // apiKey 传空串表示不修改
  const payload = { ...data };
  if (!payload.apiKey) delete payload.apiKey;
  else {
    rememberProviderApiKey(id, payload.apiKey);
    payload.apiKey = "";
  }
  patch("providers", id, { name: "name", kind: "kind", baseUrl: "base_url", apiKey: "api_key", models: "models", enabled: "enabled" }, payload as Record<string, unknown>, ["models"]);
  const next = getProvider(id);
  if (!next) throw new Error(`provider not found: ${id}`);
  return next;
}

export function deleteProvider(id: ID): void {
  run("DELETE FROM providers WHERE id = ?", [id]);
  forgetProviderApiKey(id);
}

/* ============================== 提示词预设 ============================== */

function presetFromRow(r: Row): PromptPreset {
  return {
    id: s(r.id),
    novelId: r.novel_id ? s(r.novel_id) : null,
    feature: s(r.feature, "chat") as AiFeature,
    name: s(r.name),
    systemPrompt: s(r.system_prompt),
    userTemplate: s(r.user_template),
    temperature: n(r.temperature, 0.8),
    modelRole: s(r.model_role, "chat") === "prose" ? "prose" : "chat",
    isBuiltin: b(r.is_builtin),
    enabled: b(r.enabled),
    updatedAt: s(r.updated_at),
  };
}

export function listPresets(novelId?: ID): PromptPreset[] {
  const rows = novelId
    ? all<Row>("SELECT * FROM prompt_presets WHERE novel_id IS NULL OR novel_id = ? ORDER BY is_builtin DESC, name", [novelId])
    : all<Row>("SELECT * FROM prompt_presets ORDER BY is_builtin DESC, name");
  return rows.map(presetFromRow);
}

export function getPreset(id: ID): PromptPreset | undefined {
  const row = get<Row>("SELECT * FROM prompt_presets WHERE id = ?", [id]);
  return row ? presetFromRow(row) : undefined;
}

export function upsertPreset(input: Partial<PromptPreset> & { feature: AiFeature; name: string }): PromptPreset {
  const now = nowIso();
  const existing = input.id ? getPreset(input.id) : undefined;
  if (existing) {
    patch("prompt_presets", existing.id, { name: "name", systemPrompt: "system_prompt", userTemplate: "user_template", temperature: "temperature", modelRole: "model_role", enabled: "enabled", novelId: "novel_id" }, input as Record<string, unknown>);
    return getPreset(existing.id)!;
  }
  const p: PromptPreset = {
    id: uid("preset"),
    novelId: input.novelId ?? null,
    feature: input.feature,
    name: input.name,
    systemPrompt: input.systemPrompt ?? "",
    userTemplate: input.userTemplate ?? "",
    temperature: input.temperature ?? 0.8,
    modelRole: input.modelRole ?? "chat",
    isBuiltin: input.isBuiltin ?? false,
    enabled: input.enabled ?? true,
    updatedAt: now,
  };
  run("INSERT INTO prompt_presets (id,novel_id,feature,name,system_prompt,user_template,temperature,model_role,is_builtin,enabled,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [
    p.id, p.novelId, p.feature, p.name, p.systemPrompt, p.userTemplate, p.temperature, p.modelRole, p.isBuiltin ? 1 : 0, p.enabled ? 1 : 0, now,
  ]);
  return p;
}

export function deletePreset(id: ID): void {
  run("DELETE FROM prompt_presets WHERE id = ? AND is_builtin = 0", [id]);
}

/** 把内置预设写入数据库。缺少则插入；文案与代码不一致时同步（内置预设在界面里不可编辑）。 */
export function ensureBuiltinPresets(defs: Array<Omit<PromptPreset, "id" | "updatedAt" | "novelId">>): void {
  const existing = new Map(
    listPresets()
      .filter((preset) => preset.isBuiltin && preset.novelId === null)
      .map((preset) => [`${preset.feature}::${preset.name}`, preset]),
  );
  tx(() => {
    for (const def of defs) {
      const key = `${def.feature}::${def.name}`;
      const row = existing.get(key);
      const now = nowIso();
      if (!row) {
        run(
          "INSERT INTO prompt_presets (id,novel_id,feature,name,system_prompt,user_template,temperature,model_role,is_builtin,enabled,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          [uid("preset"), null, def.feature, def.name, def.systemPrompt, def.userTemplate, def.temperature, def.modelRole, 1, def.enabled ? 1 : 0, now],
        );
        continue;
      }
      if (
        row.systemPrompt === def.systemPrompt &&
        row.userTemplate === def.userTemplate &&
        row.temperature === def.temperature &&
        row.modelRole === def.modelRole
      ) {
        continue;
      }
      run(
        "UPDATE prompt_presets SET system_prompt = ?, user_template = ?, temperature = ?, model_role = ?, updated_at = ? WHERE id = ? AND is_builtin = 1",
        [def.systemPrompt, def.userTemplate, def.temperature, def.modelRole, now, row.id],
      );
    }
  });
}

/* ============================== 设置 ============================== */

export function getSettings(): AppSettings {
  const row = get<Row>("SELECT value FROM app_settings WHERE key = 'app'");
  const stored = row ? parseJson<Partial<AppSettings>>(row.value, {}) : {};
  const merged: AppSettings = {
    ...DEFAULT_APP_SETTINGS,
    ...stored,
    defaultContext: { ...DEFAULT_APP_SETTINGS.defaultContext, ...(stored.defaultContext ?? {}) },
    models: unifyModelSettings(stored.models ?? DEFAULT_APP_SETTINGS.models),
    aiPricing: { ...DEFAULT_APP_SETTINGS.aiPricing, ...(stored.aiPricing ?? {}) },
    rag: { ...DEFAULT_APP_SETTINGS.rag, ...(stored.rag ?? {}) },
    styleDna: { ...DEFAULT_APP_SETTINGS.styleDna, ...(stored.styleDna ?? {}) },
    memes: { ...DEFAULT_APP_SETTINGS.memes, ...(stored.memes ?? {}) },
    goldenSnippets: Array.isArray(stored.goldenSnippets) ? stored.goldenSnippets : [],
    memoryAutoExtractOnLeave: typeof stored.memoryAutoExtractOnLeave === "boolean" ? stored.memoryAutoExtractOnLeave : false,
    memoryAutoExtractMinCharDelta:
      typeof stored.memoryAutoExtractMinCharDelta === "number" && Number.isFinite(stored.memoryAutoExtractMinCharDelta)
        ? Math.min(2000, Math.max(50, Math.round(stored.memoryAutoExtractMinCharDelta)))
        : 150,
  };
  merged.defaultContext.contextBudget = Math.min(merged.defaultContext.contextBudget, MAX_CONTEXT_BUDGET);
  merged.defaultContext.maxTokens = Math.min(merged.defaultContext.maxTokens, MAX_OUTPUT_TOKENS);
  return merged;
}

/** 实际生效的 AI 单价：用户填过就用用户的；全 0 时按内置 DeepSeek 官方价目表
 * 取当前时段（高峰/空闲）的价格，用于底栏「预估 ¥x」。缺用户值时不再返回 0。 */
export function getEffectiveAiPricing(settings: AppSettings = getSettings()): AppSettings["aiPricing"] {
  const stored = settings.aiPricing;
  const filled = stored.inputPerMillion > 0 || stored.outputPerMillion > 0 || (stored.cachedInputPerMillion ?? 0) > 0;
  if (filled) return stored;
  const target = settings.models.chat;
  const provider = target.providerId ? getProvider(target.providerId) : undefined;
  // 只有 DeepSeek 官方服务与 harness 通道按 DeepSeek 官方价目计费。
  if (!provider || (provider.kind !== "deepseek" && provider.kind !== "harness")) return stored;
  const model = target.model || provider.models[0]?.id || "";
  return builtinAiPricing(model) ?? stored;
}

export function saveSettings(patchIn: Partial<AppSettings>): AppSettings {
  const next = { ...getSettings(), ...patchIn };
  next.models = unifyModelSettings(next.models);
  run(
    "INSERT INTO app_settings (key,value,updated_at) VALUES ('app',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
    [toJson(next), nowIso()],
  );
  return next;
}

/* ============================== AI 日志 ============================== */

export function addAiLog(input: {
  novelId?: ID | null;
  chapterId?: ID | null;
  feature: AiFeature;
  provider: string;
  model: string;
  cachedInputTokens?: number;
  cacheReportedInputTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs?: number;
  status?: AiLogStatus;
  error?: string;
  promptPreview?: string;
  responsePreview?: string;
}): void {
  const secrets = [process.env.DEEPSEEK_API_KEY];
  run(
    `INSERT INTO ai_logs (id,novel_id,chapter_id,feature,provider,model,prompt_tokens,completion_tokens,latency_ms,status,error,prompt_preview,response_preview,created_at,cached_input_tokens,cache_reported_input_tokens)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [uid("log"), input.novelId ?? null, input.chapterId ?? null, input.feature, input.provider, input.model, input.promptTokens ?? 0, input.completionTokens ?? 0, input.latencyMs ?? 0, input.status ?? "ok", redactSecrets(input.error ?? "", secrets), redactSecrets(input.promptPreview ?? "", secrets).slice(0, 800), redactSecrets(input.responsePreview ?? "", secrets).slice(0, 800), nowIso(), input.cachedInputTokens ?? 0, input.cacheReportedInputTokens ?? 0],
  );
}

export function listAiLogs(limit = 50): AiLog[] {
  return all<Row>("SELECT * FROM ai_logs ORDER BY created_at DESC LIMIT ?", [limit]).map((r) => ({
    id: s(r.id),
    novelId: r.novel_id ? s(r.novel_id) : null,
    chapterId: r.chapter_id ? s(r.chapter_id) : null,
    feature: s(r.feature) as AiFeature,
    provider: s(r.provider),
    model: s(r.model),
    promptTokens: n(r.prompt_tokens),
    cachedInputTokens: n(r.cached_input_tokens),
    cacheReportedInputTokens: n(r.cache_reported_input_tokens),
    completionTokens: n(r.completion_tokens),
    latencyMs: n(r.latency_ms),
    status: s(r.status, "ok") as AiLogStatus,
    error: s(r.error),
    promptPreview: s(r.prompt_preview),
    responsePreview: s(r.response_preview),
    createdAt: s(r.created_at),
  }));
}

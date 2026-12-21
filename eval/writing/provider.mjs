import { evaluationKey } from "../key.mjs"

export async function connect(model, endpoint) {
  const url = new URL(endpoint ?? "https://api.deepseek.com/chat/completions")
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw Error("Use a credential-free HTTPS chat completions URL")
  }
  // Never forward the default provider's credentials to a custom endpoint.
  const key = endpoint ? process.env.YANFIELD_EVAL_KEY : await evaluationKey(process.env.DEEPSEEK_API_KEY)
  if (!key?.trim()) throw Error("Set YANFIELD_EVAL_KEY for the selected endpoint")
  const extra = endpoint ? {} : { thinking: { type: "disabled" } }
  return {
    identity: { model, endpoint: url.href, extra },
    async generate(messages, settings) {
      const response = await fetch(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(settings.timeoutMs),
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key.trim() },
        body: JSON.stringify({ model, messages, temperature: settings.temperature, max_tokens: settings.maxTokens, ...extra }),
      })
      if (!response.ok) throw Object.assign(Error(), { status: response.status })
      const data = await response.json()
      const choice = data.choices?.[0]
      const usage = data.usage
      return {
        model: data.model ?? null, finish: choice?.finish_reason ?? null,
        text: typeof choice?.message?.content === "string" ? choice.message.content : "",
        input: usage?.prompt_tokens ?? null, output: usage?.completion_tokens ?? null,
        cached: usage?.prompt_tokens_details?.cached_tokens ?? usage?.prompt_cache_hit_tokens ?? null,
      }
    },
  }
}

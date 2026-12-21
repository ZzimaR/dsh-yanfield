import type { z } from "zod"
import { extractJson } from "@/lib/ai/prompts"

// Retry only a completed, invalid response. The caller retains cancellation,
// context limits and billing. Never echo raw model output into the next prompt.
export async function structured<T>(schema: z.ZodType<T>, generate: (feedback: string) => Promise<string>, error: string) {
  let feedback = ""
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = schema.safeParse(extractJson(await generate(feedback)))
    if (result.success) return result.data
    const fields = result.error.issues.slice(0, 4).map(issue =>
      issue.path.join(".").slice(0, 80) || "root")
    feedback = " Return only valid JSON matching the requested schema. Recheck: " + fields.join(", ") + "."
  }
  throw new Error(error)
}

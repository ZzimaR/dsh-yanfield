import { formatRagContext, searchRag } from "./rag";
import type { RagStatus, RagWarning } from "@/lib/types";

export interface RagRetrieval {
  text: string;
  status: RagStatus;
  warning?: RagWarning;
}

const RAG_TIMEOUT_MS = 10_000;
const DEGRADED_MESSAGE = "长篇设定检索暂不可用，本次未参考历史向量记忆。";

/**
 * RAG is an enhancement, never a reason to stop writing. Failures and timeouts
 * return a structured degraded state so the stream and reply card can say so.
 */
export async function retrieveRag(input: {
  novelId: string;
  query: string;
  chapterId?: string | null;
  enabled: boolean;
}): Promise<RagRetrieval> {
  if (!input.enabled || !input.query.trim()) {
    return { text: "", status: "unavailable" };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const matches = await Promise.race([
      searchRag(input.novelId, input.query, input.chapterId),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("RAG_TIMEOUT")), RAG_TIMEOUT_MS);
      }),
    ]);
    return { text: formatRagContext(matches), status: "ok" };
  } catch (error) {
    return {
      text: "",
      status: "degraded",
      warning: {
        code: error instanceof Error && error.message === "RAG_TIMEOUT" ? "RAG_TIMEOUT" : "RAG_RETRIEVAL_FAILED",
        message: DEGRADED_MESSAGE,
      },
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

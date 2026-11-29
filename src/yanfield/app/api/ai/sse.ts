import type { AiStreamEvent } from "@/lib/types";
import { redactSecrets } from "@/lib/security/redact";
import { ApiError } from "@/lib/api-utils";
import { isWorkspaceMutationLocked } from "@/lib/workspace/mutation-lock";

let activeStreams = 0;

export function hasActiveAiStreams(): boolean {
  return activeStreams > 0;
}

/**
 * 把 AiStreamEvent 异步生成器包装成 SSE Response。
 * 客户端断开会 abort 生成器，从而取消上游模型请求。
 */
export function sseResponse<T = AiStreamEvent>(run: (signal: AbortSignal) => AsyncGenerator<T>): Response {
  if (isWorkspaceMutationLocked()) {
    throw new ApiError("工作区正在恢复或回滚，暂时不能发起 AI 任务", 409, {
      code: "WORKSPACE_BUSY",
      errors: [{ code: "WORKSPACE_MUTATION_IN_PROGRESS", path: "runtime.workspaceLock", message: "workspace mutation is in progress" }],
    });
  }
  const encoder = new TextEncoder();
  const controllerRef = new AbortController();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      activeStreams++;
      const send = (event: T) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        for await (const event of run(controllerRef.signal)) send(event);
      } catch (error) {
        send({
          type: "error",
          message: redactSecrets(error instanceof Error ? error.message : "生成失败"),
          code: "server",
        } as T);
      } finally {
        activeStreams--;
        try {
          controller.close();
        } catch {
          /* 已关闭 */
        }
      }
    },
    cancel() {
      controllerRef.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export function linkedSignal(request: Request, fallback: AbortSignal): AbortSignal {
  const anySignal = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  if (typeof anySignal === "function") return anySignal([request.signal, fallback]);
  return fallback;
}

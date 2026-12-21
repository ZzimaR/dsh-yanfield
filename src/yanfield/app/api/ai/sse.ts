import type { AiStreamEvent } from "@/lib/types";

let activeStreams = 0;

export function hasActiveAiStreams(): boolean {
  return activeStreams > 0;
}

/**
 * 把 AiStreamEvent 异步生成器包装成 SSE Response。
 * 客户端断开会 abort 生成器，从而取消上游模型请求。
 */
export function sseResponse(run: (signal: AbortSignal) => AsyncGenerator<AiStreamEvent>): Response {
  const encoder = new TextEncoder();
  const controllerRef = new AbortController();

  const iterator = run(controllerRef.signal)
  const encode = (event: AiStreamEvent) => encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    activeStreams--
  }
  const stream = new ReadableStream<Uint8Array>({
    start() { activeStreams++ },
    async pull(controller) {
      try {
        const next = await iterator.next()
        if (controllerRef.signal.aborted) return
        if (!next.done) {
          controller.enqueue(encode(next.value))
          return
        }
      } catch (error) {
        if (controllerRef.signal.aborted) return
        controller.enqueue(encode({
          type: "error",
          message: error instanceof Error ? error.message : "生成失败",
          code: "server",
        }))
      }
      finish()
      controller.close()
    },
    async cancel() {
      // Abort in-flight model work before waiting for the generator's cleanup.
      controllerRef.abort()
      try {
        await iterator.return(undefined)
      } finally {
        finish()
      }
    },
  })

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

export type AiTimeoutCode = "AI_CONNECT_TIMEOUT" | "AI_IDLE_TIMEOUT" | "AI_RUN_DEADLINE_EXCEEDED";

export function aiTimeoutError(code: AiTimeoutCode, message: string): Error & { code: AiTimeoutCode } {
  return Object.assign(new Error(message), { code });
}

export function isAiTimeoutError(error: unknown): error is Error & { code: AiTimeoutCode } {
  return Boolean(error && typeof error === "object" && "code" in error
    && /^AI_(?:CONNECT|IDLE|RUN_DEADLINE)/.test(String((error as { code?: unknown }).code)));
}

export function createRunDeadline(signal: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  timedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(aiTimeoutError("AI_RUN_DEADLINE_EXCEEDED", "AI 任务总时限已到"));
  }, Math.max(1, timeoutMs));
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    },
  };
}

/** Wrap an async iterator with a first-chunk/connect budget and an inter-chunk idle budget. */
export async function* withStreamTimeouts<T>(source: AsyncIterable<T>, options: {
  connectTimeoutMs: number;
  idleTimeoutMs: number;
  signal?: AbortSignal;
  onTimeout?: (code: AiTimeoutCode) => void;
}): AsyncGenerator<T> {
  const iterator = source[Symbol.asyncIterator]();
  let first = true;
  try {
    for (;;) {
      if (options.signal?.aborted) throw new DOMException("已停止", "AbortError");
      const timeoutMs = first ? options.connectTimeoutMs : options.idleTimeoutMs;
      const code: AiTimeoutCode = first ? "AI_CONNECT_TIMEOUT" : "AI_IDLE_TIMEOUT";
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          iterator.next(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              options.onTimeout?.(code);
              reject(aiTimeoutError(code, first ? "等待模型首帧超时" : "模型流长时间没有新内容"));
            }, Math.max(1, timeoutMs));
          }),
        ]);
        if (result.done) return;
        first = false;
        yield result.value;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  } finally {
    try { await iterator.return?.(); } catch { /* stream already closed */ }
  }
}

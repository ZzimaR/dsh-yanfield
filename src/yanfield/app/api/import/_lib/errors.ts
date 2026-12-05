/** 把解析层 ImportError 转成 ApiError，保留稳定错误码与状态码。 */

import { ApiError } from "@/lib/api-utils";
import { ImportError } from "@/lib/import/types";

export function rethrowImportError(error: unknown): never {
  if (error instanceof ImportError) {
    throw new ApiError(error.message, error.status, {
      code: error.code,
      ...(error.details ?? {}),
    });
  }
  throw error;
}

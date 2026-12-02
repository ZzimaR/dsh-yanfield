/** 统一读取 multipart 文稿上传；只做请求层校验，解析交给 lib/import。 */

import { MAX_IMPORT_FILE } from "@/lib/import/limits";
import { ImportError } from "@/lib/import/types";

export interface ManuscriptUpload {
  fileName: string;
  bytes: Uint8Array;
  regex?: string;
}

export async function readManuscriptUpload(request: Request): Promise<ManuscriptUpload> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("multipart/form-data")) {
    throw new ImportError("请使用 multipart/form-data 上传文件（字段名 file）", "IMPORT_UNSUPPORTED_FORMAT", 415);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ImportError("表单解析失败", "IMPORT_UNSUPPORTED_FORMAT");
  }

  const file = form.get("file");
  if (file === null) throw new ImportError("缺少 file 字段", "IMPORT_EMPTY");

  const regexRaw = form.get("regex");
  const regex = typeof regexRaw === "string" && regexRaw.trim() ? regexRaw.trim() : undefined;

  if (typeof file === "string") {
    if (Buffer.byteLength(file, "utf8") > MAX_IMPORT_FILE) {
      throw new ImportError("文件过大，最大支持 31MB", "IMPORT_FILE_TOO_LARGE", 413, { limit: MAX_IMPORT_FILE });
    }
    return { fileName: "upload.txt", bytes: new TextEncoder().encode(file), regex };
  }

  if (file.size > MAX_IMPORT_FILE) {
    throw new ImportError("文件过大，最大支持 31MB", "IMPORT_FILE_TOO_LARGE", 413, { limit: MAX_IMPORT_FILE });
  }
  if (!file.size) throw new ImportError("文件内容为空", "IMPORT_EMPTY");
  const fileName = typeof file.name === "string" && file.name.trim() ? file.name.trim() : "upload.txt";
  return { fileName, bytes: new Uint8Array(await file.arrayBuffer()), regex };
}

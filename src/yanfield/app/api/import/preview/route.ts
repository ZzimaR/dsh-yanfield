import { handle, ok } from "@/lib/api-utils";
import { buildImportPreview } from "@/lib/import/preview";
import { rethrowImportError } from "../_lib/errors";
import { readManuscriptUpload } from "../_lib/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 统一文稿预览：txt/md/zip/gz/epub/docx，只解析不写库。 */
export const POST = handle(async (request) => {
  try {
    const upload = await readManuscriptUpload(request);
    const preview = buildImportPreview(upload);
    return ok(preview);
  } catch (error) {
    rethrowImportError(error);
  }
});

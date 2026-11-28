import { bad, handle, ok } from "@/lib/api-utils";
import { readBody, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import { saveAssetImage } from "@/lib/universe/assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return bad("需要 JSON 请求", 415);
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const name = requireString(body, "name", "name");
  const mime = requireString(body, "mime", "mime");
  const dataBase64 = requireString(body, "dataBase64", "dataBase64");
  if (!core.getNovel(novelId)) return bad("作品不存在", 404);
  try {
    const asset = await saveAssetImage({ novelId, name, mime, dataBase64, width: typeof body.width === "number" ? body.width : null, height: typeof body.height === "number" ? body.height : null });
    return ok(asset, { status: 201 });
  } catch (error) {
    return bad(error instanceof Error ? error.message : "无法保存图片资产");
  }
});

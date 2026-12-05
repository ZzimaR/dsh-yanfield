import { NextResponse } from "next/server";
import { getBookMemorySnapshotView, MemoryApiError } from "@/lib/memory/extractor";
import { memoryJsonError } from "../_lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const novelId = url.searchParams.get("novelId")?.trim();
    if (!novelId) {
      throw new MemoryApiError(400, "MISSING_NOVEL_ID", "缺少查询参数 novelId");
    }
    const rawSeq = url.searchParams.get("targetSeq");
    const targetSeq = rawSeq ? Number(rawSeq) : undefined;
    if (rawSeq && (!Number.isInteger(targetSeq) || (targetSeq as number) < 1)) {
      throw new MemoryApiError(400, "INVALID_TARGET_SEQ", "targetSeq 必须是正整数");
    }
    const castParam = url.searchParams.get("castEntityIds")?.trim();
    const castEntityIds = castParam ? castParam.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const data = getBookMemorySnapshotView(novelId, targetSeq, castEntityIds);
    return NextResponse.json(data);
  } catch (error) {
    return memoryJsonError(error);
  }
}

import { NextResponse } from "next/server";
import { MemoryApiError, searchBookMemory } from "@/lib/memory/extractor";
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
    const q = url.searchParams.get("q") ?? "";
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit ? Math.max(1, Math.min(100, Math.round(Number(rawLimit)) || 20)) : 20;
    const result = searchBookMemory(novelId, q, limit);
    return NextResponse.json(result);
  } catch (error) {
    return memoryJsonError(error);
  }
}

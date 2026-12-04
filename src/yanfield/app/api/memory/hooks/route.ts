import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createBookMemoryHook,
  listBookMemoryHooks,
  MemoryApiError,
  updateBookMemoryHookState,
} from "@/lib/memory/extractor";
import { memoryJsonError } from "../_lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createHookSchema = z.object({
  novelId: z.string().min(1),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(400),
  plantedChapterId: z.string().min(1),
  targetArc: z.string().trim().max(80).nullable().optional(),
  expectedPayoffSeq: z.number().int().positive().nullable().optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  entityIds: z.array(z.string().min(1)).optional(),
});

const patchHookSchema = z.object({
  novelId: z.string().min(1),
  hookId: z.string().min(1),
  state: z.enum(["open", "triggered", "closed", "abandoned"]).optional(),
  closedChapterId: z.string().min(1).nullable().optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  description: z.string().trim().min(1).max(400).optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const novelId = url.searchParams.get("novelId")?.trim();
    if (!novelId) {
      throw new MemoryApiError(400, "MISSING_NOVEL_ID", "缺少查询参数 novelId");
    }
    const state = url.searchParams.get("state")?.trim() || undefined;
    const hooks = listBookMemoryHooks(novelId, state);
    return NextResponse.json({ hooks });
  } catch (error) {
    return memoryJsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = createHookSchema.parse(await request.json());
    const hook = createBookMemoryHook(body.novelId, body);
    return NextResponse.json({ hook }, { status: 201 });
  } catch (error) {
    return memoryJsonError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = patchHookSchema.parse(await request.json());
    const hook = updateBookMemoryHookState(body.novelId, body.hookId, body);
    return NextResponse.json({ hook });
  } catch (error) {
    return memoryJsonError(error);
  }
}

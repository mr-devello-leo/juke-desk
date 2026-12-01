import { NextRequest, NextResponse } from "next/server";
import { isMasterRequest } from "@/lib/server/auth";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";

export async function POST(request: NextRequest) {
  if (!isMasterRequest(request)) {
    return NextResponse.json(
      { error: "마스터 권한이 필요합니다." },
      { status: 403 }
    );
  }

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "서버에 SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다." },
      { status: 503 }
    );
  }

  let body: { trackId?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바르지 않은 요청 형식입니다." },
      { status: 400 }
    );
  }

  if (!body.trackId) {
    return NextResponse.json(
      { error: "재생할 곡 ID가 필요합니다." },
      { status: 400 }
    );
  }

  await supabase
    .from("tracks")
    .update({ status: "skipped" })
    .eq("status", "playing");

  const { error } = await supabase
    .from("tracks")
    .update({
      status: "playing",
      started_at: new Date().toISOString(),
    })
    .eq("id", body.trackId);

  if (error) {
    return NextResponse.json(
      { error: `곡을 바로 재생하지 못했습니다: ${error.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}

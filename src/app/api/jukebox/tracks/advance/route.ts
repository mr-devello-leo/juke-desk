import { NextRequest, NextResponse } from "next/server";
import { isMasterRequest } from "@/lib/server/auth";
import { advanceTrackInDb } from "@/lib/server/jukeboxService";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";

export async function POST(request: NextRequest) {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "서버에 SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다." },
      { status: 503 }
    );
  }

  let body: {
    currentTrackId?: string | null;
    finishStatus?: "played" | "skipped";
    reason?: "ended" | "error" | "force-skip";
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바르지 않은 요청 형식입니다." },
      { status: 400 }
    );
  }

  const reason = body.reason ?? "force-skip";
  const finishStatus = body.finishStatus === "played" ? "played" : "skipped";

  if (reason === "force-skip" && !isMasterRequest(request)) {
    return NextResponse.json(
      { error: "강제 스킵은 마스터 권한이 필요합니다." },
      { status: 403 }
    );
  }

  // 호스트 플레이어 자동 종료/에러 스킵은 현재 실제 재생 중인 trackId일 때만 허용
  if (reason !== "force-skip") {
    if (!body.currentTrackId) {
      return NextResponse.json(
        { error: "현재 재생 중인 곡 ID가 필요합니다." },
        { status: 400 }
      );
    }

    const { data: playingRow } = await supabase
      .from("tracks")
      .select("id")
      .eq("id", body.currentTrackId)
      .eq("status", "playing")
      .maybeSingle();

    if (!playingRow) {
      return NextResponse.json({ ok: true, skipped: false });
    }
  }

  await advanceTrackInDb(supabase, body.currentTrackId ?? null, finishStatus);
  return NextResponse.json({ ok: true });
}

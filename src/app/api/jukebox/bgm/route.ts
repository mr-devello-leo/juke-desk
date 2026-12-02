// 재생 기록에서 호스트의 다음 추천 BGM을 선택하고 리모컨과 공유합니다.
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";
import { extractYoutubeVideoId } from "@/lib/youtube";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    enabled?: unknown;
    previousVideoId?: unknown;
    failedVideoIds?: unknown;
  } | null;

  if (typeof body?.enabled !== "boolean") {
    return NextResponse.json(
      { error: "올바르지 않은 추천 BGM 요청입니다." },
      { status: 400 }
    );
  }

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "서버에 SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다." },
      { status: 503 }
    );
  }

  const { data, error } = await supabase.rpc("select_recommended_bgm", {
    enabled: body.enabled,
    previous_video_id:
      typeof body.previousVideoId === "string"
        ? extractYoutubeVideoId(body.previousVideoId)
        : null,
    failed_video_ids: Array.isArray(body.failedVideoIds)
      ? body.failedVideoIds.flatMap((input: unknown) => {
          const videoId = typeof input === "string" && extractYoutubeVideoId(input);
          return videoId ? [videoId] : [];
        })
      : [],
  });

  if (error) {
    return NextResponse.json(
      { error: "추천 BGM을 불러오지 못했습니다." },
      { status: 500 }
    );
  }

  return NextResponse.json({ track: data });
}

import { NextRequest, NextResponse } from "next/server";
import { isMasterRequest } from "@/lib/server/auth";
import { fetchYoutubeMetadata } from "@/lib/server/jukeboxService";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";
import { extractYoutubeVideoId } from "@/lib/youtube";

const MAX_MESSAGE_LENGTH = 60;
const MAX_REQUESTER_LENGTH = 30;

export async function POST(request: NextRequest) {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "서버에 SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다." },
      { status: 503 }
    );
  }

  let body: {
    url?: string;
    requestedBy?: string;
    userId?: string;
    message?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바르지 않은 요청 형식입니다." },
      { status: 400 }
    );
  }

  const videoId = extractYoutubeVideoId(body.url ?? "");
  if (!videoId) {
    return NextResponse.json(
      { error: "올바른 유튜브 링크 또는 영상 ID를 입력해 주세요." },
      { status: 400 }
    );
  }

  const { data: duplicateRows } = await supabase
    .from("tracks")
    .select("id, status")
    .eq("video_id", videoId)
    .in("status", ["playing", "queued"])
    .limit(1);

  if ((duplicateRows?.length ?? 0) > 0) {
    const isPlayingNow = duplicateRows?.[0]?.status === "playing";
    return NextResponse.json(
      {
        error: isPlayingNow
          ? "이미 현재 재생 중인 곡입니다."
          : "이미 대기열에 등록되어 있는 곡입니다.",
      },
      { status: 409 }
    );
  }

  const metaResult = await fetchYoutubeMetadata(videoId);
  if (!metaResult.ok) {
    return NextResponse.json(
      { error: metaResult.error },
      { status: metaResult.status }
    );
  }

  const metadata = metaResult.data;
  const { data: playingRows } = await supabase
    .from("tracks")
    .select("id")
    .eq("status", "playing")
    .limit(1);

  const hasPlayingTrack = (playingRows?.length ?? 0) > 0;
  const requester =
    (body.requestedBy ?? "").trim().slice(0, MAX_REQUESTER_LENGTH) || "익명";
  const userId = (body.userId ?? "").trim() || null;
  const trimmedMessage =
    (body.message ?? "").trim().slice(0, MAX_MESSAGE_LENGTH) || null;

  const { data: insertedRow, error: insertError } = await supabase
    .from("tracks")
    .insert({
      video_id: metadata.videoId,
      title: metadata.title,
      author_name: metadata.authorName,
      thumbnail_url: metadata.thumbnailUrl,
      requested_by: requester,
      requested_by_user_id: userId,
      message: trimmedMessage,
      status: hasPlayingTrack ? "queued" : "playing",
      started_at: hasPlayingTrack ? null : new Date().toISOString(),
    })
    .select("id")
    .single();

  if (insertError) {
    return NextResponse.json(
      { error: `곡을 추가하지 못했습니다: ${insertError.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ id: (insertedRow as { id: string }).id });
}

export async function DELETE(request: NextRequest) {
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

  const { error } = await supabase
    .from("tracks")
    .delete()
    .eq("status", "queued");

  if (error) {
    return NextResponse.json(
      { error: `대기열을 비우지 못했습니다: ${error.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}

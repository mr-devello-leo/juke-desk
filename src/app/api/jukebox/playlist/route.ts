import { NextRequest, NextResponse } from "next/server";
import { isMasterRequest } from "@/lib/server/auth";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";
import type { YoutubeMetadata, YoutubePlaylistResponse } from "@/types/jukebox";

export async function POST(request: NextRequest) {
  if (!isMasterRequest(request)) {
    return NextResponse.json(
      { error: "재생목록 일괄 담기는 마스터 권한이 필요합니다." },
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

  let body: { url?: string; requestedBy?: string; userId?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바르지 않은 요청 형식입니다." },
      { status: 400 }
    );
  }

  const rawUrl = (body.url ?? "").trim();
  if (!rawUrl) {
    return NextResponse.json(
      { error: "유튜브 재생목록 링크를 입력해 주세요." },
      { status: 400 }
    );
  }

  const playlistApiUrl = new URL("/api/youtube/playlist", request.nextUrl.origin);
  playlistApiUrl.searchParams.set("list", rawUrl);

  const response = await fetch(playlistApiUrl.toString(), { cache: "no-store" });
  if (!response.ok) {
    const errBody = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    return NextResponse.json(
      { error: errBody?.error ?? "유튜브 재생목록을 불러오지 못했습니다." },
      { status: response.status }
    );
  }

  const playlist = (await response.json()) as YoutubePlaylistResponse;

  const { data: activeRows } = await supabase
    .from("tracks")
    .select("video_id, status")
    .in("status", ["playing", "queued"]);

  const existingVideoIds = new Set(
    ((activeRows ?? []) as Array<{ video_id: string; status: string }>).map(
      (row) => row.video_id
    )
  );
  let hasPlayingTrack = (
    (activeRows ?? []) as Array<{ status: string }>
  ).some((row) => row.status === "playing");

  const uniqueTracks: YoutubeMetadata[] = [];
  let duplicateCount = 0;

  for (const item of playlist.tracks) {
    if (existingVideoIds.has(item.videoId)) {
      duplicateCount += 1;
      continue;
    }
    existingVideoIds.add(item.videoId);
    uniqueTracks.push(item);
  }

  if (uniqueTracks.length === 0) {
    return NextResponse.json(
      {
        error:
          "재생목록의 모든 곡이 이미 재생 중이거나 대기열에 등록되어 있습니다.",
      },
      { status: 409 }
    );
  }

  const requester = (body.requestedBy ?? "").trim().slice(0, 30) || "마스터";
  const userId = (body.userId ?? "").trim() || null;
  const baseMs = Date.now();
  const rowsToInsert = uniqueTracks.map((item, index) => {
    const shouldPlayNow = !hasPlayingTrack && index === 0;
    if (shouldPlayNow) {
      hasPlayingTrack = true;
    }
    const timestamp = new Date(baseMs + index * 1000).toISOString();
    return {
      video_id: item.videoId,
      title: item.title,
      author_name: item.authorName,
      thumbnail_url: item.thumbnailUrl,
      requested_by: requester,
      requested_by_user_id: userId,
      message: null,
      status: shouldPlayNow ? "playing" : "queued",
      created_at: timestamp,
      started_at: shouldPlayNow ? timestamp : null,
    };
  });

  const { data: insertedRows, error: insertError } = await supabase
    .from("tracks")
    .insert(rowsToInsert)
    .select("id");

  if (insertError) {
    return NextResponse.json(
      { error: `재생목록 곡을 추가하지 못했습니다: ${insertError.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({
    playlistTitle: playlist.playlistTitle,
    addedCount: rowsToInsert.length,
    skippedCount: playlist.skippedCount,
    duplicateCount,
    addedIds: ((insertedRows ?? []) as Array<{ id: string }>).map(
      (row) => row.id
    ),
  });
}

import type { SupabaseClient } from "@supabase/supabase-js";
import { getYoutubeThumbnailUrl } from "@/lib/youtube";
import type { YoutubeMetadata } from "@/types/jukebox";

interface OEmbedResponse {
  title?: string;
  author_name?: string;
  thumbnail_url?: string;
}

export async function fetchYoutubeMetadata(
  videoId: string
): Promise<{ ok: true; data: YoutubeMetadata } | { ok: false; status: number; error: string }> {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    watchUrl
  )}&format=json`;

  try {
    const response = await fetch(oembedUrl, { cache: "no-store" });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          status: 403,
          error:
            "업로더가 외부 사이트 재생(퍼가기)을 막아둔 영상입니다. 같은 노래의 가사(Lyrics) 영상 등 다른 링크로 신청해 주세요.",
        };
      }
      if (response.status === 404) {
        return {
          ok: false,
          status: 404,
          error:
            "영상을 찾을 수 없습니다. 삭제되었거나 비공개 처리된 유튜브 링크인지 확인해 주세요.",
        };
      }
      return {
        ok: false,
        status: 502,
        error: "유튜브 영상 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.",
      };
    }

    const data = (await response.json()) as OEmbedResponse;
    return {
      ok: true,
      data: {
        videoId,
        title: data.title?.trim() || `YouTube (${videoId})`,
        authorName: data.author_name?.trim() || "",
        thumbnailUrl: data.thumbnail_url || getYoutubeThumbnailUrl(videoId),
      },
    };
  } catch {
    return {
      ok: false,
      status: 502,
      error: "유튜브 메타데이터 조회 중 오류가 발생했습니다.",
    };
  }
}

export async function advanceTrackInDb(
  supabase: SupabaseClient,
  currentTrackId: string | null,
  finishStatus: "played" | "skipped" = "played"
): Promise<void> {
  if (currentTrackId) {
    await supabase
      .from("tracks")
      .update({ status: finishStatus })
      .eq("id", currentTrackId)
      .eq("status", "playing");
  }

  const { data: nextCandidates } = await supabase
    .from("tracks")
    .select("id")
    .eq("status", "queued")
    .order("created_at", { ascending: true })
    .limit(1);

  const nextTrack = nextCandidates?.[0];
  if (nextTrack) {
    await supabase
      .from("tracks")
      .update({
        status: "playing",
        started_at: new Date().toISOString(),
      })
      .eq("id", nextTrack.id)
      .eq("status", "queued");
  }
}

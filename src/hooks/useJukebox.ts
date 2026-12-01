"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DefaultPresetId } from "@/lib/defaultTrack";
import {
  getSupabaseClient,
  isSupabaseConfigured,
  SKIP_THRESHOLD,
} from "@/lib/supabase";
import { extractYoutubeVideoId } from "@/lib/youtube";
import type {
  PlayerSettings,
  TopLikedTrack,
  Track,
  TrackWithVotes,
  Vote,
  VoteType,
  YoutubeMetadata,
  YoutubePlaylistResponse,
} from "@/types/jukebox";

const REALTIME_FETCH_DEBOUNCE_MS = 150;
const VOLUME_SYNC_DEBOUNCE_MS = 200;
const HISTORY_LIMIT = 15;
const TOP_LIKED_LIMIT = 10;
const MAX_MESSAGE_LENGTH = 60;

function parseBgmMode(raw?: string | null): DefaultPresetId {
  if (
    raw === "auto" ||
    raw === "christmas" ||
    raw === "jazz" ||
    raw === "piano" ||
    raw === "synthwave" ||
    raw === "custom"
  ) {
    return raw;
  }
  return "auto";
}

export interface AddPlaylistResult {
  playlistTitle: string;
  addedCount: number;
  skippedCount: number;
  duplicateCount: number;
  addedIds: string[];
}

interface UseJukeboxResult {
  nowPlaying: TrackWithVotes | null;
  queue: TrackWithVotes[];
  history: TrackWithVotes[];
  topLikedTracks: TopLikedTrack[];
  volume: number;
  isMuted: boolean;
  bgmMode: DefaultPresetId;
  isLoading: boolean;
  error: string | null;
  skipThreshold: number;
  isConfigured: boolean;
  addTrack: (
    url: string,
    requestedBy: string,
    message?: string
  ) => Promise<string>;
  addPlaylist: (url: string, requestedBy: string) => Promise<AddPlaylistResult>;
  toggleVote: (trackId: string, type: VoteType) => Promise<void>;
  advanceToNextTrack: (
    currentTrackId: string | null,
    finishStatus?: "played" | "skipped"
  ) => Promise<void>;
  playTrackNow: (trackId: string) => Promise<void>;
  reorderQueue: (orderedTrackIds: string[]) => Promise<void>;
  clearQueue: () => Promise<void>;
  removeTrack: (trackId: string) => Promise<void>;
  updateVolume: (nextVolume: number) => Promise<void>;
  toggleMute: () => Promise<void>;
  updateBgmMode: (nextMode: DefaultPresetId) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useJukebox(userId: string): UseJukeboxResult {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [votes, setVotes] = useState<Vote[]>([]);
  const [topLikedTracks, setTopLikedTracks] = useState<TopLikedTrack[]>([]);
  const [volume, setVolumeState] = useState<number>(70);
  const [isMuted, setIsMutedState] = useState<boolean>(false);
  const [bgmMode, setBgmModeState] = useState<DefaultPresetId>("auto");
  const [isLoading, setIsLoading] = useState<boolean>(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);

  const realtimeFetchTimerRef = useRef<number | null>(null);
  const volumeSyncTimerRef = useRef<number | null>(null);

  const fetchAll = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setIsLoading(false);
      return;
    }

    const [activeResult, historyResult, settingsResult, allLikeVotesResult] =
      await Promise.all([
        supabase
          .from("tracks")
          .select("*")
          .in("status", ["playing", "queued"])
          .order("created_at", { ascending: true }),
        supabase
          .from("tracks")
          .select("*")
          .in("status", ["played", "skipped"])
          .order("created_at", { ascending: false })
          .limit(HISTORY_LIMIT),
        supabase.from("player_settings").select("*").eq("id", 1).maybeSingle(),
        supabase.from("votes").select("track_id").eq("type", "like"),
      ]);

    if (activeResult.error) {
      setError(`곡 목록을 불러오지 못했습니다: ${activeResult.error.message}`);
      setIsLoading(false);
      return;
    }

    if (historyResult.error) {
      setError(
        `재생 기록을 불러오지 못했습니다: ${historyResult.error.message}`
      );
      setIsLoading(false);
      return;
    }

    const activeTracks = (activeResult.data ?? []) as Track[];
    const historyTracks = (historyResult.data ?? []) as Track[];
    const mergedTracks = [...activeTracks, ...historyTracks];
    const trackIds = mergedTracks.map((track) => track.id);

    // 인기곡 집계용 상위 track_id 추출
    const likeCountsByTrackId = new Map<string, number>();
    if (!allLikeVotesResult.error && allLikeVotesResult.data) {
      for (const row of allLikeVotesResult.data as Array<{ track_id: string }>) {
        likeCountsByTrackId.set(
          row.track_id,
          (likeCountsByTrackId.get(row.track_id) ?? 0) + 1
        );
      }
    }

    const topTrackIds = Array.from(likeCountsByTrackId.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([trackId]) => trackId);

    const [votesResult, topTracksResult] = await Promise.all([
      trackIds.length > 0
        ? supabase.from("votes").select("*").in("track_id", trackIds)
        : Promise.resolve({ data: [], error: null }),
      topTrackIds.length > 0
        ? supabase
            .from("tracks")
            .select("id, video_id, title, author_name, thumbnail_url, requested_by, created_at")
            .in("id", topTrackIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (votesResult.error) {
      setError(
        `투표 정보를 불러오지 못했습니다: ${votesResult.error.message}`
      );
      setIsLoading(false);
      return;
    }

    // video_id 기준으로 좋아요 수 합산 (같은 노래 중복 신청 시 통합 집계)
    if (!topTracksResult.error && topTracksResult.data) {
      const aggregated = new Map<
        string,
        TopLikedTrack & { latestCreatedAt: number }
      >();

      for (const row of topTracksResult.data as Array<{
        id: string;
        video_id: string;
        title: string;
        author_name: string;
        thumbnail_url: string;
        requested_by: string;
        created_at: string;
      }>) {
        const likes = likeCountsByTrackId.get(row.id) ?? 0;
        if (likes <= 0) continue;

        const createdAtMs = Date.parse(row.created_at) || 0;
        const existing = aggregated.get(row.video_id);

        if (existing) {
          existing.totalLikes += likes;
          if (createdAtMs >= existing.latestCreatedAt) {
            existing.latestCreatedAt = createdAtMs;
            existing.lastRequestedBy = row.requested_by;
            existing.title = row.title;
            existing.authorName = row.author_name;
            existing.thumbnailUrl = row.thumbnail_url;
          }
        } else {
          aggregated.set(row.video_id, {
            videoId: row.video_id,
            title: row.title,
            authorName: row.author_name,
            thumbnailUrl: row.thumbnail_url,
            totalLikes: likes,
            lastRequestedBy: row.requested_by,
            latestCreatedAt: createdAtMs,
          });
        }
      }

      const sortedTop: TopLikedTrack[] = Array.from(aggregated.values())
        .sort(
          (a, b) =>
            b.totalLikes - a.totalLikes || b.latestCreatedAt - a.latestCreatedAt
        )
        .slice(0, TOP_LIKED_LIMIT)
        .map(({ latestCreatedAt: _unused, ...item }) => {
          void _unused;
          return item;
        });

      setTopLikedTracks(sortedTop);
    } else {
      setTopLikedTracks([]);
    }

    setTracks(mergedTracks);
    setVotes((votesResult.data ?? []) as Vote[]);

    if (!settingsResult.error && settingsResult.data) {
      const settings = settingsResult.data as PlayerSettings;
      setVolumeState(settings.volume);
      setIsMutedState(settings.is_muted);
      if (settings.bgm_mode) {
        setBgmModeState(parseBgmMode(settings.bgm_mode));
      }
    }

    setError(null);
    setIsLoading(false);
  }, []);

  const scheduleFetchAll = useCallback(() => {
    if (realtimeFetchTimerRef.current !== null) {
      window.clearTimeout(realtimeFetchTimerRef.current);
    }
    realtimeFetchTimerRef.current = window.setTimeout(() => {
      realtimeFetchTimerRef.current = null;
      void fetchAll();
    }, REALTIME_FETCH_DEBOUNCE_MS);
  }, [fetchAll]);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      return;
    }

    const initialTimer = window.setTimeout(() => {
      void fetchAll();
    }, 0);

    const supabase = getSupabaseClient();
    if (!supabase) {
      window.clearTimeout(initialTimer);
      return;
    }

    const channel = supabase
      .channel("jukedesk-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tracks" },
        () => {
          scheduleFetchAll();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "votes" },
        () => {
          scheduleFetchAll();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "player_settings" },
        (payload) => {
          const next = payload.new as Partial<PlayerSettings> | undefined;
          if (typeof next?.volume === "number") {
            setVolumeState(next.volume);
          }
          if (typeof next?.is_muted === "boolean") {
            setIsMutedState(next.is_muted);
          }
          if (typeof next?.bgm_mode === "string") {
            setBgmModeState(parseBgmMode(next.bgm_mode));
          }
        }
      )
      .subscribe();

    const handleOnline = () => {
      scheduleFetchAll();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        scheduleFetchAll();
      }
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearTimeout(initialTimer);
      if (realtimeFetchTimerRef.current !== null) {
        window.clearTimeout(realtimeFetchTimerRef.current);
        realtimeFetchTimerRef.current = null;
      }
      if (volumeSyncTimerRef.current !== null) {
        window.clearTimeout(volumeSyncTimerRef.current);
        volumeSyncTimerRef.current = null;
      }
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      void supabase.removeChannel(channel);
    };
  }, [fetchAll, scheduleFetchAll]);

  const enrichedTracks = useMemo<TrackWithVotes[]>(() => {
    const votesByTrack = new Map<string, Vote[]>();
    for (const vote of votes) {
      const list = votesByTrack.get(vote.track_id) ?? [];
      list.push(vote);
      votesByTrack.set(vote.track_id, list);
    }

    return tracks.map((track) => {
      const trackVotes = votesByTrack.get(track.id) ?? [];
      let likeCount = 0;
      let skipCount = 0;
      let likedByMe = false;
      let skippedByMe = false;

      for (const vote of trackVotes) {
        if (vote.type === "like") {
          likeCount += 1;
          if (userId && vote.user_id === userId) likedByMe = true;
        } else if (vote.type === "skip") {
          skipCount += 1;
          if (userId && vote.user_id === userId) skippedByMe = true;
        }
      }

      return {
        ...track,
        likeCount,
        skipCount,
        likedByMe,
        skippedByMe,
      };
    });
  }, [tracks, votes, userId]);

  const nowPlaying = useMemo(
    () => enrichedTracks.find((track) => track.status === "playing") ?? null,
    [enrichedTracks]
  );

  const queue = useMemo(
    () =>
      enrichedTracks
        .filter((track) => track.status === "queued")
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)),
    [enrichedTracks]
  );

  const history = useMemo(
    () =>
      enrichedTracks
        .filter(
          (track) => track.status === "played" || track.status === "skipped"
        )
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, HISTORY_LIMIT),
    [enrichedTracks]
  );

  const advanceToNextTrack = useCallback(
    async (
      currentTrackId: string | null,
      finishStatus: "played" | "skipped" = "played"
    ) => {
      const supabase = getSupabaseClient();
      if (!supabase) return;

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

      await fetchAll();
    },
    [fetchAll]
  );

  const addTrack = useCallback(
    async (url: string, requestedBy: string, message?: string) => {
      const supabase = getSupabaseClient();
      if (!supabase) {
        throw new Error("Supabase 환경 변수가 설정되지 않았습니다.");
      }

      const videoId = extractYoutubeVideoId(url);
      if (!videoId) {
        throw new Error("올바른 유튜브 링크 또는 영상 ID를 입력해 주세요.");
      }

      const { data: duplicateRows } = await supabase
        .from("tracks")
        .select("id, status")
        .eq("video_id", videoId)
        .in("status", ["playing", "queued"])
        .limit(1);

      if ((duplicateRows?.length ?? 0) > 0) {
        const isPlayingNow = duplicateRows?.[0]?.status === "playing";
        throw new Error(
          isPlayingNow
            ? "이미 현재 재생 중인 곡입니다."
            : "이미 대기열에 등록되어 있는 곡입니다."
        );
      }

      const response = await fetch(
        `/api/youtube/oembed?videoId=${encodeURIComponent(videoId)}`
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          body?.error ?? "유튜브 영상 정보를 가져오지 못했습니다."
        );
      }

      const metadata = (await response.json()) as YoutubeMetadata;

      const { data: playingRows } = await supabase
        .from("tracks")
        .select("id")
        .eq("status", "playing")
        .limit(1);

      const hasPlayingTrack = (playingRows?.length ?? 0) > 0;
      const trimmedMessage = message?.trim().slice(0, MAX_MESSAGE_LENGTH) || null;

      const { data: insertedRow, error: insertError } = await supabase
        .from("tracks")
        .insert({
          video_id: metadata.videoId,
          title: metadata.title,
          author_name: metadata.authorName,
          thumbnail_url: metadata.thumbnailUrl,
          requested_by: requestedBy.trim() || "익명",
          message: trimmedMessage,
          status: hasPlayingTrack ? "queued" : "playing",
          started_at: hasPlayingTrack ? null : new Date().toISOString(),
        })
        .select("id")
        .single();

      if (insertError) {
        throw new Error(`곡을 추가하지 못했습니다: ${insertError.message}`);
      }

      await fetchAll();
      return (insertedRow as { id: string }).id;
    },
    [fetchAll]
  );

  const addPlaylist = useCallback(
    async (url: string, requestedBy: string): Promise<AddPlaylistResult> => {
      const supabase = getSupabaseClient();
      if (!supabase) {
        throw new Error("Supabase 환경 변수가 설정되지 않았습니다.");
      }

      const response = await fetch(
        `/api/youtube/playlist?list=${encodeURIComponent(url.trim())}`
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          body?.error ?? "유튜브 재생목록을 불러오지 못했습니다."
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
        throw new Error(
          "재생목록의 모든 곡이 이미 재생 중이거나 대기열에 등록되어 있습니다."
        );
      }

      const requester = requestedBy.trim() || "마스터";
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
        throw new Error(
          `재생목록 곡을 추가하지 못했습니다: ${insertError.message}`
        );
      }

      await fetchAll();

      return {
        playlistTitle: playlist.playlistTitle,
        addedCount: rowsToInsert.length,
        skippedCount: playlist.skippedCount,
        duplicateCount,
        addedIds: ((insertedRows ?? []) as Array<{ id: string }>).map(
          (row) => row.id
        ),
      };
    },
    [fetchAll]
  );

  const toggleVote = useCallback(
    async (trackId: string, type: VoteType) => {
      const supabase = getSupabaseClient();
      if (!supabase || !userId) return;

      const existing = votes.find(
        (vote) =>
          vote.track_id === trackId &&
          vote.user_id === userId &&
          vote.type === type
      );

      if (existing) {
        await supabase.from("votes").delete().eq("id", existing.id);
        await fetchAll();
        return;
      }

      const { error: insertError } = await supabase.from("votes").insert({
        track_id: trackId,
        user_id: userId,
        type,
      });

      if (insertError) {
        console.error("Failed to insert vote:", insertError.message);
        return;
      }

      if (type === "skip") {
        const { count } = await supabase
          .from("votes")
          .select("*", { count: "exact", head: true })
          .eq("track_id", trackId)
          .eq("type", "skip");

        if ((count ?? 0) >= SKIP_THRESHOLD) {
          await advanceToNextTrack(trackId, "skipped");
          return;
        }
      }

      await fetchAll();
    },
    [votes, userId, fetchAll, advanceToNextTrack]
  );

  const removeTrack = useCallback(
    async (trackId: string) => {
      const supabase = getSupabaseClient();
      if (!supabase) return;

      await supabase
        .from("tracks")
        .delete()
        .eq("id", trackId)
        .eq("status", "queued");

      await fetchAll();
    },
    [fetchAll]
  );

  const playTrackNow = useCallback(
    async (trackId: string) => {
      const supabase = getSupabaseClient();
      if (!supabase) return;

      await supabase
        .from("tracks")
        .update({ status: "skipped" })
        .eq("status", "playing");

      await supabase
        .from("tracks")
        .update({
          status: "playing",
          started_at: new Date().toISOString(),
        })
        .eq("id", trackId);

      await fetchAll();
    },
    [fetchAll]
  );

  const reorderQueue = useCallback(
    async (orderedTrackIds: string[]) => {
      const supabase = getSupabaseClient();
      if (!supabase || orderedTrackIds.length < 2) return;

      const queuedTracks = tracks.filter((track) => track.status === "queued");
      const timestamps = queuedTracks
        .map((track) => Date.parse(track.created_at))
        .filter((ms) => Number.isFinite(ms));

      const baseMs =
        timestamps.length > 0 ? Math.min(...timestamps) : Date.now();

      const nextCreatedAtById = new Map<string, string>();
      orderedTrackIds.forEach((id, index) => {
        nextCreatedAtById.set(id, new Date(baseMs + index * 1000).toISOString());
      });

      setTracks((prev) =>
        prev.map((track) => {
          const nextCreatedAt = nextCreatedAtById.get(track.id);
          return nextCreatedAt
            ? { ...track, created_at: nextCreatedAt }
            : track;
        })
      );

      await Promise.all(
        orderedTrackIds.map((id) => {
          const nextCreatedAt = nextCreatedAtById.get(id);
          if (!nextCreatedAt) return Promise.resolve();
          return supabase
            .from("tracks")
            .update({ created_at: nextCreatedAt })
            .eq("id", id)
            .eq("status", "queued");
        })
      );

      await fetchAll();
    },
    [tracks, fetchAll]
  );

  const clearQueue = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    await supabase.from("tracks").delete().eq("status", "queued");
    await fetchAll();
  }, [fetchAll]);

  const updateVolume = useCallback(async (nextVolume: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVolume)));
    const nextMuted = clamped === 0;
    setVolumeState(clamped);
    setIsMutedState(nextMuted);

    const supabase = getSupabaseClient();
    if (!supabase) return;

    if (volumeSyncTimerRef.current !== null) {
      window.clearTimeout(volumeSyncTimerRef.current);
    }

    volumeSyncTimerRef.current = window.setTimeout(() => {
      volumeSyncTimerRef.current = null;
      void supabase.from("player_settings").upsert({
        id: 1,
        volume: clamped,
        is_muted: nextMuted,
        updated_at: new Date().toISOString(),
      });
    }, VOLUME_SYNC_DEBOUNCE_MS);
  }, []);

  const toggleMute = useCallback(async () => {
    const nextMuted = !isMuted;
    setIsMutedState(nextMuted);

    if (volumeSyncTimerRef.current !== null) {
      window.clearTimeout(volumeSyncTimerRef.current);
      volumeSyncTimerRef.current = null;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    await supabase.from("player_settings").upsert({
      id: 1,
      volume,
      is_muted: nextMuted,
      updated_at: new Date().toISOString(),
    });
  }, [isMuted, volume]);

  const updateBgmMode = useCallback(
    async (nextMode: DefaultPresetId) => {
      setBgmModeState(nextMode);

      const supabase = getSupabaseClient();
      if (!supabase) return;

      await supabase.from("player_settings").upsert({
        id: 1,
        volume,
        is_muted: isMuted,
        bgm_mode: nextMode,
        updated_at: new Date().toISOString(),
      });
    },
    [volume, isMuted]
  );

  return {
    nowPlaying,
    queue,
    history,
    topLikedTracks,
    volume,
    isMuted,
    bgmMode,
    isLoading,
    error,
    skipThreshold: SKIP_THRESHOLD,
    isConfigured: isSupabaseConfigured,
    addTrack,
    addPlaylist,
    toggleVote,
    advanceToNextTrack,
    playTrackNow,
    reorderQueue,
    clearQueue,
    removeTrack,
    updateVolume,
    toggleMute,
    updateBgmMode,
    refresh: fetchAll,
  };
}

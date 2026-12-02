"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getSupabaseClient,
  isSupabaseConfigured,
  SKIP_THRESHOLD,
} from "@/lib/supabase";
import type {
  PlayerSettings,
  RecommendedBgmTrack,
  TopLikedTrack,
  Track,
  TrackWithVotes,
  Vote,
  VoteType,
} from "@/types/jukebox";

const REALTIME_FETCH_DEBOUNCE_MS = 150;
const VOLUME_SYNC_DEBOUNCE_MS = 200;
const HISTORY_LIMIT = 15;
const TOP_LIKED_LIMIT = 10;

export type AdvanceReason = "ended" | "error" | "force-skip";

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
  recommendedBgm: RecommendedBgmTrack | null;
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
    finishStatus?: "played" | "skipped",
    reason?: AdvanceReason
  ) => Promise<void>;
  playTrackNow: (trackId: string) => Promise<void>;
  reorderQueue: (orderedTrackIds: string[]) => Promise<void>;
  clearQueue: () => Promise<void>;
  removeTrack: (trackId: string) => Promise<void>;
  updateVolume: (nextVolume: number) => Promise<void>;
  toggleMute: () => Promise<void>;
  selectRecommendedBgm: (
    enabled: boolean,
    previousVideoId: string | null,
    failedVideoIds: string[]
  ) => Promise<RecommendedBgmTrack | null>;
  refresh: () => Promise<void>;
}

export function useJukebox(
  userId: string,
  masterKey?: string
): UseJukeboxResult {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [votes, setVotes] = useState<Vote[]>([]);
  const [topLikedTracks, setTopLikedTracks] = useState<TopLikedTrack[]>([]);
  const [volume, setVolumeState] = useState<number>(70);
  const [isMuted, setIsMutedState] = useState<boolean>(false);
  const [recommendedBgm, setRecommendedBgm] =
    useState<RecommendedBgmTrack | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);

  const realtimeFetchTimerRef = useRef<number | null>(null);
  const volumeSyncTimerRef = useRef<number | null>(null);
  const bgmRevisionRef = useRef(0);

  const apiRequest = useCallback(
    async <T = { ok: boolean }>(
      path: string,
      init: { method: string; body?: unknown }
    ): Promise<T> => {
      const headers: Record<string, string> = {};
      if (init.body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      if (userId) {
        headers["x-user-id"] = userId;
      }
      if (masterKey) {
        headers["x-master-key"] = masterKey;
      }

      const response = await fetch(path, {
        method: init.method,
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });

      const data = (await response.json().catch(() => null)) as
        | (T & { error?: string })
        | null;

      if (!response.ok) {
        throw new Error(data?.error ?? "요청을 처리하지 못했습니다.");
      }

      return (data ?? { ok: true }) as T;
    },
    [userId, masterKey]
  );

  const fetchAll = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setIsLoading(false);
      return;
    }

    const bgmRevision = bgmRevisionRef.current;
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
            .select(
              "id, video_id, title, author_name, thumbnail_url, requested_by, created_at"
            )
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
      if (bgmRevision === bgmRevisionRef.current) {
        setRecommendedBgm(settings.bgm_track ?? null);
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
          if (next?.bgm_track !== undefined) {
            bgmRevisionRef.current += 1;
            setRecommendedBgm(next.bgm_track);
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
      finishStatus: "played" | "skipped" = "played",
      reason: AdvanceReason = "force-skip"
    ) => {
      if (!isSupabaseConfigured) return;
      await apiRequest("/api/jukebox/tracks/advance", {
        method: "POST",
        body: { currentTrackId, finishStatus, reason },
      });
      await fetchAll();
    },
    [apiRequest, fetchAll]
  );

  const addTrack = useCallback(
    async (url: string, requestedBy: string, message?: string) => {
      if (!isSupabaseConfigured) {
        throw new Error("Supabase 환경 변수가 설정되지 않았습니다.");
      }

      const result = await apiRequest<{ id: string }>("/api/jukebox/tracks", {
        method: "POST",
        body: { url, requestedBy, userId, message },
      });

      await fetchAll();
      return result.id;
    },
    [apiRequest, fetchAll, userId]
  );

  const addPlaylist = useCallback(
    async (url: string, requestedBy: string): Promise<AddPlaylistResult> => {
      if (!isSupabaseConfigured) {
        throw new Error("Supabase 환경 변수가 설정되지 않았습니다.");
      }

      const result = await apiRequest<AddPlaylistResult>(
        "/api/jukebox/playlist",
        {
          method: "POST",
          body: { url, requestedBy, userId },
        }
      );

      await fetchAll();
      return result;
    },
    [apiRequest, fetchAll, userId]
  );

  const toggleVote = useCallback(
    async (trackId: string, type: VoteType) => {
      if (!isSupabaseConfigured || !userId) return;
      try {
        await apiRequest("/api/jukebox/votes", {
          method: "POST",
          body: { trackId, userId, type },
        });
        await fetchAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "투표를 처리하지 못했습니다."
        );
      }
    },
    [apiRequest, fetchAll, userId]
  );

  const removeTrack = useCallback(
    async (trackId: string) => {
      if (!isSupabaseConfigured) return;
      try {
        await apiRequest(`/api/jukebox/tracks/${encodeURIComponent(trackId)}`, {
          method: "DELETE",
        });
        await fetchAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "곡을 삭제하지 못했습니다."
        );
      }
    },
    [apiRequest, fetchAll]
  );

  const playTrackNow = useCallback(
    async (trackId: string) => {
      if (!isSupabaseConfigured) return;
      await apiRequest("/api/jukebox/tracks/play-now", {
        method: "POST",
        body: { trackId },
      });
      await fetchAll();
    },
    [apiRequest, fetchAll]
  );

  const reorderQueue = useCallback(
    async (orderedTrackIds: string[]) => {
      if (!isSupabaseConfigured || orderedTrackIds.length < 2) return;

      const queuedTracks = tracks.filter((track) => track.status === "queued");
      const timestamps = queuedTracks
        .map((track) => Date.parse(track.created_at))
        .filter((ms) => Number.isFinite(ms));
      const baseMs =
        timestamps.length > 0 ? Math.min(...timestamps) : Date.now();

      const nextCreatedAtById = new Map<string, string>();
      orderedTrackIds.forEach((id, index) => {
        nextCreatedAtById.set(
          id,
          new Date(baseMs + index * 1000).toISOString()
        );
      });

      setTracks((prev) =>
        prev.map((track) => {
          const nextCreatedAt = nextCreatedAtById.get(track.id);
          return nextCreatedAt
            ? { ...track, created_at: nextCreatedAt }
            : track;
        })
      );

      await apiRequest("/api/jukebox/tracks/reorder", {
        method: "POST",
        body: { orderedTrackIds },
      });
      await fetchAll();
    },
    [apiRequest, fetchAll, tracks]
  );

  const clearQueue = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    await apiRequest("/api/jukebox/tracks", { method: "DELETE" });
    await fetchAll();
  }, [apiRequest, fetchAll]);

  const updateVolume = useCallback(
    async (nextVolume: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(nextVolume)));
      const nextMuted = clamped === 0;
      setVolumeState(clamped);
      setIsMutedState(nextMuted);

      if (!isSupabaseConfigured) return;

      if (volumeSyncTimerRef.current !== null) {
        window.clearTimeout(volumeSyncTimerRef.current);
      }

      volumeSyncTimerRef.current = window.setTimeout(() => {
        volumeSyncTimerRef.current = null;
        void apiRequest("/api/jukebox/settings", {
          method: "PATCH",
          body: { volume: clamped, isMuted: nextMuted },
        }).catch(() => {
          // 볼륨 슬라이더 연속 조작 중 일시 오류 무시
        });
      }, VOLUME_SYNC_DEBOUNCE_MS);
    },
    [apiRequest]
  );

  const toggleMute = useCallback(async () => {
    const nextMuted = !isMuted;
    setIsMutedState(nextMuted);

    if (volumeSyncTimerRef.current !== null) {
      window.clearTimeout(volumeSyncTimerRef.current);
      volumeSyncTimerRef.current = null;
    }

    if (!isSupabaseConfigured) return;

    await apiRequest("/api/jukebox/settings", {
      method: "PATCH",
      body: { volume, isMuted: nextMuted },
    });
  }, [apiRequest, isMuted, volume]);

  const selectRecommendedBgm = useCallback(
    async (
      enabled: boolean,
      previousVideoId: string | null,
      failedVideoIds: string[]
    ) => {
      const { track } = await apiRequest<{ track: RecommendedBgmTrack | null }>(
        "/api/jukebox/bgm",
        { method: "POST", body: { enabled, previousVideoId, failedVideoIds } }
      );
      return track;
    },
    [apiRequest]
  );

  return {
    nowPlaying,
    queue,
    history,
    topLikedTracks,
    volume,
    isMuted,
    recommendedBgm,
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
    selectRecommendedBgm,
    refresh: fetchAll,
  };
}

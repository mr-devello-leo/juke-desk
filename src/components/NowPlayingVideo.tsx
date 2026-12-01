"use client";

import { useCallback, useRef, useState } from "react";
import YouTube, {
  type YouTubeEvent,
  type YouTubePlayer,
  type YouTubeProps,
} from "react-youtube";
import {
  ExternalLink,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { getYoutubeWatchUrl } from "@/lib/youtube";

interface NowPlayingVideoProps {
  videoId: string;
  title: string;
  startedAt?: string | null;
  onClose: () => void;
}

function getElapsedSeconds(startedAt?: string | null): number {
  if (!startedAt) return 0;
  const startedMs = Date.parse(startedAt);
  if (!Number.isFinite(startedMs)) return 0;
  return Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
}

export function NowPlayingVideo({
  videoId,
  title,
  startedAt,
  onClose,
}: NowPlayingVideoProps) {
  const playerRef = useRef<YouTubePlayer | null>(null);
  const [isLocalMuted, setIsLocalMuted] = useState(true);
  const [playerErrorCode, setPlayerErrorCode] = useState<number | null>(null);

  const syncToHostTime = useCallback(
    (target: YouTubePlayer | null) => {
      if (!target || !startedAt) return;
      const elapsed = getElapsedSeconds(startedAt);
      try {
        const duration = target.getDuration?.() ?? 0;
        // 영상 길이를 초과하지 않는 범위에서만 싱크 이동
        if (elapsed > 1 && (duration <= 0 || elapsed < duration - 2)) {
          target.seekTo(elapsed, true);
        }
      } catch {
        // 플레이어 준비 전이거나 언마운트 중일 때는 무시
      }
    },
    [startedAt]
  );

  const handleReady: YouTubeProps["onReady"] = (event: YouTubeEvent) => {
    playerRef.current = event.target;
    setPlayerErrorCode(null);
    try {
      // 사무실 스피커와 소리가 겹치지 않도록 기본 음소거로 시작
      event.target.mute();
      setIsLocalMuted(true);
      syncToHostTime(event.target);
      event.target.playVideo();
    } catch {
      // 브라우저 자동재생 정책 등으로 실패해도 유저가 직접 재생 가능
    }
  };

  const handleToggleLocalMute = () => {
    const target = playerRef.current;
    if (!target) return;
    try {
      if (isLocalMuted) {
        target.unMute();
        setIsLocalMuted(false);
      } else {
        target.mute();
        setIsLocalMuted(true);
      }
    } catch {
      // 무시
    }
  };

  const handleManualSync = () => {
    syncToHostTime(playerRef.current);
  };

  const handleError: YouTubeProps["onError"] = (event: YouTubeEvent<number>) => {
    setPlayerErrorCode(event.data);
  };

  const youtubeOpts: YouTubeProps["opts"] = {
    width: "100%",
    height: "100%",
    playerVars: {
      autoplay: 1,
      mute: 1,
      controls: 1,
      rel: 0,
      modestbranding: 1,
      playsinline: 1,
    },
  };

  const watchUrl = getYoutubeWatchUrl(videoId);

  return (
    <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950">
      {/* Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/70 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2 text-xs text-zinc-400">
          <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" />
          <span className="truncate">
            {isLocalMuted
              ? "스피커 중복 방지를 위해 음소거 재생 중"
              : "내 기기 소리 켜짐"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleLocalMute}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition ${
              isLocalMuted
                ? "bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                : "bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40 hover:bg-indigo-500/30"
            }`}
          >
            {isLocalMuted ? (
              <>
                <VolumeX className="h-3.5 w-3.5" />
                소리 켜기
              </>
            ) : (
              <>
                <Volume2 className="h-3.5 w-3.5" />
                음소거
              </>
            )}
          </button>

          {startedAt && (
            <button
              type="button"
              onClick={handleManualSync}
              title="현재 사무실 재생 시점에 맞추기"
              className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-zinc-200 transition hover:bg-zinc-700"
            >
              <RefreshCw className="h-3 w-3" />
              싱크 맞추기
            </button>
          )}

          <a
            href={watchUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="YouTube에서 새 탭으로 열기"
            className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-zinc-200 transition hover:bg-zinc-700"
          >
            <ExternalLink className="h-3 w-3" />
            YouTube
          </a>

          <button
            type="button"
            onClick={onClose}
            aria-label="영상 닫기"
            className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Video Player */}
      {playerErrorCode !== null ? (
        <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 px-4 text-center">
          <p className="text-xs leading-relaxed break-keep text-zinc-400">
            이 영상은 앱 내 재생을 지원하지 않습니다 (Error {playerErrorCode}).
          </p>
          <a
            href={watchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-800 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-zinc-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            YouTube에서 직접 보기
          </a>
        </div>
      ) : (
        <div className="aspect-video w-full bg-black" aria-label={`${title} 영상 플레이어`}>
          <YouTube
            key={videoId}
            videoId={videoId}
            opts={youtubeOpts}
            onReady={handleReady}
            onError={handleError}
            className="h-full w-full"
            iframeClassName="h-full w-full"
          />
        </div>
      )}
    </div>
  );
}

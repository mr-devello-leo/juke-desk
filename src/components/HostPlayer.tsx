"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import YouTube, {
  type YouTubeEvent,
  type YouTubePlayer,
  type YouTubeProps,
} from "react-youtube";
import {
  ArrowLeft,
  Disc3,
  MessageSquareQuote,
  Music2,
  Play,
  QrCode,
  SkipForward,
  Smartphone,
  Sparkles,
  Volume2,
} from "lucide-react";
import { SetupGuideBanner } from "@/components/SetupGuideBanner";
import { useJukebox } from "@/hooks/useJukebox";
import type { RecommendedBgmTrack } from "@/types/jukebox";

const emptySubscribe = () => () => {};

function useRemoteOrigin(): string {
  return useSyncExternalStore(
    emptySubscribe,
    () => window.location.origin,
    () => "https://juke-desk.vercel.app"
  );
}

function useSessionMasterKey(): string | undefined {
  const key = useSyncExternalStore(
    emptySubscribe,
    () => {
      try {
        return window.sessionStorage.getItem("jukedesk_master_key") ?? "";
      } catch {
        return "";
      }
    },
    () => ""
  );
  return key || undefined;
}

export function HostPlayer() {
  const sessionMasterKey = useSessionMasterKey();
  const {
    nowPlaying,
    queue,
    volume,
    isMuted,
    isLoading,
    skipThreshold,
    isConfigured,
    advanceToNextTrack,
    selectRecommendedBgm,
  } = useJukebox("host-player", sessionMasterKey);

  const remoteOrigin = useRemoteOrigin();
  const [isDefaultBgmEnabled, setIsDefaultBgmEnabled] = useState(true);
  const [showQrCode, setShowQrCode] = useState(true);
  const [bgmTurn, setBgmTurn] = useState(0);
  const [bgmSelection, setBgmSelection] = useState<{
    turn: number;
    track: RecommendedBgmTrack | null;
    error?: string;
  } | null>(null);

  const [isUnlocked, setIsUnlocked] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [playerNotice, setPlayerNotice] = useState<string | null>(null);

  const playerRef = useRef<YouTubePlayer | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const errorSkipTimerRef = useRef<number | null>(null);
  const previousBgmVideoIdRef = useRef<string | null>(null);
  const failedBgmVideoIdsRef = useRef(new Set<string>());
  const bgmRequestRef = useRef(Promise.resolve());

  const shouldPlayBgm =
    isDefaultBgmEnabled && !nowPlaying && queue.length === 0;
  const activeBgmSelection =
    shouldPlayBgm && isUnlocked && bgmSelection?.turn === bgmTurn
      ? bgmSelection
      : null;
  const currentBgm = activeBgmSelection?.track;
  const isBgmLoading = isConfigured && shouldPlayBgm && !activeBgmSelection;
  const notice = playerNotice ?? activeBgmSelection?.error;

  useEffect(() => {
    if (!isUnlocked || !isConfigured || isLoading) return;

    let cancelled = false;
    // 이전 전환의 응답이 늦어져도 원격 표시가 최신 요청 순서를 따릅니다.
    bgmRequestRef.current = bgmRequestRef.current.then(async () => {
      if (cancelled) return;

      try {
        const track = await selectRecommendedBgm(
          shouldPlayBgm,
          previousBgmVideoIdRef.current,
          Array.from(failedBgmVideoIdsRef.current)
        );
        if (cancelled) return;

        if (track) {
          previousBgmVideoIdRef.current = track.videoId;
        }
        setBgmSelection(shouldPlayBgm ? { turn: bgmTurn, track } : null);
      } catch {
        if (!cancelled && shouldPlayBgm) {
          setBgmSelection({
            turn: bgmTurn,
            track: null,
            error: "추천 BGM을 불러오지 못했습니다.",
          });
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    bgmTurn,
    isConfigured,
    isLoading,
    isUnlocked,
    selectRecommendedBgm,
    shouldPlayBgm,
  ]);

  const requestWakeLock = useCallback(async () => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) {
      return;
    }

    try {
      const sentinel = await navigator.wakeLock.request("screen");
      wakeLockRef.current = sentinel;
      setWakeLockActive(true);
      sentinel.addEventListener("release", () => {
        setWakeLockActive(false);
      });
    } catch {
      setWakeLockActive(false);
    }
  }, []);

  useEffect(() => {
    if (!isUnlocked) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void requestWakeLock();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (wakeLockRef.current) {
        void wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
      if (errorSkipTimerRef.current) {
        window.clearTimeout(errorSkipTimerRef.current);
      }
    };
  }, [isUnlocked, requestWakeLock]);

  const handleUnlockAndStart = () => {
    setIsUnlocked(true);
    void requestWakeLock();
  };

  const applyVolumeToPlayer = useCallback(
    (target: YouTubePlayer | null) => {
      if (!target) return;
      try {
        if (isMuted || volume === 0) {
          target.mute();
        } else {
          target.unMute();
          target.setVolume(volume);
        }
      } catch {
        // 플레이어가 아직 준비되지 않았거나 언마운트 중일 때는 무시
      }
    },
    [isMuted, volume]
  );

  useEffect(() => {
    applyVolumeToPlayer(playerRef.current);
  }, [applyVolumeToPlayer]);

  const handlePlayerReady: YouTubeProps["onReady"] = (event: YouTubeEvent) => {
    playerRef.current = event.target;
    applyVolumeToPlayer(event.target);
    if (isUnlocked) {
      event.target.playVideo();
    }
  };

  const handleTrackEnd: YouTubeProps["onEnd"] = () => {
    setPlayerNotice(null);

    if (nowPlaying) {
      void advanceToNextTrack(nowPlaying.id, "played", "ended");
      return;
    }

    if (currentBgm) {
      setBgmTurn((turn) => (turn === bgmTurn ? turn + 1 : turn));
    }
  };

  const handlePlayerError: YouTubeProps["onError"] = (
    event: YouTubeEvent<number>
  ) => {
    const code = event.data;

    if (errorSkipTimerRef.current) {
      window.clearTimeout(errorSkipTimerRef.current);
    }

    if (!nowPlaying) {
      if (currentBgm) {
        failedBgmVideoIdsRef.current.add(currentBgm.videoId);
        setBgmTurn((turn) => (turn === bgmTurn ? turn + 1 : turn));
      }
      return;
    }

    setPlayerNotice(
      `재생할 수 없는 영상입니다 (YouTube Error ${code}). 2초 뒤 다음 곡으로 자동 스킵합니다.`
    );

    const failedTrackId = nowPlaying.id;
    errorSkipTimerRef.current = window.setTimeout(() => {
      setPlayerNotice(null);
      void advanceToNextTrack(failedTrackId, "skipped", "error");
    }, 2000);
  };

  const youtubeOpts: YouTubeProps["opts"] = {
    width: "100%",
    height: "100%",
    playerVars: {
      autoplay: 1,
      controls: 1,
      rel: 0,
      modestbranding: 1,
    },
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 py-5 sm:gap-6 sm:px-6 sm:py-8">
      {/* Top Bar */}
      <header className="jukebox-header jukebox-host-header flex flex-col gap-3 border-b border-zinc-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="jukebox-brand-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-400 ring-1 ring-emerald-500/30">
              <Volume2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold text-white sm:text-lg">
                JukeDesk Host Player
              </h1>
              <p className="truncate text-xs text-zinc-400">
                블루투스 스피커 연결 기기 전용 재생 화면
              </p>
            </div>
          </div>

          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium whitespace-nowrap text-zinc-200 transition hover:bg-zinc-800 sm:hidden"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            리모컨
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={isDefaultBgmEnabled}
            onClick={() => {
              failedBgmVideoIdsRef.current.clear();
              setPlayerNotice(null);
              setBgmTurn((turn) => turn + 1);
              setIsDefaultBgmEnabled((prev) => !prev);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium whitespace-nowrap transition ${
              isDefaultBgmEnabled
                ? "bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30 hover:bg-indigo-500/25"
                : "bg-zinc-900 text-zinc-400 ring-1 ring-zinc-800 hover:bg-zinc-800"
            }`}
          >
            <Music2 className="h-3.5 w-3.5 shrink-0" />
            추천 BGM {isDefaultBgmEnabled ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            onClick={() => setShowQrCode((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium whitespace-nowrap transition ${
              showQrCode
                ? "bg-zinc-800 text-zinc-100 ring-1 ring-zinc-700"
                : "bg-zinc-900 text-zinc-400 ring-1 ring-zinc-800 hover:bg-zinc-800"
            }`}
          >
            <QrCode className="h-3.5 w-3.5 shrink-0" />
            QR {showQrCode ? "숨기기" : "보기"}
          </button>

          <span
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
              wakeLockActive
                ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                : "bg-zinc-900 text-zinc-400 ring-1 ring-zinc-800"
            }`}
          >
            <Smartphone className="h-3.5 w-3.5 shrink-0" />
            {wakeLockActive ? "화면 꺼짐 방지 ON" : "화면 꺼짐 방지 대기"}
          </span>

          <Link
            href="/"
            className="hidden items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium whitespace-nowrap text-zinc-200 transition hover:bg-zinc-800 sm:inline-flex"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            리모컨으로
          </Link>
        </div>
      </header>

      {!isConfigured && <SetupGuideBanner />}

      {/* Player Stage */}
      <section className="jukebox-panel jukebox-stage relative overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950">
        {!isUnlocked ? (
          <div className="flex min-h-[270px] flex-col items-center justify-center gap-4 px-5 py-8 text-center sm:aspect-video sm:min-h-0 sm:p-6">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/40 sm:h-16 sm:w-16">
              <Play className="ml-1 h-7 w-7 sm:h-8 sm:w-8" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold break-keep text-white sm:text-xl">
                주크박스 재생을 시작할까요?
              </h2>
              <p className="mx-auto max-w-md text-xs leading-relaxed break-keep text-zinc-400">
                자동재생과 화면 꺼짐 방지를 켜기 위해 처음 한 번만 눌러주세요.
                대기열이 비어 있으면 이전에 재생한 신청곡을 추천 BGM으로 틀어줍니다.
              </p>
            </div>
            <button
              type="button"
              onClick={handleUnlockAndStart}
              className="mt-1 inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-semibold whitespace-nowrap text-white transition hover:bg-indigo-500"
            >
              <Play className="h-4 w-4" />
              주크박스 시작하기
            </button>
          </div>
        ) : nowPlaying ? (
          <div className="aspect-video w-full bg-black">
            <YouTube
              key={nowPlaying.id}
              videoId={nowPlaying.video_id}
              opts={youtubeOpts}
              onReady={handlePlayerReady}
              onEnd={handleTrackEnd}
              onError={handlePlayerError}
              className="h-full w-full"
              iframeClassName="h-full w-full"
            />
          </div>
        ) : currentBgm ? (
          <div className="aspect-video w-full bg-black">
            <YouTube
              key={`bgm-${bgmTurn}-${currentBgm.videoId}`}
              videoId={currentBgm.videoId}
              opts={youtubeOpts}
              onReady={handlePlayerReady}
              onEnd={handleTrackEnd}
              onError={handlePlayerError}
              className="h-full w-full"
              iframeClassName="h-full w-full"
            />
          </div>
        ) : (
          <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 px-5 py-8 text-center sm:aspect-video sm:min-h-0 sm:p-6">
            <Disc3 className="h-11 w-11 text-zinc-700 sm:h-12 sm:w-12" />
            <p className="text-sm font-medium break-keep text-zinc-300 sm:text-base">
              {!isDefaultBgmEnabled
                ? "대기열이 비어 있습니다 (추천 BGM OFF)"
                : isLoading || queue.length > 0 || isBgmLoading
                  ? "다음 곡을 불러오는 중입니다."
                  : "재생 가능한 추천 BGM이 없습니다."}
            </p>
            <p className="max-w-xs text-xs leading-relaxed break-keep text-zinc-500">
              직원들이 리모컨에서 유튜브 링크를 신청하면 자동으로 재생이
              시작됩니다.
            </p>
          </div>
        )}
      </section>

      {notice && (
        <div role="status" className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed break-keep text-amber-200 sm:text-sm">
          {notice}
        </div>
      )}

      {/* Now Playing Info + Host Controls */}
      <section className="jukebox-panel space-y-4 rounded-3xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                {nowPlaying ? "Now Playing" : "추천 BGM"}
              </p>
              {currentBgm && (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-indigo-300">
                  <Sparkles className="h-3 w-3 shrink-0" />
                  자동 추천
                </span>
              )}
            </div>
            <p className="line-clamp-2 text-sm font-bold leading-snug text-white sm:truncate sm:text-base">
              {nowPlaying?.title ?? currentBgm?.title ?? "재생 대기 중"}
            </p>
            {nowPlaying ? (
              <div className="space-y-1.5">
                <p className="text-xs leading-relaxed text-zinc-400">
                  신청자: {nowPlaying.requested_by} · 좋아요{" "}
                  {nowPlaying.likeCount} · 스킵 {nowPlaying.skipCount}/
                  {skipThreshold}
                </p>
                {nowPlaying.message && (
                  <p className="inline-flex items-start gap-1.5 rounded-xl border border-indigo-500/20 bg-indigo-500/10 px-3 py-1.5 text-xs leading-relaxed text-indigo-200">
                    <MessageSquareQuote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-400" />
                    <span>{nowPlaying.message}</span>
                  </p>
                )}
              </div>
            ) : currentBgm ? (
              <p className="text-xs leading-relaxed break-keep text-zinc-400">
                {currentBgm.authorName ? `${currentBgm.authorName} · ` : ""}
                신청곡이 들어오면 즉시 해당 곡으로 전환됩니다
              </p>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center">
            <button
              type="button"
              disabled={!nowPlaying}
              onClick={() => {
                if (!nowPlaying) return;
                void advanceToNextTrack(
                  nowPlaying.id,
                  "skipped",
                  "force-skip"
                ).catch(() => {
                  setPlayerNotice(
                    "강제 스킵은 마스터 리모컨(/master/...)에서 이동한 기기에서만 사용할 수 있습니다."
                  );
                });
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-zinc-800 px-3 py-2.5 text-xs font-semibold whitespace-nowrap text-zinc-100 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 sm:px-4"
            >
              <SkipForward className="h-4 w-4 shrink-0" />
              강제 스킵
            </button>
          </div>
        </div>
      </section>

      {/* Queue Preview + Remote QR Code */}
      <div
        className={`grid gap-5 pb-4 ${
          showQrCode ? "sm:grid-cols-[1fr_220px]" : "grid-cols-1"
        }`}
      >
        <section className="space-y-2.5">
          <h2 className="text-sm font-semibold text-zinc-300">
            다음 대기 곡 ({queue.length})
          </h2>
          {queue.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-zinc-800 px-4 py-6 text-center text-xs leading-relaxed break-keep text-zinc-500">
              예정된 다음 곡이 없습니다.
              {nowPlaying && isDefaultBgmEnabled &&
                " 현재 곡이 끝나면 재생 기록에서 추천 BGM을 고릅니다."}
            </p>
          ) : (
            <ul className="space-y-2">
              {queue.slice(0, 5).map((track, index) => (
                <li
                  key={track.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 px-4 py-3 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="shrink-0 text-xs font-semibold text-zinc-500">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-zinc-200">
                        {track.title}
                      </p>
                      {track.message && (
                        <p className="truncate text-xs text-indigo-300/80">
                          &ldquo;{track.message}&rdquo;
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs whitespace-nowrap text-zinc-500">
                    {track.requested_by}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {showQrCode && (
          <aside className="jukebox-panel flex flex-col items-center justify-center gap-3 rounded-3xl border border-zinc-800 bg-zinc-900/60 p-4 text-center">
            <div className="rounded-2xl bg-white p-2.5 shadow-sm">
              <QRCodeSVG
                value={remoteOrigin}
                size={128}
                bgColor="#ffffff"
                fgColor="#09090b"
                level="M"
              />
            </div>
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-white">
                노래 신청 리모컨 QR
              </p>
              <p className="text-[11px] leading-relaxed break-keep text-zinc-400">
                카메라로 스캔해서 바로 노래를 신청해 보세요
              </p>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

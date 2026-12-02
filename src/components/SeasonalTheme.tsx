// 한국 시간의 12월에 주크박스 공통 크리스마스 테마를 적용합니다.
"use client";

import { useSyncExternalStore, type ReactNode } from "react";

const DAY_MS = 24 * 60 * 60 * 1000;
const KOREA_OFFSET_MS = 9 * 60 * 60 * 1000;

function getSeason() {
  const koreaDate = new Date(Date.now() + KOREA_OFFSET_MS);
  return koreaDate.getUTCMonth() === 11 ? "christmas" : undefined;
}

function subscribeToSeasonChange(notify: () => void) {
  let timer: number;

  function refreshAtMidnight() {
    window.clearTimeout(timer);
    const elapsedToday = (Date.now() + KOREA_OFFSET_MS) % DAY_MS;
    timer = window.setTimeout(refreshAtMidnight, DAY_MS - elapsedToday);
    notify();
  }

  refreshAtMidnight();
  document.addEventListener("visibilitychange", refreshAtMidnight);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", refreshAtMidnight);
  };
}

export function SeasonalTheme({ children }: { children: ReactNode }) {
  const season = useSyncExternalStore(subscribeToSeasonChange, getSeason, () => undefined);

  return (
    <div data-season={season} className="flex flex-1 flex-col">
      <link
        rel="icon"
        href={season === "christmas" ? "/christmas-favicon.ico" : "/favicon.ico?v=jukedesk"}
        type="image/x-icon"
        sizes="16x16 32x32 48x48 64x64"
      />
      {children}
    </div>
  );
}

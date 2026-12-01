import { NextRequest, NextResponse } from "next/server";
import {
  extractYoutubePlaylistId,
  getYoutubeThumbnailUrl,
  isAutoMixPlaylistId,
} from "@/lib/youtube";
import type {
  YoutubeMetadata,
  YoutubePlaylistResponse,
} from "@/types/jukebox";

const MAX_PLAYLIST_ITEMS = 15;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function extractTagContent(xml: string, tagName: string): string {
  const regex = new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`);
  const match = xml.match(regex);
  return match ? decodeXmlEntities(match[1].trim()) : "";
}

async function isEmbeddableVideo(videoId: string): Promise<boolean> {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    watchUrl
  )}&format=json`;

  try {
    const response = await fetch(oembedUrl, { cache: "no-store" });
    return response.ok;
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  const rawList = request.nextUrl.searchParams.get("list") ?? "";
  const playlistId = extractYoutubePlaylistId(rawList);

  if (!playlistId) {
    return NextResponse.json(
      { error: "올바른 유튜브 재생목록 링크 또는 ID를 입력해 주세요." },
      { status: 400 }
    );
  }

  if (isAutoMixPlaylistId(playlistId)) {
    return NextResponse.json(
      {
        error:
          "유튜브 자동 믹스(RD...)는 공개 재생목록이 아니어서 불러올 수 없습니다. 일반 재생목록(PL...) 링크를 입력해 주세요.",
      },
      { status: 400 }
    );
  }

  const feedUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(
    playlistId
  )}`;

  try {
    const response = await fetch(feedUrl, { cache: "no-store" });
    if (!response.ok) {
      return NextResponse.json(
        {
          error:
            "재생목록을 찾을 수 없거나 비공개 재생목록입니다. 공개/일부공개 재생목록인지 확인해 주세요.",
        },
        { status: 404 }
      );
    }

    const xml = await response.text();
    const headerPart = xml.split("<entry>")[0] ?? "";
    const playlistTitle =
      extractTagContent(headerPart, "title") || "YouTube 재생목록";

    const entryMatches = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
    const parsedEntries: YoutubeMetadata[] = [];

    for (const entryXml of entryMatches.slice(0, MAX_PLAYLIST_ITEMS)) {
      const videoId = extractTagContent(entryXml, "yt:videoId");
      if (!videoId) continue;

      const title = extractTagContent(entryXml, "title") || `YouTube (${videoId})`;
      const authorBlock = entryXml.match(/<author>[\s\S]*?<\/author>/)?.[0] ?? "";
      const authorName = extractTagContent(authorBlock, "name");

      parsedEntries.push({
        videoId,
        title,
        authorName,
        thumbnailUrl: getYoutubeThumbnailUrl(videoId),
      });
    }

    if (parsedEntries.length === 0) {
      return NextResponse.json(
        { error: "재생목록에 불러올 수 있는 곡이 없습니다." },
        { status: 404 }
      );
    }

    const embeddableFlags = await Promise.all(
      parsedEntries.map((item) => isEmbeddableVideo(item.videoId))
    );

    const tracks: YoutubeMetadata[] = [];
    let skippedCount = 0;
    parsedEntries.forEach((item, index) => {
      if (embeddableFlags[index]) {
        tracks.push(item);
      } else {
        skippedCount += 1;
      }
    });

    if (tracks.length === 0) {
      return NextResponse.json(
        {
          error:
            "재생목록의 모든 영상이 외부 재생(퍼가기)이 제한되어 있어 추가할 수 없습니다.",
        },
        { status: 403 }
      );
    }

    const payload: YoutubePlaylistResponse = {
      playlistId,
      playlistTitle,
      tracks,
      skippedCount,
    };

    return NextResponse.json(payload);
  } catch {
    return NextResponse.json(
      { error: "재생목록을 불러오는 중 오류가 발생했습니다." },
      { status: 502 }
    );
  }
}

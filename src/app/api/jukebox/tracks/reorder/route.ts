import { NextRequest, NextResponse } from "next/server";
import { isMasterRequest } from "@/lib/server/auth";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";

export async function POST(request: NextRequest) {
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

  let body: { orderedTrackIds?: string[] };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바르지 않은 요청 형식입니다." },
      { status: 400 }
    );
  }

  const orderedTrackIds = body.orderedTrackIds ?? [];
  if (!Array.isArray(orderedTrackIds) || orderedTrackIds.length < 2) {
    return NextResponse.json({ ok: true });
  }

  const { data: queuedTracks } = await supabase
    .from("tracks")
    .select("id, created_at")
    .eq("status", "queued");

  const timestamps = (queuedTracks ?? [])
    .map((track) => Date.parse(track.created_at as string))
    .filter((ms) => Number.isFinite(ms));

  const baseMs = timestamps.length > 0 ? Math.min(...timestamps) : Date.now();

  await Promise.all(
    orderedTrackIds.map((id, index) =>
      supabase
        .from("tracks")
        .update({ created_at: new Date(baseMs + index * 1000).toISOString() })
        .eq("id", id)
        .eq("status", "queued")
    )
  );

  return NextResponse.json({ ok: true });
}

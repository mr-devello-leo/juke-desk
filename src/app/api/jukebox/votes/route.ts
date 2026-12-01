import { NextRequest, NextResponse } from "next/server";
import { advanceTrackInDb } from "@/lib/server/jukeboxService";
import { getSupabaseAdminClient } from "@/lib/server/supabaseAdmin";
import { SKIP_THRESHOLD } from "@/lib/supabase";
import type { VoteType } from "@/types/jukebox";

export async function POST(request: NextRequest) {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "서버에 SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다." },
      { status: 503 }
    );
  }

  let body: { trackId?: string; userId?: string; type?: VoteType };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바르지 않은 요청 형식입니다." },
      { status: 400 }
    );
  }

  const trackId = (body.trackId ?? "").trim();
  const userId = (body.userId ?? "").trim();
  const type = body.type;

  if (!trackId || !userId || (type !== "like" && type !== "skip")) {
    return NextResponse.json(
      { error: "유효하지 않은 투표 요청입니다." },
      { status: 400 }
    );
  }

  const { data: existing } = await supabase
    .from("votes")
    .select("id")
    .eq("track_id", trackId)
    .eq("user_id", userId)
    .eq("type", type)
    .maybeSingle();

  if (existing) {
    await supabase.from("votes").delete().eq("id", existing.id);
    return NextResponse.json({ ok: true, toggled: "removed" });
  }

  const { error: insertError } = await supabase.from("votes").insert({
    track_id: trackId,
    user_id: userId,
    type,
  });

  if (insertError) {
    return NextResponse.json(
      { error: `투표를 저장하지 못했습니다: ${insertError.message}` },
      { status: 500 }
    );
  }

  if (type === "skip") {
    const { count } = await supabase
      .from("votes")
      .select("*", { count: "exact", head: true })
      .eq("track_id", trackId)
      .eq("type", "skip");

    if ((count ?? 0) >= SKIP_THRESHOLD) {
      await advanceTrackInDb(supabase, trackId, "skipped");
      return NextResponse.json({ ok: true, toggled: "added", skipped: true });
    }
  }

  return NextResponse.json({ ok: true, toggled: "added" });
}
